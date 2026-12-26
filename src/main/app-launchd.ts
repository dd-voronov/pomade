// Pomade — E-028 always-on app backends (docs/HOST-API.md §2 "Backends").
//
// An app whose manifest declares `backend: { mode: "always-on" }` gets a per-user launchd agent (a
// login item): a plist in `~/Library/LaunchAgents` (`app-launchd-core.ts#resolveLaunchd`) that runs
// its entry from its build folder with Pomade's runtime, starts at login, is restarted by launchd
// after a crash, and keeps running when Pomade quits. Pomade writes and loads it when the app
// appears; when the app is updated the running backend is left alone unless the manifest says
// `restartOnUpdate`; a job whose plist changed (its environment, its program) is restarted with the
// new one; when the app goes away or is disabled the job is booted out and its plist removed. Pomade
// manages only plists whose label carries its own prefix.
//
// T-411 — launchd runs the process, so `app.backend` (started, stopped) comes from the pid launchd
// names: looked at when Pomade loads or removes the job and when the backend's connection opens or
// ends. A backend that was running before Pomade did is not news.

import { promises as fs, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { app } from 'electron'

import { POMADE_ENV } from 'pomade-kit/protocol'

import type { AppBackendStatus } from '@shared/types'
import { clientEnv } from './app-backends'
import { ensureAppKey } from './app-keys'
import { plistText, resolveLaunchd, type LaunchdConfig } from './app-launchd-core'
import { appFolder, appManifest, appsScanned, broadcastApps, enabledAppIds, onAppsChanged } from './app-registry'
import { bootout, isLoaded, jobPid, launchctl, launchdDomain, loadedLabels, orphanLabels, removeLoginItem, writeLoginItemsRecord } from './app-teardown-core'
import { publishPlatformEvent } from './event-bus'
import { onBackendSession, socketSessionsOf } from './host-socket'
import { mainEnv, mainFlavor } from './main-inputs'

let config: LaunchdConfig | null = null
/** The jobs Pomade loaded or found loaded this run, by app id. */
const loaded = new Set<string>()

function labelOf(appId: string): string {
  return `${config!.labelPrefix}${appId}`
}

/** How often and how long Pomade looks for the end of a backend whose connection ended: launchd gives a
 *  job 20 s to stop. */
const EXIT_POLL_MS = 500
const EXIT_WATCH_MS = 25_000

/** The process of each always-on backend as last seen, by app id; null = none. */
const seenPids = new Map<string, number | null>()
let looking: Promise<unknown> = Promise.resolve()

/** Compare the job's process with the one last seen and tell what happened between (looks run one
 *  after another). An app seen for the first time is only noted. */
function look(appId: string): Promise<number | null> {
  const next = looking.then(async () => {
    const pid = await jobPid(labelOf(appId))
    const known = seenPids.has(appId)
    const before = seenPids.get(appId) ?? null
    seenPids.set(appId, pid)
    if (!known || pid === before) return pid
    if (before !== null) publishPlatformEvent('app.backend', { app: appId, state: 'stopped' })
    if (pid !== null) publishPlatformEvent('app.backend', { app: appId, state: 'started' })
    return pid
  })
  looking = next.catch(() => undefined)
  return next
}

/** The backend's connection ended: it may be exiting, or only connecting anew. */
async function watchForExit(appId: string): Promise<void> {
  const before = seenPids.get(appId) ?? null
  if (before === null) return
  for (const end = Date.now() + EXIT_WATCH_MS; Date.now() < end; await sleep(EXIT_POLL_MS)) {
    if (seenPids.get(appId) !== before || (await look(appId)) !== before) return
  }
}

function followBackend(appId: string, open: boolean): void {
  if (!config || !loaded.has(appId)) return
  void (open ? look(appId) : watchForExit(appId)).catch((err: unknown) => console.error('[always-on] looking at the job failed', err))
}

function plistPath(label: string): string {
  return join(config!.agentsDir, `${label}.plist`)
}

/** What identifies a build of the app: an update changes it. */
function buildStamp(folder: string, entry: string, version: string): string {
  try {
    return `${version} ${statSync(join(folder, entry)).mtimeMs}`
  } catch {
    return version
  }
}

function stampFile(appId: string): string {
  return join(app.getPath('userData'), 'run', `always-on-${appId}.stamp`)
}

async function bootstrap(label: string): Promise<void> {
  let r = await launchctl('bootstrap', launchdDomain(), plistPath(label))
  for (let i = 0; i < 5 && !r.ok; i++) {
    await new Promise((resolve) => setTimeout(resolve, 200))
    r = await launchctl('bootstrap', launchdDomain(), plistPath(label))
  }
  if (!r.ok) console.error(`[always-on] bootstrap ${label} failed: ${r.out.trim()}`)
}

async function install(appId: string, folder: string, entry: string, version: string, restartOnUpdate: boolean): Promise<void> {
  const label = labelOf(appId)
  const userData = app.getPath('userData')
  await ensureAppKey(userData, appId)
  const log = join(userData, 'app-logs', appId, 'backend.log')
  await fs.mkdir(join(log, '..'), { recursive: true })
  // The workspace comes from the pointer at run time (it changes while the backend runs).
  const env = clientEnv(appId, 'backend')
  delete env[POMADE_ENV.workspace]
  const text = plistText({ label, program: [process.execPath, join(folder, entry)], workingDirectory: folder, env, log })
  await fs.mkdir(config!.agentsDir, { recursive: true })
  const current = await fs.readFile(plistPath(label), 'utf8').catch(() => null)
  const changed = current !== text
  if (changed) await fs.writeFile(plistPath(label), text)
  const stamp = buildStamp(folder, entry, version)
  const previous = await fs.readFile(stampFile(appId), 'utf8').catch(() => null)
  await fs.mkdir(join(stampFile(appId), '..'), { recursive: true })
  await fs.writeFile(stampFile(appId), stamp)
  if (!seenPids.has(appId)) await look(appId)
  if (!(await isLoaded(label))) {
    await bootstrap(label)
  } else if (changed || (restartOnUpdate && previous !== null && previous !== stamp)) {
    // A loaded job keeps the plist it was loaded with until it is loaded again: a changed plist (its
    // environment, its program) restarts it. And the app asked: an update restarts its backend.
    await bootout(label)
    await look(appId)
    await bootstrap(label)
  }
  loaded.add(appId)
  await look(appId)
}

async function uninstall(label: string): Promise<void> {
  if (!config) return
  const appId = label.slice(config.labelPrefix.length)
  const removed = await removeLoginItem(config, label)
  loaded.delete(appId)
  if (seenPids.has(appId)) {
    // Its process may take longer to exit than launchd takes to forget the job's plist.
    void look(appId)
      .then((pid) => (pid === null ? undefined : watchForExit(appId)))
      .finally(() => {
        if (!loaded.has(appId)) seenPids.delete(appId)
      })
  }
  await fs.rm(stampFile(appId), { force: true })
  if (removed.loaded || removed.plist) console.log(`[always-on] removed the login item ${label} (its app is gone or disabled)`)
}

async function reconcile(): Promise<void> {
  if (!config) return
  const wanted = new Set<string>()
  for (const id of enabledAppIds()) {
    const m = appManifest(id)
    const folder = appFolder(id)
    if (m?.backend?.mode !== 'always-on' || !folder) continue
    wanted.add(id)
    await install(id, folder, m.backend.entry, m.version, m.backend.restartOnUpdate)
  }
  // Login items of apps that went away or were disabled — also while Pomade was closed, or loaded with no plist left:
  // every job under this Pomade's prefix, by plist and by launchd's own list. An app that is still
  // known but unavailable for a moment (a broken update) keeps its item.
  const plists = (await fs.readdir(config.agentsDir).catch(() => [] as string[]))
    .filter((name) => name.endsWith('.plist'))
    .map((name) => name.slice(0, -'.plist'.length))
  const known = new Set([...wanted, ...enabledAppIds()])
  for (const label of orphanLabels([...plists, ...(await loadedLabels(config.labelPrefix))], config.labelPrefix, known)) {
    await uninstall(label)
  }
  broadcastApps()
}

let queue: Promise<void> = Promise.resolve()
function scheduleReconcile(): void {
  queue = queue.then(reconcile).catch((err: unknown) => console.error('[always-on] reconcile failed', err))
}

/** The status of an always-on backend, for the strip icon. */
export function alwaysOnStatus(appId: string): AppBackendStatus {
  const connected = socketSessionsOf(appId).some((s) => s.role === 'backend')
  if (!config) {
    return { mode: 'always-on', state: 'stopped', detail: 'always-on backends are off in this Pomade', pid: null, connected }
  }
  if (!appFolder(appId)) {
    return { mode: 'always-on', state: 'stopped', detail: 'a dev-server link has no local backend', pid: null, connected }
  }
  if (!loaded.has(appId)) return { mode: 'always-on', state: 'starting', detail: 'installing the login item', pid: null, connected }
  return {
    mode: 'always-on',
    state: 'running',
    detail: connected ? 'connected to Pomade' : 'not connected to Pomade',
    pid: null,
    connected
  }
}

/** Settles once the login items follow the registry's latest change. */
export function loginItemsSettled(): Promise<void> {
  return queue
}

/** Resolve where login items go, record it for the `pomade` command, and follow the registry —
 *  also right after its first scan, which finds the login items of apps removed while Pomade was
 *  closed even when no app is known. */
export function registerAppLaunchd(): void {
  config = resolveLaunchd(mainEnv(), mainFlavor(), homedir())
  void writeLoginItemsRecord(app.getPath('userData'), config).catch((err: unknown) => console.error('[always-on] launchd record', err))
  onAppsChanged(scheduleReconcile)
  onBackendSession(followBackend)
  void appsScanned().then(scheduleReconcile)
}
