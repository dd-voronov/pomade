// Pomade — E-052: stopping what an app leaves running once it is gone (docs/modules/core/app-backends.md
// "Removing an app"): its login item (the launchd job and its plist) and its keeper with every
// session it holds. Shared by the main process (`app-launchd.ts`, `app-keepers.ts`) and
// `bin/pomade` (src/cli), which runs this file under Node's type stripping: erasable TypeScript,
// node: built-ins and pomade-kit only, no Electron, no relative imports.
//
// Which login items are a Pomade's: the ones under its label prefix in its launch-agents folder.
// The main process records both in `<userData>/run/launchd.json` (`writeLoginItemsRecord`), so the
// `pomade` command — which runs without Pomade — touches only the jobs the Pomade owning that user
// data folder made, never another Pomade's.

import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { connectKeeper } from 'pomade-kit/node'
import { keeperSocketPath } from 'pomade-kit/protocol'

/** The prefix a test run's launchd labels must use (docs/contracts/test-hooks.md). */
export const TEST_LABEL_PREFIX = 'io.github.dd-voronov.pomade.test.'

/** Where a Pomade's login items go and the label prefix they carry. */
export interface LoginItems {
  agentsDir: string
  labelPrefix: string
}

const LOGIN_ITEMS_RECORD = ['run', 'launchd.json']
/** How long a session gets between SIGTERM and SIGKILL, and a keeper after its sessions ended. */
const STOP_GRACE_MS = 3000

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

// ─── Login items ─────────────────────────────────────────────────────────────

/** Record where this Pomade's login items are; null (always-on backends off) removes the record. */
export async function writeLoginItemsRecord(userData: string, items: LoginItems | null): Promise<void> {
  const file = join(userData, ...LOGIN_ITEMS_RECORD)
  if (!items) {
    await fs.rm(file, { force: true })
    return
  }
  await fs.mkdir(join(file, '..'), { recursive: true })
  const text = `${JSON.stringify(items, null, 2)}\n`
  if ((await fs.readFile(file, 'utf8').catch(() => null)) === text) return
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, text)
  await fs.rename(tmp, file)
}

/** The login items the Pomade owning `userData` recorded; null when it recorded none. */
export async function readLoginItemsRecord(userData: string): Promise<LoginItems | null> {
  try {
    const v = JSON.parse(await fs.readFile(join(userData, ...LOGIN_ITEMS_RECORD), 'utf8')) as Partial<LoginItems>
    return typeof v.agentsDir === 'string' && v.agentsDir && typeof v.labelPrefix === 'string' && v.labelPrefix
      ? { agentsDir: v.agentsDir, labelPrefix: v.labelPrefix }
      : null
  } catch {
    return null
  }
}

/** The labels under `prefix` whose app is not in `known` — and only those: a label under any other
 *  prefix is another Pomade's, or not Pomade's at all. Sorted, each once. */
export function orphanLabels(labels: Iterable<string>, prefix: string, known: ReadonlySet<string>): string[] {
  const out = new Set<string>()
  for (const label of labels) {
    if (!prefix || !label.startsWith(prefix)) continue
    const appId = label.slice(prefix.length)
    if (appId && !known.has(appId)) out.add(label)
  }
  return [...out].sort()
}

export function launchctl(...args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) =>
    execFile('/bin/launchctl', args, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout}${stderr}` }))
  )
}

export function launchdDomain(): string {
  return `gui/${process.getuid?.() ?? 501}`
}

export async function isLoaded(label: string): Promise<boolean> {
  return (await launchctl('print', `${launchdDomain()}/${label}`)).ok
}

/** The pid in what `launchctl print` says of a job; null when it runs no process. */
export function printedPid(out: string): number | null {
  const m = /^\tpid = (\d+)$/m.exec(out)
  return m ? Number(m[1]) : null
}

/** The process launchd runs for the job now. */
export async function jobPid(label: string): Promise<number | null> {
  const r = await launchctl('print', `${launchdDomain()}/${label}`)
  return r.ok ? printedPid(r.out) : null
}

/** Unload the job and wait until launchd has let go of it (bootout returns before the job is gone,
 *  and a bootstrap of the same label until then fails). */
export async function bootout(label: string): Promise<void> {
  await launchctl('bootout', `${launchdDomain()}/${label}`)
  for (let i = 0; i < 50 && (await isLoaded(label)); i++) await sleep(100)
}

/** The loaded jobs whose label starts with `prefix` (`launchctl list`: pid, status, label). */
export async function loadedLabels(prefix: string): Promise<string[]> {
  const r = await launchctl('list')
  if (!r.ok || !prefix) return []
  return r.out
    .split('\n')
    .map((line) => line.split('\t')[2]?.trim() ?? '')
    .filter((label) => label.startsWith(prefix))
}

/** What removing a login item found: whether its job was loaded, whether its plist was there. */
export interface LoginItemRemoval {
  label: string
  loaded: boolean
  plist: boolean
}

/** Boot out `label`'s job and delete its plist. */
export async function removeLoginItem(items: LoginItems, label: string): Promise<LoginItemRemoval> {
  const plist = join(items.agentsDir, `${label}.plist`)
  const wasLoaded = await isLoaded(label)
  if (wasLoaded) await bootout(label)
  const hadPlist = await fs.stat(plist).then(() => true, () => false)
  await fs.rm(plist, { force: true })
  return { label, loaded: wasLoaded, plist: hadPlist }
}

// ─── Keepers ─────────────────────────────────────────────────────────────────

/** The app's keeper state folder (the keeper's default, `<userData>/app-state/<appId>/keeper`). */
export function keeperStateDir(userData: string, appId: string): string {
  return join(userData, 'app-state', appId, 'keeper')
}

/** The apps a keeper socket or keeper state folder is there for, in `userData`. */
export async function keeperAppIds(userData: string): Promise<string[]> {
  const ids = new Set<string>()
  for (const name of await fs.readdir(join(userData, 'run', 'keepers')).catch(() => [] as string[])) {
    if (name.endsWith('.sock')) ids.add(name.slice(0, -'.sock'.length))
  }
  for (const name of await fs.readdir(join(userData, 'app-state')).catch(() => [] as string[])) {
    if (await fs.stat(keeperStateDir(userData, name)).then((s) => s.isDirectory(), () => false)) ids.add(name)
  }
  return [...ids].sort()
}

/** How many sessions the app's keeper runs now; null when no keeper answers. */
export async function runningSessionCount(userData: string, appId: string): Promise<number | null> {
  const r = await connectKeeper({ socketPath: keeperSocketPath(userData, appId), app: 'pomade', timeoutMs: 1500 })
  if (r.status !== 'connected') return null
  try {
    return (await r.keeper.list()).filter((s) => s.state === 'running').length
  } catch {
    return null
  } finally {
    r.keeper.close()
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function signal(pid: number, sig: NodeJS.Signals): void {
  try {
    process.kill(pid, sig)
  } catch {
    /* gone */
  }
}

/** SIGTERM, then SIGKILL after the grace period; resolves once `pid` is gone (or given up on). */
async function terminate(pid: number): Promise<void> {
  signal(pid, 'SIGTERM')
  for (let waited = 0; alive(pid) && waited < STOP_GRACE_MS; waited += 100) await sleep(100)
  if (!alive(pid)) return
  signal(pid, 'SIGKILL')
  for (let i = 0; i < 20 && alive(pid); i++) await sleep(100)
}

/** When `pid` started, in seconds since the epoch, as `ps` reports it (the keeper records its own
 *  the same way, `keeper.json`); null when it does not run. */
function startSec(pid: number): Promise<number | null> {
  return new Promise((resolve) =>
    execFile('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { env: { LC_ALL: 'C', TZ: 'UTC0' } }, (err, out) => {
      const ms = err ? NaN : Date.parse(`${String(out).trim().replace(/^\w{3} /, '')} UTC`)
      resolve(Number.isFinite(ms) ? ms / 1000 : null)
    })
  )
}

/** The keeper the state folder records, when that very process still runs (a keeper that stopped
 *  answering): its pid, else null. A pid is reused once its process is gone, so the start time must
 *  match the record. */
async function recordedKeeper(stateDir: string): Promise<number | null> {
  try {
    const rec = JSON.parse(await fs.readFile(join(stateDir, 'keeper.json'), 'utf8')) as { pid?: unknown; startSec?: unknown }
    if (typeof rec.pid !== 'number' || typeof rec.startSec !== 'number' || rec.pid === process.pid) return null
    return (await startSec(rec.pid)) === rec.startSec ? rec.pid : null
  } catch {
    return null
  }
}

/** What stopping a keeper did: its pid (null when none ran) and how many sessions it ended. */
export interface KeeperStop {
  pid: number | null
  sessions: number
}

/**
 * Stop the app's keeper for good: a graceful stop of every running session (SIGTERM, SIGKILL after
 * the grace period — the keeper does it), then the keeper process, then its socket and its state
 * folder — `keepState` leaves that folder, with the records of the ended sessions (a disabled app). Run it
 * once nothing restarts the keeper any more (the app's backend is stopped). Null when there was nothing to
 * stop or delete.
 */
export async function stopKeeper(userData: string, appId: string, { keepState = false } = {}): Promise<KeeperStop | null> {
  const socketPath = keeperSocketPath(userData, appId)
  const stateDir = keeperStateDir(userData, appId)
  const there = async (p: string): Promise<boolean> => fs.stat(p).then(() => true, () => false)
  const r = await connectKeeper({ socketPath, app: 'pomade', timeoutMs: 1500 })
  let pid: number | null = null
  let sessions = 0
  if (r.status === 'connected') {
    const k = r.keeper
    pid = k.keeper.pid
    try {
      const ids = (await k.list()).filter((s) => s.state === 'running').map((s) => s.id)
      sessions = ids.length
      await Promise.all(ids.map((id) => k.stop(id, { graceMs: STOP_GRACE_MS }).catch(() => undefined)))
      for (let waited = 0; waited < STOP_GRACE_MS + 2000; waited += 100) {
        if (!(await k.list()).some((s) => s.state === 'running')) break
        await sleep(100)
      }
    } catch {
      /* the keeper went away meanwhile: its sessions went with it */
    }
    k.close()
  } else {
    pid = await recordedKeeper(stateDir)
  }
  if (pid === null && !(await there(socketPath)) && (keepState || !(await there(stateDir)))) return null
  if (pid !== null) await terminate(pid)
  await fs.rm(socketPath, { force: true })
  if (!keepState) await fs.rm(stateDir, { recursive: true, force: true })
  return { pid, sessions }
}
