// Pomade — E-044: local history. A snapshot of every project text file and picture each time its content
// changes on disk — Pomade's own save or any other writer — kept 7 days in the workspace's store.
//
//   Trigger     the platform watcher's tap (fs-watch.ts — one held recursive descriptor on the
//               workspace root, covering every project, never a watcher of its own). An event only
//               touches the path's quiet window (local-history-scheduler.ts); nothing is read
//               until the path has been quiet, and at most WORKERS files are processed at once.
//   Filter      cheap name rules first (shared/local-history.ts: binary extensions, node_modules,
//               .git…), then the version rule (`versionRule`): a document open in the Editor
//               (doc-watch.ts's open set) or an extension in `Always keep every change for` gets
//               every change; an extension in `Never keep versions of` is a streaming file — its
//               events are dropped before the quiet window; any other file is subject to the burst
//               rule. Then one stat (not a file, over its kind's
//               `MAX_FILE_BYTES`, empty, or the same mtime + size as last time: stop); a streaming file (`StreamingFiles`) stops here unread — a new stat
//               keeps it streaming. Then the read (a text with a NUL byte or invalid UTF-8: stop; a
//               picture written meanwhile: its quiet window starts again), the hash
//               against the path's newest snapshot (same content: stop, no burst counted), then
//               one burst under the burst rule (more than 12 within an hour → streaming: no
//               versions until an hour of quiet; its versions stay), and only for genuinely new
//               content `git check-ignore` (ignored by git: stop). Pomade's own
//               saves, moves and keep-now requests skip the version rule: they are always kept.
//               The two lists are app settings, applied the moment they are saved.
//   Opened      a picture that comes to be open in the Editor is kept as it is then (`keepOpened`),
//               unless git has it or the space is taken: a text's old content is in the Editor when
//               another writer replaces it, a picture's is nowhere.
//   Origin      Pomade's own save calls `noteSaved` right after its write succeeded; a snapshot
//               whose content is exactly that save is 'saved'. A rename or move — Pomade's own
//               (`noteMoved`), or a file that appears holding exactly the newest snapshot of a path
//               that no longer exists (a terminal `mv`, `git mv`) — carries the old path's snapshots
//               to the new one and keeps a 'renamed' snapshot naming the old path. Every other one
//               is 'disk'.
//   Storage     two stores (`VersionKind`: texts, pictures) of local-history-store.ts in the active
//               workspace's `Apps/Pomade/local-history/` (`Apps/Pomade/dev/local-history/` for a dev
//               build); the stores follow a workspace switch.
//   Limits      each store has a size cap of its own, the settings `localHistoryCapMb` and
//               `localHistoryPicturesCapMb` (a lower one prunes at once), so one kind never pushes
//               out the other; Settings' Delete purges one group — the Local versions here, or the
//               Discarded drafts in recovery-store — kept before a moment, previewed first.
//
// A file that did not change while Pomade ran has no snapshot: nothing walks the workspace.

import { app, type IpcMain } from 'electron'
import { execFile } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

import { CH, EV } from '@shared/ipc-api'
import {
  MAX_FILE_BYTES,
  PICTURES_STORE_DIR,
  STREAMING_BURSTS,
  STREAMING_WINDOW_MS,
  VERSION_KINDS,
  capBytesOf,
  isTrackablePath,
  localHistoryStoreDir,
  looksBinary,
  pathBeforeMove,
  versionKind,
  versionRule,
  type PurgeGroup,
  type PurgePreview,
  type RemovalSize,
  type SnapshotRef,
  type VersionKind,
  type VersionLists,
  type VersionRule
} from '@shared/local-history'
import { DEFAULT_LOCAL_HISTORY_ALWAYS, DEFAULT_LOCAL_HISTORY_NEVER, type AppSettings } from '@shared/types'

import { buildFlavor } from './app-settings-files'
import { configStore, onAppSettingsChanged, onWorkspaceReady, onWorkspaceTeardown } from './config-store'
import { isDocOpen, openDocs } from './doc-watch'
import { holdAppWatch, releaseAppWatch, tapWorkspaceChanges, type RawWorkspaceChange } from './fs-watch'
import { GIT_READ_ENV } from './git-state'
import { defineHandler } from './ipc'
import { LocalHistoryStore } from './local-history-store'
import { PathScheduler, StreamingFiles } from './local-history-scheduler'
import { machineId } from './machine-id'
import { measureDrafts, purgeDrafts } from './recovery-store'
import { tunedMs } from './test-tuning'
import { abs, requireRoot } from './ws-path'
import { safeBroadcast } from './windows'

const execFileP = promisify(execFile)

/** A path is snapshotted once its events have been quiet this long. */
const DEBOUNCE_MS = tunedMs('POMADE_TEST_LOCAL_HISTORY_DEBOUNCE_MS', 1500)
/** …or this long after its first event when they never go quiet. */
const MAX_WAIT_MS = tunedMs('POMADE_TEST_LOCAL_HISTORY_MAX_WAIT_MS', 20_000)
/** Files read and hashed at once. */
const WORKERS = 2
/** Distinct paths waiting at once; further ones in a burst are dropped. */
const PENDING_LIMIT = 2000
/** The first prune runs this long after launch, then hourly. */
const PRUNE_DELAY_MS = tunedMs('POMADE_TEST_LOCAL_HISTORY_PRUNE_DELAY_MS', 30_000)
const PRUNE_EVERY_MS = 60 * 60 * 1000
const STAT_CACHE_LIMIT = 5000
const OWN_WRITES_LIMIT = 1000

/** The active workspace's stores. */
let stores: Record<VersionKind, LocalHistoryStore> | null = null
const storeOf = (rel: string): LocalHistoryStore | null => stores?.[versionKind(rel)] ?? null
/** The bytes of pictures kept since their store was last pruned. */
let picturesGrown = 0
let scheduler: PathScheduler | null = null
let untap: (() => void) | null = null
let heldKey: string | null = null
let workspace: string | null = null
let pruneTimer: NodeJS.Timeout | null = null

/** path → `mtimeMs:size` of the last file state that was looked at (kept or deliberately skipped). */
const seen = new Map<string, string>()
/** path → when its "ignored by git" verdict stops being trusted: an ignored file that is written
 *  all the time costs one `git check-ignore` a minute, not one per write. */
const ignoredUntil = new Map<string, number>()
const IGNORED_TRUST_MS = 60_000
/** path → hash of the content Pomade's own last save wrote there. */
const ownWrites = new Map<string, string>()
/** Pomade's own recent renames and moves, newest last: a file found at (or under) `to` before
 *  `until` arrived from `from` — its next snapshot is the 'renamed' one. */
const moves: { from: string; to: string; until: number; arrived: Set<string> }[] = []
const MOVE_TRUST_MS = 60_000
const MOVES_LIMIT = 200
/** Paths whose next job is Pomade's own save or move: kept whatever the version rule says. */
const forced = new Set<string>()
/** Pictures that just came to be open in the Editor, until their job runs. */
const opened = new Set<string>()
/** picture → the content hash of one state of its file (`stampOf`). */
const pictureHashes = new Map<string, { stamp: string; hash: string }>()
const PICTURE_HASHES_LIMIT = 200
/** The settings `Always keep every change for` / `Never keep versions of`. */
let lists: VersionLists = { always: DEFAULT_LOCAL_HISTORY_ALWAYS, never: DEFAULT_LOCAL_HISTORY_NEVER }
/** The settings `localHistoryCapMb` and `localHistoryPicturesCapMb`, in bytes. */
let capSettings: Record<VersionKind, number> = { text: capBytesOf(undefined), pictures: capBytesOf(undefined) }
const streaming = new StreamingFiles({ bursts: STREAMING_BURSTS, windowMs: STREAMING_WINDOW_MS, limit: STAT_CACHE_LIMIT })

function strings(value: unknown, fallback: string[]): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : fallback
}

/** `changed`: the user just saved a setting (not the workspace's settings being loaded) — a lower
 *  cap then prunes at once; at load the cap waits for the scheduled prune, off the startup path. */
function applySettings(settings: AppSettings, changed: boolean): void {
  lists = {
    always: strings(settings.localHistoryAlways, DEFAULT_LOCAL_HISTORY_ALWAYS),
    never: strings(settings.localHistoryNever, DEFAULT_LOCAL_HISTORY_NEVER)
  }
  const before = { text: capBytes('text'), pictures: capBytes('pictures') }
  capSettings = { text: capBytesOf(settings.localHistoryCapMb), pictures: capBytesOf(settings.localHistoryPicturesCapMb) }
  for (const kind of VERSION_KINDS) {
    const cap = capBytes(kind)
    if (cap === before[kind] || !stores) continue
    stores[kind].setCap(cap)
    // A lower cap applies at once: the oldest versions over it go now, not at the next hourly prune.
    if (changed && cap < before[kind]) void pruneNow([kind], true).catch(() => undefined)
  }
}

function ruleFor(rel: string): VersionRule {
  return versionRule(rel, lists, isDocOpen(rel))
}

function remember<V>(map: Map<string, V>, key: string, value: V, limit: number): void {
  map.delete(key)
  map.set(key, value)
  if (map.size > limit) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}

const CAP_HOOK: Record<VersionKind, string> = {
  text: 'POMADE_TEST_LOCAL_HISTORY_CAP_BYTES',
  pictures: 'POMADE_TEST_LOCAL_HISTORY_PICTURES_CAP_BYTES'
}

/** A store's size cap: the setting, or its test hook over it. */
function capBytes(kind: VersionKind): number {
  const raw = Number(process.env[CAP_HOOK[kind]])
  return Number.isFinite(raw) && raw > 0 ? raw : capSettings[kind]
}

/** Open `root`'s stores. */
function openStores(root: string): void {
  const dir = join(root, localHistoryStoreDir(buildFlavor(process.env, app.isPackaged)))
  stores = {
    text: new LocalHistoryStore({ dir, machine: machineId, capBytes: capBytes('text') }),
    pictures: new LocalHistoryStore({ dir: join(dir, PICTURES_STORE_DIR), content: 'bytes', machine: machineId, capBytes: capBytes('pictures') })
  }
}

/** One state of a file: the same again means the same content, unread. */
const stampOf = (st: { mtimeMs: number; size: number }): string => `${st.mtimeMs}:${st.size}`

/** Is the file ignored by the git repository holding it? A directory outside any repo, or any git
 *  failure, is "not ignored": a version is kept rather than lost. */
async function isGitIgnored(absPath: string): Promise<boolean> {
  try {
    await execFileP('git', ['check-ignore', '-q', '--', basename(absPath)], {
      cwd: dirname(absPath),
      env: GIT_READ_ENV,
      timeout: 5000
    })
    return true
  } catch {
    return false
  }
}

/** Does git hold the file's content (it is committed as it is), or ignore it? False outside any repo. */
async function isCleanOrIgnored(absPath: string): Promise<boolean> {
  try {
    const { stdout } = await execFileP('git', ['status', '--porcelain', '--', basename(absPath)], {
      cwd: dirname(absPath),
      env: GIT_READ_ENV,
      timeout: 5000
    })
    return stdout === ''
  } catch {
    return false
  }
}

/** Pictures just opened in the Editor: each is kept as it is, once it has stayed open for a quiet window. */
export function keepOpened(paths: readonly string[]): void {
  for (const rel of paths) {
    if (!scheduler || rel.startsWith('/') || versionKind(rel) !== 'pictures' || !isTrackablePath(rel)) continue
    opened.add(rel)
    scheduler.touch(rel)
  }
}

/** One path's job: decide whether the file holds a new, trackable version, and keep it. `force`:
 *  Pomade's own save, move or keep-now — the version rule does not apply. */
async function snapshot(root: string, rel: string, force = false): Promise<void> {
  const kind = versionKind(rel)
  const s = storeOf(rel)
  if (!s || workspace !== root) return
  // The job of a picture that was opened, not changed: one that was only passed by is not kept.
  const justOpened = opened.delete(rel) && !force
  if (justOpened && !isDocOpen(rel)) return
  if ((ignoredUntil.get(rel) ?? 0) > Date.now()) return
  const rule = force ? 'every' : ruleFor(rel)
  if (rule === 'none') return
  const target = abs(rel)
  let st
  try {
    st = await fsp.stat(target)
  } catch {
    return
  }
  const stamp = stampOf(st)
  if (!st.isFile() || st.size === 0 || st.size > MAX_FILE_BYTES[kind]) {
    remember(seen, rel, stamp, STAT_CACHE_LIMIT)
    return
  }
  if (seen.get(rel) === stamp) return
  // A streaming file is not read at all: its changes (any new stat) keep it streaming.
  if (rule === 'bursts' && streaming.isStreaming(rel, Date.now())) {
    streaming.burst(rel, Date.now())
    remember(seen, rel, stamp, STAT_CACHE_LIMIT)
    return
  }
  const bytes = await fsp.readFile(target)
  if (workspace !== root) return
  if (kind === 'pictures') {
    // Written while it was read: half a picture is no version.
    const after = await fsp.stat(target).catch(() => null)
    if (!after || stampOf(after) !== stamp) {
      if (force) forced.add(rel)
      scheduler?.touch(rel)
      return
    }
  }
  remember(seen, rel, stamp, STAT_CACHE_LIMIT)
  // A burst is a change of content: a touch or rewrite of the same text counts nothing. Content
  // with no baseline to compare (binary, invalid UTF-8) counts at every new stat.
  const burst = (): boolean => rule === 'bursts' && streaming.burst(rel, Date.now())
  if (kind === 'text' && !isText(bytes)) {
    burst()
    return
  }
  const hash = s.hashOf(bytes)
  if (kind === 'pictures') remember(pictureHashes, rel, { stamp, hash }, PICTURE_HASHES_LIMIT)
  const newest = await s.newestHash(rel)
  // A rename keeps the content: new content at a moved path is an edit, not the arrival.
  // Marked arrived at once (same tick): a second job for the path keeps no second rename.
  const moved = newest === null || newest === hash ? movedFrom(rel) : null
  if (moved !== null) markArrived(rel)
  if (newest === hash && moved === null) return
  if (burst()) return
  if (justOpened) {
    if ((await isCleanOrIgnored(target)) || (await s.usedBytes()) + bytes.length > capBytes(kind)) return
  } else if (await isGitIgnored(target)) {
    remember(ignoredUntil, rel, Date.now() + IGNORED_TRUST_MS, STAT_CACHE_LIMIT)
    return
  }
  if (workspace !== root) return
  const from = moved ?? (newest === null ? await vanishedSource(s, hash) : null)
  if (from !== null) await s.move(from, rel)
  const origin = from !== null ? 'renamed' : ownWrites.get(rel) === hash ? 'saved' : 'disk'
  const ref = await s.record(rel, bytes, origin, from ?? undefined)
  if (!ref) return
  safeBroadcast(EV.localHistoryChanged, rel)
  if (kind === 'pictures') pictureKept(bytes.length)
}

/** Valid UTF-8 without a NUL byte near its start. */
function isText(bytes: Buffer): boolean {
  return !looksBinary(bytes) && Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes)
}

/** Pictures are large: a drawing that is made again and again would take many times the cap before the
 *  hourly prune. One runs as soon as a quarter of the cap was added. */
function pictureKept(bytes: number): void {
  picturesGrown += bytes
  if (picturesGrown > capBytes('pictures') / 4) void pruneNow(['pictures']).catch(() => undefined)
}

/** The path `rel` had before one of Pomade's own recent renames or moves; null when none covers it. */
function movedFrom(rel: string): string | null {
  const now = Date.now()
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i]
    if (m.until < now || m.arrived.has(rel)) continue
    const before = pathBeforeMove(rel, m.from, m.to)
    if (before !== null) return before
  }
  return null
}

/** A file's arrival under its new name is recorded once. */
function markArrived(rel: string): void {
  for (const m of moves) if (pathBeforeMove(rel, m.from, m.to) !== null) m.arrived.add(rel)
}

/** A rename made outside Pomade (a terminal `mv`, `git mv`, Finder): a path with no snapshots
 *  whose content is exactly the newest snapshot of a path that no longer exists came from there. */
async function vanishedSource(s: LocalHistoryStore, hash: string): Promise<string | null> {
  for (const path of await s.known({ newest: hash })) {
    const gone = await fsp.stat(abs(path)).then(() => false, () => true)
    if (gone) return path
  }
  return null
}

function onChange(change: RawWorkspaceChange): void {
  if (!isTrackablePath(change.path) || ruleFor(change.path) === 'none') return
  opened.delete(change.path)
  scheduler?.touch(change.path)
}

/** Pomade just saved `content` to the workspace-relative `rel`: snapshot it now, marked as saved
 *  in Pomade (no quiet window — a save is the user's own act). */
export function noteSaved(rel: string, content: string): void {
  const s = storeOf(rel)
  if (!scheduler || !s || !isTrackablePath(rel)) return
  remember(ownWrites, rel, s.hashOf(content), OWN_WRITES_LIMIT)
  forced.add(rel)
  seen.delete(rel)
  ignoredUntil.delete(rel)
  scheduler.now(rel)
}

/** T-226 — keep `rel`'s current content as a snapshot right away (a version tab is about to
 *  replace it). True when that content is the path's newest snapshot afterwards — kept now, or
 *  already the newest; false when local history does not keep this file. */
export async function keepNow(rel: string): Promise<boolean> {
  const root = workspace
  if (!root || rel.startsWith('/') || !isTrackablePath(rel)) return false
  let bytes: Buffer
  try {
    await snapshot(root, rel, true)
    bytes = await fsp.readFile(abs(rel))
  } catch {
    return false
  }
  if (bytes.length === 0 || (versionKind(rel) === 'text' && !isText(bytes))) return false
  const s = storeOf(rel)
  return s !== null && workspace === root && (await s.newestHash(rel)) === s.hashOf(bytes)
}

/** A local version of a picture, and `read` for its bytes; null when it is not kept. */
export async function pictureSnapshot(rel: string, id: string): Promise<(SnapshotRef & { read: () => Promise<Buffer | null> }) | null> {
  const s = versionKind(rel) === 'pictures' ? storeOf(rel) : null
  const found = await s?.find(rel, id)
  return s && found ? { ...found, read: () => s.readBytes(rel, id) } : null
}

/** The picture at `rel` holds `current` and is about to be replaced by one of `nextSize` bytes: keep
 *  `current` first, whatever the version rule and git say. Resolves once it is safely in the store; throws a
 *  plain sentence when it cannot be kept there. */
export async function keepReplacedPicture(rel: string, current: Buffer, nextSize: number): Promise<void> {
  const s = storeOf(rel)
  if (!s) throw new Error('No workspace is open.')
  // Both must fit, or the next prune would take the one that is replaced.
  const kept = nextSize > MAX_FILE_BYTES.pictures ? 0 : nextSize
  if (current.length + kept > capBytes('pictures')) {
    throw new Error('The space for local versions of pictures is too small to keep the picture that is on disk now. Nothing was changed.')
  }
  try {
    await s.secure(rel, current, 'disk', kept)
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    throw new Error(`The picture that is on disk now could not be kept as a version, so nothing was changed: ${why}`)
  }
  safeBroadcast(EV.localHistoryChanged, rel)
}

/** Pomade just put `bytes` in place of the picture at `rel`: its version is kept now, as saved in Pomade. */
export async function noteRestoredPicture(rel: string, bytes: Buffer): Promise<void> {
  const s = storeOf(rel)
  if (!s || bytes.length > MAX_FILE_BYTES.pictures) return
  remember(ownWrites, rel, s.hashOf(bytes), OWN_WRITES_LIMIT)
  if (await s.record(rel, bytes, 'saved')) safeBroadcast(EV.localHistoryChanged, rel)
  pictureKept(bytes.length)
}

/** The hash of the picture on disk at `rel`, as its versions have it; null when it is too large to have any.
 *  A state of the file that was looked at before is not read again. */
async function diskHash(rel: string): Promise<string | null> {
  const s = versionKind(rel) === 'pictures' ? storeOf(rel) : null
  if (!s) return null
  const target = abs(rel)
  const st = await fsp.stat(target)
  if (!st.isFile() || st.size > MAX_FILE_BYTES.pictures) return null
  const known = pictureHashes.get(rel)
  if (known?.stamp === stampOf(st)) return known.hash
  const hash = s.hashOf(await fsp.readFile(target))
  remember(pictureHashes, rel, { stamp: stampOf(st), hash }, PICTURE_HASHES_LIMIT)
  return hash
}

/** Pomade just renamed or moved `from` (a file or a folder) to `to`, both workspace-relative:
 *  the snapshots of every path it covers follow it, and each file's next snapshot (kept right
 *  away for the paths that had snapshots) is the 'renamed' one naming its old path. */
export async function noteMoved(from: string, to: string): Promise<void> {
  const root = workspace
  if (!scheduler || !root || from === to) return
  moves.push({ from, to, until: Date.now() + MOVE_TRUST_MS, arrived: new Set() })
  if (moves.length > MOVES_LIMIT) moves.shift()
  for (const s of Object.values(stores ?? {})) {
    for (const path of await s.known({ under: from })) {
      const dest = to + path.slice(from.length)
      await s.move(path, dest)
      seen.delete(dest)
      forced.add(dest)
      scheduler?.now(dest)
    }
  }
  if (isTrackablePath(to)) {
    seen.delete(to)
    forced.add(to)
    scheduler?.now(to)
  }
}

/** Tell open History panels which paths lost versions. */
function broadcastChanged(paths: readonly string[]): void {
  for (const p of paths) safeBroadcast(EV.localHistoryChanged, p)
}

/** `hard`: the user asked for the room, so it is made on the disk at once (`LocalHistoryStore.prune`). */
async function pruneNow(kinds: readonly VersionKind[] = VERSION_KINDS, hard = false): Promise<void> {
  const from = stores
  if (!from) return
  if (kinds.includes('pictures')) picturesGrown = 0
  for (const kind of kinds) broadcastChanged(await from[kind].prune(hard))
}

function schedulePrune(delay: number): void {
  if (pruneTimer) clearTimeout(pruneTimer)
  pruneTimer = setTimeout(() => {
    void pruneNow()
      .catch(() => undefined)
      .finally(() => schedulePrune(PRUNE_EVERY_MS))
  }, delay)
  pruneTimer.unref()
}

const DAY_MS = 24 * 60 * 60 * 1000
const NOTHING: RemovalSize = { versions: 0, bytes: 0 }
const sum = (sizes: readonly RemovalSize[]): RemovalSize =>
  sizes.reduce((a, b) => ({ versions: a.versions + b.versions, bytes: a.bytes + b.bytes }), NOTHING)

function purgeGroup(group: unknown): PurgeGroup {
  if (group === 'local' || group === 'discarded') return group
  throw new Error(`Unknown group: ${String(group)}`)
}

/** T-234 — Settings' Delete, previewed: the versions of `group` kept more than `olderThanDays`
 *  days ago, as of now. */
async function previewPurge(group: unknown, olderThanDays: unknown): Promise<PurgePreview> {
  requireRoot()
  const g = purgeGroup(group)
  const days = typeof olderThanDays === 'number' && Number.isFinite(olderThanDays) && olderThanDays > 0 ? olderThanDays : 0
  const before = Date.now() - days * DAY_MS
  const size = g === 'discarded' ? await measureDrafts(before) : sum(await Promise.all(Object.values(stores ?? {}).map((s) => s.measurePurge(before))))
  return { group: g, before, ...size }
}

/** T-234 — Settings' Delete: the versions of `group` kept before `before`. */
async function purge(group: unknown, before: unknown): Promise<RemovalSize> {
  requireRoot()
  const g = purgeGroup(group)
  if (typeof before !== 'number' || !Number.isFinite(before)) throw new Error('No time to delete before')
  if (g === 'discarded') return purgeDrafts(before)
  const gone = await Promise.all(Object.values(stores ?? {}).map((s) => s.purge(before)))
  broadcastChanged(gone.flatMap((g) => g.paths))
  return sum(gone.map((g) => g.removed))
}

function kindOf(kind: unknown): VersionKind {
  if (kind === 'text' || kind === 'pictures') return kind
  throw new Error(`Unknown kind of version: ${String(kind)}`)
}

/** Start watching the open workspace. */
export function startLocalHistory(): void {
  stopLocalHistory()
  const root = configStore.getRoot()
  if (!root) return
  workspace = root
  openStores(root)
  scheduler = new PathScheduler({
    debounceMs: DEBOUNCE_MS,
    maxWaitMs: MAX_WAIT_MS,
    concurrency: WORKERS,
    limit: PENDING_LIMIT,
    run: (rel) => snapshot(root, rel, forced.delete(rel))
  })
  void configStore.getAppSettings().then((settings) => applySettings(settings, false), () => undefined)
  heldKey = holdAppWatch('')
  untap = tapWorkspaceChanges(onChange)
  schedulePrune(PRUNE_DELAY_MS)
  // Tabs the renderer declared before this ran.
  keepOpened(openDocs())
}

/** Stop and drop everything per-workspace (workspace switch, quit). */
export function stopLocalHistory(): void {
  untap?.()
  untap = null
  if (heldKey !== null) releaseAppWatch(heldKey)
  heldKey = null
  scheduler?.stop()
  scheduler = null
  if (pruneTimer) clearTimeout(pruneTimer)
  pruneTimer = null
  workspace = null
  stores = null
  picturesGrown = 0
  seen.clear()
  ignoredUntil.clear()
  ownWrites.clear()
  forced.clear()
  opened.clear()
  pictureHashes.clear()
  streaming.clear()
  moves.length = 0
  capSettings = { text: capBytesOf(undefined), pictures: capBytesOf(undefined) }
}

export function registerLocalHistory(ipc: IpcMain): void {
  defineHandler(ipc, CH.localHistory.list, async (_e, path) => {
    requireRoot()
    return (await storeOf(path)?.list(path)) ?? []
  })
  defineHandler(ipc, CH.localHistory.read, async (_e, path, id) => {
    requireRoot()
    // A picture's bytes never cross IPC: it is drawn from an address (`pictures.version`).
    return versionKind(path) === 'pictures' ? null : ((await storeOf(path)?.read(path, id)) ?? null)
  })
  defineHandler(ipc, CH.localHistory.keep, (_e, path) => keepNow(path))
  defineHandler(ipc, CH.localHistory.previewPurge, (_e, group, days) => previewPurge(group, days))
  defineHandler(ipc, CH.localHistory.purge, (_e, group, before) => purge(group, before))
  defineHandler(ipc, CH.localHistory.previewCap, async (_e, kind, capMb) => {
    requireRoot()
    return (await stores?.[kindOf(kind)].measurePrune(capBytesOf(capMb))) ?? NOTHING
  })
  defineHandler(ipc, CH.localHistory.used, async () => {
    requireRoot()
    return { text: (await stores?.text.usedBytes()) ?? 0, pictures: (await stores?.pictures.usedBytes()) ?? 0 }
  })
  defineHandler(ipc, CH.localHistory.diskHash, (_e, path) => diskHash(path))
  onWorkspaceTeardown(() => stopLocalHistory())
  onWorkspaceReady(() => startLocalHistory())
  onAppSettingsChanged((settings) => applySettings(settings, true))
}
