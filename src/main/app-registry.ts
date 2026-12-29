// Pomade — E-027 app registry: which apps Pomade can host, and the `pomade-app://` scheme that
// serves them (docs/HOST-API.md §1–§2, §5).
//
// Sources, highest precedence first (a dev link wins over an installed copy with the same id):
//   1. POMADE_DEV_APPS — `;`-separated folders / `http://localhost:PORT` URLs, for one run (tests)
//   2. `<userData>/app-links.json` — dev links written by `pomade apps link`
//   3. `<userData>/apps/<id>/` — installed copies written by `pomade apps install` and by the bundled
//      install at start (each a link to its current build folder, app-install-core.ts)
// `<userData>/app-disabled.json` names the apps the user disabled (T-432): such an app is known, and
// unavailable to everything that runs or shows it — what an app that is gone leaves running is stopped
// for it too (`enabledAppIds`) — while nothing it stored is deleted.
// `<userData>/apps/`, `app-links.json` and `app-disabled.json` are watched, so install / update / remove /
// (un)link / disable take effect without a restart: EV.appsChanged carries the new list, and an app whose files or
// manifest changed gets a new `revision` (its open frames reload). The exception (T-410): an
// installed app whose running version declares `backend.update: "next-start"` stays on the build it
// runs — manifest, frames, commands and backend — until Pomade starts again; that build is held
// (app-install-core.ts), so nothing deletes it meanwhile.

import { promises as fs, watch as fsWatch, type FSWatcher } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import { app, net, protocol, type CustomScheme } from 'electron'
import { queueNotice } from 'pomade-kit/node'

import {
  APP_LINKS_FILE,
  APPS_DIR,
  MANIFEST_FILE,
  parseAppLinks,
  parseDevTarget,
  parseManifest,
  resolveAppShortcuts,
  type AppManifest,
  type DevTarget
} from '@shared/app-manifest'
import { EV } from '@shared/ipc-api'
import { isTintableIcon } from './app-icon-tint'
import {
  APP_DISABLED_FILE,
  DisabledAppsUnreadable,
  holdBuild,
  installedIds,
  isAbsent,
  linkedBuild,
  readDisabledApps,
  readOrAbsent
} from './app-install-core'
import { POMADE_NOTICE_SOURCE } from './bundled-apps'
import { MIME } from './mime'
import type { AppBackendStatus, HostedApp } from '@shared/types'
import { safeBroadcast } from './windows'

export const APP_SCHEME = 'pomade-app'

/** How long a dev-server manifest fetch may take before the app is reported unreachable. */
const DEV_FETCH_TIMEOUT_MS = 2000
/** Coalesces a burst of install/remove events (a copy is many events) into one rescan. */
const RESCAN_DEBOUNCE_MS = 150

interface AppRecord {
  id: string
  source: HostedApp['source']
  origin: DevTarget
  manifest: AppManifest | null
  error: string | null
  /** T-244 — per icon path (the app's, its strip icons', its tab kinds', …): Pomade may tint it (app-icon-tint.ts). */
  tints: Record<string, boolean>
  /** T-410 — the build folder the app stays on while Pomade runs; null = it follows `origin`. */
  held: string | null
  /** T-432 — the user disabled the app. */
  disabled: boolean
  /** Change detector for `revision`: the manifest text, origin, error, icon tints and held build. */
  signature: string
}

interface Loaded {
  manifest: AppManifest | null
  error: string | null
  text: string
  tints: Record<string, boolean>
}

function userData(): string {
  return app.getPath('userData')
}

function appsDir(): string {
  return join(userData(), APPS_DIR)
}

/** Read and validate a build folder's manifest. `expectId` (an install's folder name, a dev
 *  link's registered id) must match the manifest's own id. */
async function loadFolderManifest(
  dir: string,
  expectId: string | null
): Promise<{ manifest: AppManifest | null; error: string | null; text: string }> {
  let text: string
  try {
    text = await fs.readFile(join(dir, MANIFEST_FILE), 'utf8')
  } catch {
    return { manifest: null, error: `${MANIFEST_FILE} is missing in ${dir}`, text: '' }
  }
  const parsed = parseManifest(text)
  if (!parsed.ok) return { manifest: null, error: `Invalid manifest: ${parsed.errors.join('; ')}`, text }
  if (expectId !== null && parsed.manifest.id !== expectId) {
    return {
      manifest: null,
      error: `The manifest's id "${parsed.manifest.id}" does not match "${expectId}"`,
      text
    }
  }
  try {
    const st = await fs.stat(join(dir, parsed.manifest.entry))
    if (!st.isFile()) throw new Error('not a file')
  } catch {
    return { manifest: null, error: `The entry file "${parsed.manifest.entry}" is missing`, text }
  }
  return { manifest: parsed.manifest, error: null, text }
}

async function loadUrlManifest(
  url: string,
  expectId: string | null
): Promise<{ manifest: AppManifest | null; error: string | null; text: string }> {
  let text: string
  try {
    const res = await net.fetch(`${url}/${MANIFEST_FILE}`, {
      signal: AbortSignal.timeout(DEV_FETCH_TIMEOUT_MS),
      headers: { 'cache-control': 'no-cache' }
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    text = await res.text()
  } catch (err) {
    return {
      manifest: null,
      error: `The dev server at ${url} is not reachable (${(err as Error).message})`,
      text: ''
    }
  }
  const parsed = parseManifest(text)
  if (!parsed.ok) return { manifest: null, error: `Invalid manifest: ${parsed.errors.join('; ')}`, text }
  if (expectId !== null && parsed.manifest.id !== expectId) {
    return {
      manifest: null,
      error: `The manifest's id "${parsed.manifest.id}" does not match "${expectId}"`,
      text
    }
  }
  return { manifest: parsed.manifest, error: null, text }
}

/** An icon file's text, or null when it cannot be read (the renderer then shows its fallback). */
async function readIcon(target: DevTarget, rel: string): Promise<string | null> {
  try {
    if (target.kind === 'folder') {
      const file = resolve(target.path, rel)
      if (!file.startsWith(target.path + sep)) return null
      return await fs.readFile(file, 'utf8')
    }
    const res = await net.fetch(`${target.url}/${rel}`, { signal: AbortSignal.timeout(DEV_FETCH_TIMEOUT_MS) })
    return res.ok ? await res.text() : null
  } catch {
    return null
  }
}

/** T-244 — which of the manifest's icon images Pomade may tint. */
async function iconTints(target: DevTarget, m: AppManifest): Promise<Record<string, boolean>> {
  const paths = [
    ...new Set(
      [
        m.icon,
        ...m.strip.map((s) => s.icon),
        ...m.quickActions.map((a) => a.icon),
        ...Object.values(m.tabKinds).map((k) => k.icon),
        m.groupRow?.icon,
        m.workspaceRow?.icon
      ].filter((p): p is string => !!p)
    )
  ]
  const out: Record<string, boolean> = {}
  for (const rel of paths) {
    const text = /\.svg$/i.test(rel) ? await readIcon(target, rel) : null
    out[rel] = text !== null && isTintableIcon(rel, text)
  }
  return out
}

async function loadTarget(target: DevTarget, expectId: string | null): Promise<Loaded> {
  const loaded =
    target.kind === 'folder' ? await loadFolderManifest(target.path, expectId) : await loadUrlManifest(target.url, expectId)
  const tints = loaded.manifest && !loaded.error ? await iconTints(target, loaded.manifest) : {}
  return { ...loaded, tints }
}

function record(id: string, source: HostedApp['source'], origin: DevTarget, loaded: Loaded, held: string | null = null): AppRecord {
  return {
    id,
    source,
    origin,
    manifest: loaded.manifest,
    error: loaded.error,
    tints: loaded.tints,
    held,
    disabled: false,
    signature: JSON.stringify([source, origin, loaded.text, loaded.error, loaded.tints, held])
  }
}

/** The builds this Pomade holds, each with its release. Taken during a scan; a successful scan
 *  releases the ones no record stays on. */
const holds = new Map<string, () => void>()

/** T-410 — the record that keeps app `id` on the build it is linked to now; null when that version
 *  does not ask for it. Rejects when the build went away meanwhile (the scan is tried again). */
async function holdLinked(id: string, origin: DevTarget): Promise<AppRecord | null> {
  const build = await linkedBuild(userData(), id)
  if (!build) return null
  if (!holds.has(build)) holds.set(build, holdBuild(build))
  // Read from the build itself: the link may have moved since the manifest was read through it.
  const loaded = await loadTarget({ kind: 'folder', path: build }, id)
  return loaded.manifest?.updatesAtNextStart ? record(id, 'installed', origin, loaded, build) : null
}

/** Whether the held app `r` can stay on its build: false once the build's files are gone. */
async function stillThere(r: AppRecord): Promise<boolean> {
  try {
    await fs.stat(join(r.held!, r.manifest!.entry))
    return true
  } catch (err) {
    return !isAbsent(err)
  }
}

/** `idle`: the ids whose installed copy does not run — a dev link takes over, or the app is disabled —
 *  so it is not held. */
async function scanInstalled(idle: ReadonlySet<string>): Promise<AppRecord[]> {
  // Each install is a link to its current build folder; dot-entries (the build folders) are skipped.
  const names = await installedIds(userData())
  return Promise.all(
    names.map(async (name) => {
      const dir = join(appsDir(), name)
      const origin: DevTarget = { kind: 'folder', path: dir }
      const prev = records.get(name)
      if (prev?.held && !idle.has(name) && (await stillThere(prev))) return prev
      const loaded = await loadTarget(origin, name)
      const held = loaded.manifest?.updatesAtNextStart && !idle.has(name) ? await holdLinked(name, origin) : null
      return held ?? record(name, 'installed', origin, loaded)
    })
  )
}

/** Rejects when the links file exists but cannot be read (the scan then fails). */
async function scanLinksFile(): Promise<AppRecord[]> {
  const text = await readOrAbsent(join(userData(), APP_LINKS_FILE))
  if (text === null) return []
  return Promise.all(
    parseAppLinks(text).map(async (link) => {
      const target = parseDevTarget(link.target)
      if ('error' in target) {
        return record(link.id, 'dev-link', { kind: 'folder', path: link.target }, {
          manifest: null,
          error: target.error,
          text: '',
          tints: {}
        })
      }
      return record(link.id, 'dev-link', target, await loadTarget(target, link.id))
    })
  )
}

/** POMADE_DEV_APPS (testing hook, §2): each entry's id comes from its own manifest. */
async function scanEnvLinks(): Promise<AppRecord[]> {
  const raw = process.env['POMADE_DEV_APPS']
  if (!raw || !raw.trim()) return []
  const out: AppRecord[] = []
  for (const item of raw.split(';').map((s) => s.trim()).filter(Boolean)) {
    const target = parseDevTarget(/^[a-z][a-z0-9+.-]*:\/\//i.test(item) ? item : resolve(item))
    if ('error' in target) {
      console.error(`[apps] POMADE_DEV_APPS: ${target.error}`)
      continue
    }
    const loaded = await loadTarget(target, null)
    const id = loaded.manifest?.id
    if (!id) {
      console.error(`[apps] POMADE_DEV_APPS: ${item}: ${loaded.error ?? 'no manifest id'}`)
      continue
    }
    out.push(record(id, 'dev-link', target, loaded))
  }
  return out
}

// ─── The registry ─────────────────────────────────────────────────────────────

const records = new Map<string, AppRecord>()
const revisions = new Map<string, number>()
/** Installed ids whose folder saw a file event since the last scan (content-only updates). */
const touched = new Set<string>()
let scanning: Promise<void> | null = null
let rescanQueued = false
/** E-028 — main-side listeners of registry changes (backends, commands, keys). */
const changeListeners: (() => void)[] = []

/** E-028 — run `fn` after every scan that changed the registry (install, update, remove, link). */
export function onAppsChanged(fn: () => void): void {
  changeListeners.push(fn)
}

/** E-028 — a hosted app's backend status (`app-backends.ts`, `app-launchd.ts` supply it). */
let backendStatus: (id: string) => AppBackendStatus | null = () => null

export function setBackendStatusProvider(fn: (id: string) => AppBackendStatus | null): void {
  backendStatus = fn
}

/** E-028 — push the app list again (a backend's status changed; nothing was rescanned). */
export function broadcastApps(): void {
  safeBroadcast(EV.appsChanged, listApps())
}

function notifyChanged(): void {
  safeBroadcast(EV.appsChanged, listApps())
  for (const fn of changeListeners) {
    try {
      fn()
    } catch (err) {
      console.error('[apps] change listener failed', err)
    }
  }
}

async function scan(): Promise<boolean> {
  const next = new Map<string, AppRecord>()
  const disabled = await readDisabledApps(userData())
  // Lowest precedence first; a later source overwrites the same id.
  const links = [...(await scanLinksFile()), ...(await scanEnvLinks())]
  for (const r of await scanInstalled(new Set([...links.map((l) => l.id), ...disabled]))) next.set(r.id, r)
  for (const r of links) next.set(r.id, r)
  for (const [id, r] of next) if (disabled.has(id)) next.set(id, { ...r, disabled: true })

  let changed = next.size !== records.size
  for (const [id, r] of next) {
    const prev = records.get(id)
    const contentTouched = r.source === 'installed' && r.held === null && touched.has(id)
    if (!prev || prev.signature !== r.signature || prev.disabled !== r.disabled || contentTouched) {
      revisions.set(id, (revisions.get(id) ?? 0) + 1)
      changed = true
    }
  }
  for (const id of records.keys()) if (!next.has(id)) changed = true
  touched.clear()
  records.clear()
  for (const [id, r] of next) records.set(id, r)
  const used = new Set([...next.values()].map((r) => r.held))
  for (const [build, release] of holds) {
    if (used.has(build)) continue
    holds.delete(build)
    release()
  }
  return changed
}

/** The notice about an unreadable `app-disabled.json` is posted once, until a scan reads the file again. */
let toldUnreadable = false

/** No app starts while Pomade cannot tell which ones are disabled: the user hears why, and what to do. */
function tellUnreadable(): void {
  if (toldUnreadable) return
  toldUnreadable = true
  const file = join(userData(), APP_DISABLED_FILE)
  queueNotice(
    { title: 'Cannot tell which apps are disabled', body: `Apps do not start or change until ${file} can be read. Repair it, or delete it to enable every app.` },
    { source: POMADE_NOTICE_SOURCE, userData: userData() }
  ).catch((err: unknown) => console.error('[apps] posting a notice failed', err))
}

/** How soon a failed scan is tried again. */
const RETRY_MS = 2000
let retryTimer: ReturnType<typeof setTimeout> | null = null

/** Rescan now (serialized: a rescan requested mid-scan runs once more after it). A scan that cannot
 *  read a source (the apps folder, the links file, the disabled apps — anything but "not there") fails as a whole: the
 *  registry keeps what it knew, nothing hears of a change, and the scan is tried again — an
 *  unreadable source must never read as "every app is gone", which would stop what they run. */
export async function refreshApps(): Promise<void> {
  if (scanning) {
    rescanQueued = true
    return scanning
  }
  scanning = (async () => {
    do {
      rescanQueued = false
      let changed: boolean
      try {
        changed = await scan()
        toldUnreadable = false
      } catch (err) {
        console.error(`[apps] scan failed — the app list stays as it was; retrying in ${RETRY_MS} ms`, err)
        if (err instanceof DisabledAppsUnreadable) tellUnreadable()
        retryTimer ??= setTimeout(() => {
          retryTimer = null
          void refreshApps()
        }, RETRY_MS)
        return
      }
      if (changed) notifyChanged()
      markScanned()
    } while (rescanQueued)
  })().finally(() => {
    scanning = null
  })
  return scanning
}

function frameBase(r: AppRecord): string {
  return r.origin.kind === 'url' ? r.origin.url : `${APP_SCHEME}://${r.id}`
}

const NO_MANIFEST = 'The app has no valid manifest'
const DISABLED = 'The app is disabled in Settings'

/** The app's manifest while the app may run: it is valid, and the user did not disable the app. */
function runnable(r: AppRecord | undefined): AppManifest | null {
  return r && !r.error && !r.disabled ? r.manifest : null
}

function whyUnavailable(r: AppRecord): string | null {
  return r.disabled ? DISABLED : (r.error ?? (r.manifest ? null : NO_MANIFEST))
}

export function listApps(): HostedApp[] {
  const shortcuts = resolveAppShortcuts(
    [...records.values()].filter((r) => runnable(r)).map((r) => ({ id: r.id, shortcuts: r.manifest!.shortcuts }))
  )
  return [...records.values()]
    .map((r): HostedApp => {
      const m = r.disabled ? null : r.manifest
      const own = r.manifest
      const base = frameBase(r)
      const keys = shortcuts.get(r.id)
      return {
        id: r.id,
        name: own?.name ?? r.id,
        version: own?.version ?? null,
        source: r.source,
        location: r.origin.kind === 'url' ? r.origin.url : r.origin.path,
        entryUrl: m && !r.error ? `${base}/${m.entry}` : null,
        iconUrl: own?.icon && !r.error ? `${base}/${own.icon}` : null,
        iconTint: own?.icon && !r.error ? r.tints[own.icon] === true : false,
        revision: revisions.get(r.id) ?? 0,
        unavailable: whyUnavailable(r),
        strip:
          m && !r.error
            ? m.strip.map((s) => {
                const img = s.icon ?? m.icon
                return { ...s, iconUrl: img ? `${base}/${img}` : null, iconTint: img ? r.tints[img] === true : false }
              })
            : [],
        tabViews: m && !r.error ? m.tabViews : [],
        quickActions:
          own && !r.error
            ? own.quickActions.map((a) => {
                const img = a.icon ?? own.icon
                return { ...a, iconUrl: img ? `${base}/${img}` : null, iconTint: img ? r.tints[img] === true : false }
              })
            : [],
        tabKinds:
          m && !r.error
            ? Object.fromEntries(
                Object.entries(m.tabKinds).map(([id, k]) => {
                  const img = k.icon ?? m.icon
                  return [id, { ...k, iconUrl: img ? `${base}/${img}` : null, iconTint: img ? r.tints[img] === true : false }]
                })
              )
            : {},
        screens: m && !r.error ? m.screens : {},
        groupRow:
          m && !r.error && m.groupRow
            ? (() => {
                const img = m.groupRow.icon ?? m.icon
                return { ...m.groupRow, iconUrl: img ? `${base}/${img}` : null, iconTint: img ? r.tints[img] === true : false }
              })()
            : null,
        workspaceRow:
          m && !r.error && m.workspaceRow
            ? (() => {
                const img = m.workspaceRow.icon ?? m.icon
                return { ...m.workspaceRow, iconUrl: img ? `${base}/${img}` : null, iconTint: img ? r.tints[img] === true : false }
              })()
            : null,
        launchPanel: m && !r.error ? m.launchPanel : null,
        shortcuts: keys?.active ?? [],
        shortcutConflicts: keys?.conflicts ?? [],
        backend: m && !r.error ? backendStatus(r.id) : null,
        disabled: r.disabled,
        calls: own?.calls ?? []
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The validated manifest of an available app, or null. */
export function appManifest(id: string): AppManifest | null {
  return runnable(records.get(id))
}

/** T-411 — the manifests the running with-Pomade backends were started under. */
const backendManifests = new Map<string, AppManifest>()

/** The manifest the app's backend runs under from now on; null once it has exited. */
export function setBackendManifest(id: string, manifest: AppManifest | null): void {
  if (manifest) backendManifests.set(id, manifest)
  else backendManifests.delete(id)
}

/** The manifest an app's backend works under: the app's own, or, once the app is gone, the one it was
 *  started under — a backend that is stopping is answered until it has exited. */
export function backendManifest(id: string): AppManifest | null {
  return appManifest(id) ?? backendManifests.get(id) ?? null
}

/** T-409 — an app as another app's call names it: its manifest when it is available, the reason when it
 *  is not, null when it is not installed. */
export function findApp(id: string): AppManifest | { unavailable: string } | null {
  const r = records.get(id)
  if (!r) return null
  return runnable(r) ?? { unavailable: whyUnavailable(r) ?? NO_MANIFEST }
}

/** E-028 — the folder an available app runs from (installed copy, the build it is held on, or folder
 *  dev link); null for an unavailable app or a dev-server link. */
export function appFolder(id: string): string | null {
  const r = records.get(id)
  return r && runnable(r) && r.origin.kind === 'folder' ? (r.held ?? r.origin.path) : null
}

/** The path under which an available app's files stay reachable across updates — for paths handed
 *  out to be kept: a held app's `appFolder` goes away with its build. Null as for `appFolder`. */
export function appStablePath(id: string): string | null {
  const r = records.get(id)
  return r && runnable(r) && r.origin.kind === 'folder' ? r.origin.path : null
}

/** E-028 — every id the registry knows (available or not). */
export function knownAppIds(): string[] {
  return [...records.keys()]
}

/** T-432 — whether the user disabled the app. */
export function isDisabled(id: string): boolean {
  return records.get(id)?.disabled === true
}

/** T-432 — the ids of the apps that may have something running: every known one the user did not disable,
 *  also one that is only broken for a moment. What any other id runs is stopped. */
export function enabledAppIds(): string[] {
  return [...records.values()].filter((r) => !r.disabled).map((r) => r.id)
}

/** E-028 — the app's revision (bumped on every update); 0 for an unknown app. */
export function appRevision(id: string): number {
  return revisions.get(id) ?? 0
}

// ─── pomade-app:// ────────────────────────────────────────────────────────────

/** Must run BEFORE app `ready`: scheme privileges can only be declared pre-ready. `standard`
 *  gives each app a real origin (`pomade-app://<id>`) — cross-origin to the Pomade renderer, so
 *  an app can never reach `window.pomade` or the host DOM; `secure` + `supportFetchAPI` let it
 *  fetch its own files. Electron takes one list of schemes for the whole app: `others` are declared
 *  with it. */
export function registerAppScheme(others: CustomScheme[] = []): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
    },
    ...others
  ])
}

function notFound(): Response {
  return new Response('Not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
  })
}

/** Serve `pomade-app://<id>/<path>` from the app's build folder (installed or dev-linked),
 *  traversal-guarded, never cached — a reinstall shows on the next frame load. */
async function serve(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const r = records.get(url.hostname)
  if (!r || r.origin.kind !== 'folder' || !r.manifest || r.error) return notFound()
  const dir = r.held ?? r.origin.path
  let rel: string
  try {
    rel = decodeURIComponent(url.pathname)
  } catch {
    return notFound()
  }
  if (rel === '' || rel === '/') rel = `/${r.manifest.entry}`
  // A disabled app has no frames; its icon still marks its open tabs and its row in Settings, and its quick
  // actions' icons the user's lines there.
  if (r.disabled && ![r.manifest.icon, ...r.manifest.quickActions.map((a) => a.icon)].some((i) => rel === `/${i}`)) return notFound()
  const target = resolve(dir, `.${rel}`)
  if (!target.startsWith(dir + sep)) return notFound()
  try {
    const st = await fs.stat(target)
    if (!st.isFile()) return notFound()
    const res = await net.fetch(pathToFileURL(target).toString())
    const headers = new Headers(res.headers)
    const mime = MIME[extname(target).toLowerCase()]
    if (mime) headers.set('content-type', mime)
    headers.set('cache-control', 'no-store')
    return new Response(res.body, { status: 200, headers })
  } catch {
    return notFound()
  }
}

// ─── Watching + boot ──────────────────────────────────────────────────────────

let appsWatcher: FSWatcher | null = null
let linksWatcher: FSWatcher | null = null
let rescanTimer: NodeJS.Timeout | null = null

function scheduleRescan(): void {
  if (rescanTimer) clearTimeout(rescanTimer)
  rescanTimer = setTimeout(() => {
    rescanTimer = null
    void refreshApps()
  }, RESCAN_DEBOUNCE_MS)
}

function startWatching(): void {
  try {
    // One recursive descriptor for every installed app (FSEvents on macOS).
    appsWatcher = fsWatch(appsDir(), { recursive: true, persistent: false }, (_e, filename) => {
      const first = typeof filename === 'string' ? filename.split(/[/\\]/)[0] : ''
      if (first && !first.startsWith('.')) touched.add(first)
      scheduleRescan()
    })
    appsWatcher.on('error', () => {
      appsWatcher?.close()
      appsWatcher = null
    })
  } catch {
    appsWatcher = null
  }
  try {
    // Non-recursive: userData's direct entries, filtered to the links and disabled-apps files.
    linksWatcher = fsWatch(userData(), { recursive: false, persistent: false }, (_e, filename) => {
      if (filename === APP_LINKS_FILE || filename === APP_DISABLED_FILE) scheduleRescan()
    })
    linksWatcher.on('error', () => {
      linksWatcher?.close()
      linksWatcher = null
    })
  } catch {
    linksWatcher = null
  }
}

let markScanned: () => void = () => {}
const firstScan = new Promise<void>((done) => {
  markScanned = done
})

/** Resolves once the registry's first successful scan has finished: until then no app is known,
 *  so a question about one (the Host API socket authenticating a client) waits for it — and so do
 *  the teardown paths (login items, keepers), which must never act on a scan that failed. */
export function appsScanned(): Promise<void> {
  return firstScan
}

/** Run AFTER app `ready`: serve the scheme, scan, and start watching. */
export async function startAppRegistry(): Promise<void> {
  protocol.handle(APP_SCHEME, serve)
  await fs.mkdir(appsDir(), { recursive: true })
  await refreshApps()
  startWatching()
}
