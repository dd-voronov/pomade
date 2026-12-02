// Pomade — the performance log and profile capture (T-334). Measures only; changes nothing.
//
//   Sampler   every minute main asks the window for its minute (`perf:collect`); the renderer
//             answers with `perf.report` (typing delay, long tasks, heap, tabs, terminals —
//             renderer/modules/perf/). Main adds each process's CPU and memory
//             (`app.getAppMetrics`), uptime, live terminals and the sizes of the open docs, and
//             appends one JSON line to `<workspace>/Apps/Pomade/perf/<day>.jsonl`
//             (`Apps/Pomade/dev/perf/` for a dev build). A window that does not answer within
//             REPORT_WAIT_MS still gets its line, with `r: null`. Each minute also samples the
//             Mac's PTYs (pty-pressure.ts), which warns when they run low.
//   Profile   the menu's Capture Performance Profile records a Chromium trace with JS samples for
//             PROFILE_MS and saves it beside the log; the window toasts its progress
//             (`perf:profile`).
//   Runs      every launch is a run with its own id, carried by each line: a `start` line opens it
//             (with whether the previous run ended cleanly) and a clean quit closes it with the
//             minute in progress and a `quit` line (finishPerfLog, from before-quit). A run without
//             a `quit` line crashed or was killed.
//   Bounds    append-only, one file per day, a day file stops at PERF_DAY_FILE_MAX_BYTES; logs and
//             profiles older than PERF_KEEP_DAYS are pruned at start and on each new day. The
//             folder has its own `.gitignore` (`*`) and is skipped by path by the watchers, the
//             indexes, local history and the tree (shared/skipped-paths.ts).
//   Safety    every step is caught: a failure is logged once per kind and the next minute tries
//             again. Nothing here can throw into the app.
//
// Format and channels: docs/contracts/perf-log.md.

import { app, BrowserWindow, contentTracing, type IpcMain } from 'electron'
import { promises as fs } from 'node:fs'
import { isAbsolute, join } from 'node:path'

import { CH, EV } from '@shared/ipc-api'
import {
  PERF_DAY_FILE_MAX_BYTES,
  dayFileName,
  expiredPerfFiles,
  lastRunEndedCleanly,
  localDay,
  newRunId,
  perfLogDir,
  profileFileName,
  type PerfLogEntry,
  type PerfLogLine,
  type PerfProfileStatus,
  type PerfQuitLine,
  type PerfRendererReport,
  type PerfStartLine
} from '@shared/perf-log'

import { buildFlavor } from './app-settings-files'
import { configStore, pomadeVersion } from './config-store'
import { defineHandler } from './ipc'
import { composeLine, pathsToSize, rendererLine } from './perf-log-core'
import { ptyManager } from './pty-manager'
import { notePtySample, sampleMacPtys } from './pty-pressure'
import { tunedMs } from './test-tuning'
import { safeBroadcast } from './windows'

const INTERVAL_MS = tunedMs('POMADE_TEST_PERF_INTERVAL_MS', 60_000)
const PROFILE_MS = tunedMs('POMADE_TEST_PERF_PROFILE_MS', 10_000)
const REPORT_WAIT_MS = Math.min(5_000, Math.max(250, Math.floor(INTERVAL_MS / 4)))
/** The most a quit waits for the last minute and the `quit` line. */
const QUIT_WAIT_MS = 2_000
/** At most this many doc files are sized per line (a guard, far above any real tab count). */
const MAX_SIZED_PATHS = 2_000

/** Trace categories of a capture: the DevTools Performance panel's timeline plus the V8 sampling
 *  profiler, so the trace opens there with JS call stacks. */
const PROFILE_CATEGORIES = [
  'toplevel',
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.frame',
  'disabled-by-default-devtools.timeline.stack',
  'v8.execute',
  'disabled-by-default-v8.cpu_profiler',
  'blink.user_timing',
  'latencyInfo',
  'loading'
]

const warned = new Set<string>()
/** Log a failure once per kind; the sampler carries on. */
function warnOnce(kind: string, err: unknown): void {
  if (warned.has(kind)) return
  warned.add(kind)
  console.error(`[perf-log] ${kind} failed (logged once; the sampler carries on)`, err)
}

/** The active workspace's perf folder, null with no workspace. */
export function perfDir(): string | null {
  const root = configStore.getRoot()
  return root ? join(root, perfLogDir(buildFlavor(process.env, app.isPackaged))) : null
}

const preparedDirs = new Set<string>()
async function ensureDir(dir: string): Promise<void> {
  if (preparedDirs.has(dir)) return
  await fs.mkdir(dir, { recursive: true })
  const ignore = join(dir, '.gitignore')
  try {
    await fs.access(ignore)
  } catch {
    await fs.writeFile(ignore, '*\n', 'utf8')
  }
  preparedDirs.add(dir)
}

/** `<dir>:<day>` pruned already — a prune runs once per folder per day. */
const pruned = new Set<string>()
async function pruneOnce(dir: string, now: Date): Promise<void> {
  const key = `${dir}:${localDay(now)}`
  if (pruned.has(key)) return
  pruned.add(key)
  const names = await fs.readdir(dir)
  for (const name of expiredPerfFiles(names, now)) await fs.rm(join(dir, name), { force: true })
}

/** The bytes each day file holds, learned on its first append. */
const fileBytes = new Map<string, number>()
async function appendLine(dir: string, now: Date, text: string): Promise<void> {
  await ensureDir(dir)
  await pruneOnce(dir, now)
  const file = join(dir, dayFileName(now))
  let size = fileBytes.get(file)
  if (size === undefined) size = await fs.stat(file).then((s) => s.size, () => 0)
  const bytes = Buffer.byteLength(text) + 1
  if (size + bytes > PERF_DAY_FILE_MAX_BYTES) {
    warnOnce('day file full', new Error(`${file} reached ${PERF_DAY_FILE_MAX_BYTES} bytes`))
    fileBytes.set(file, size)
    return
  }
  try {
    await fs.appendFile(file, `${text}\n`, 'utf8')
  } catch (err) {
    // The folder may have been removed under us: prepare it again next minute.
    preparedDirs.delete(dir)
    fileBytes.delete(file)
    throw err
  }
  fileBytes.set(file, size + bytes)
}

async function docSizes(root: string, paths: readonly string[]): Promise<Map<string, number>> {
  const sizes = new Map<string, number>()
  await Promise.all(
    paths.slice(0, MAX_SIZED_PATHS).map(async (p) => {
      try {
        const st = await fs.stat(isAbsolute(p) ? p : join(root, p))
        if (st.isFile()) sizes.set(p, st.size)
      } catch {
        /* gone or unreadable: no size */
      }
    })
  )
  return sizes
}

function ptyStats(): { live: number; ringChars: number } {
  let live = 0
  let ringChars = 0
  for (const t of ptyManager.list()) {
    if (t.alive) live += 1
    ringChars += ptyManager.buffer(t.termId).length
  }
  return { live, ringChars }
}

/** This launch's run id; every line carries it. */
const RUN = newRunId(Date.now(), process.pid)
/** Folders this run's `start` line is in already. */
const startedIn = new Set<string>()

/** The folder's entries, newest first, read back from its day files (newest file first) until a
 *  `start` line — enough to tell whether the previous run ended with a `quit`. */
async function* entriesNewestFirst(dir: string): AsyncGenerator<{ ev?: unknown; run?: unknown }> {
  const names = await fs.readdir(dir).catch(() => [] as string[])
  const days = names.filter((n) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(n)).sort().reverse()
  for (const name of days) {
    const text = await fs.readFile(join(dir, name), 'utf8').catch(() => '')
    const rows = text.split('\n')
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (!rows[i].trim()) continue
      try {
        const e = JSON.parse(rows[i]) as unknown
        if (e && typeof e === 'object') yield e as { ev?: unknown; run?: unknown }
      } catch {
        /* a torn line (a crash mid-append): skipped */
      }
    }
  }
}

async function lastRunEnded(dir: string): Promise<boolean | null> {
  const seen: { ev?: unknown; run?: unknown }[] = []
  for await (const e of entriesNewestFirst(dir)) {
    seen.push(e)
    if (e.ev === 'start') break
  }
  return lastRunEndedCleanly(seen)
}

/** Append `entry` to the active workspace's folder, after this run's `start` line. */
async function appendEntry(make: (dir: string, root: string) => Promise<PerfLogEntry | null>): Promise<void> {
  const dir = perfDir()
  const root = configStore.getRoot()
  if (!dir || !root) return
  if (!startedIn.has(dir)) {
    const now = new Date()
    const start: PerfStartLine = {
      ev: 'start',
      run: RUN,
      t: now.toISOString(),
      v: pomadeVersion(),
      up: Math.round(process.uptime()),
      pid: process.pid,
      prevClean: await lastRunEnded(dir)
    }
    await appendLine(dir, now, JSON.stringify(start))
    startedIn.add(dir)
  }
  const entry = await make(dir, root)
  if (entry) await appendLine(dir, new Date(entry.t), JSON.stringify(entry))
}

/** Every write goes through one chain, so lines land in order and a quit waits for the minute. */
let chain: Promise<void> = Promise.resolve()
function enqueue(kind: string, make: (dir: string, root: string) => Promise<PerfLogEntry | null>): Promise<void> {
  chain = chain.then(() => appendEntry(make)).catch((err: unknown) => warnOnce(kind, err))
  return chain
}

async function minuteLine(root: string, report: PerfRendererReport | null): Promise<PerfLogLine> {
  const started = performance.now()
  const now = new Date()
  const metrics = app.getAppMetrics()
  const [sizes, macPtys] = await Promise.all([
    report ? docSizes(root, pathsToSize(report)) : Promise.resolve(new Map<string, number>()),
    sampleMacPtys()
  ])
  notePtySample(macPtys)
  const line = composeLine({
    run: RUN,
    now,
    version: pomadeVersion(),
    uptimeSec: process.uptime(),
    metrics,
    ptys: ptyStats(),
    macPtys,
    renderer: report ? rendererLine(report, sizes) : null,
    costMs: 0
  })
  line.costMs = Math.round((performance.now() - started) * 10) / 10
  return line
}

let seq = 0
let pending: { seq: number; timer: ReturnType<typeof setTimeout>; done: () => void } | null = null

function settle(report: PerfRendererReport | null): void {
  if (!pending) return
  const { timer, done } = pending
  clearTimeout(timer)
  pending = null
  void enqueue('write', (_dir, root) => minuteLine(root, report)).finally(done)
}

/** Ask the window for its minute and write the line (without the window's part when it does not
 *  answer within `waitMs`). Resolves once the line is written. */
function collectMinute(waitMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    try {
      // A window that missed the last minute's deadline: write that minute without it.
      if (pending) settle(null)
      const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && !w.webContents.isDestroyed())
      seq += 1
      pending = { seq, timer: setTimeout(() => settle(null), waitMs), done: resolve }
      if (win) win.webContents.send(EV.perfCollect, seq)
      else settle(null)
    } catch (err) {
      warnOnce('tick', err)
      resolve()
    }
  })
}

let timer: ReturnType<typeof setInterval> | null = null

export function registerPerfLog(ipc: IpcMain): void {
  defineHandler(ipc, CH.perf.report, (_e, reportSeq, report) => {
    if (pending?.seq === reportSeq) settle(report)
  })
}

/** Start the run: its `start` line now, then one line a minute. */
export function startPerfLog(): void {
  if (timer) return
  try {
    // The first call starts every process's CPU counter; each later one reads the average since.
    app.getAppMetrics()
  } catch (err) {
    warnOnce('metrics', err)
  }
  void enqueue('start', () => Promise.resolve(null))
  timer = setInterval(() => void collectMinute(REPORT_WAIT_MS), INTERVAL_MS)
  timer.unref()
}

let quitting: Promise<void> | null = null

/** A clean quit: stop the minutes, write the minute in progress (the window still answers here,
 *  before it closes) and then the `quit` line. Bounded: never holds a quit past QUIT_WAIT_MS. */
export function finishPerfLog(): Promise<void> {
  if (quitting) return quitting
  if (timer) clearInterval(timer)
  timer = null
  const run = async (): Promise<void> => {
    await collectMinute(Math.min(REPORT_WAIT_MS, 1_000))
    await enqueue('quit', () => {
      const quit: PerfQuitLine = {
        ev: 'quit',
        run: RUN,
        t: new Date().toISOString(),
        v: pomadeVersion(),
        up: Math.round(process.uptime())
      }
      return Promise.resolve(quit)
    })
  }
  quitting = Promise.race([run(), new Promise<void>((resolve) => setTimeout(resolve, QUIT_WAIT_MS))])
  return quitting
}

let capturing = false

function tellProfile(status: PerfProfileStatus): void {
  safeBroadcast(EV.perfProfile, status)
}

/** Record PROFILE_MS of a Chromium trace with JS samples into the perf folder. */
export async function captureProfile(): Promise<void> {
  if (capturing) {
    tellProfile({ state: 'busy' })
    return
  }
  const dir = perfDir()
  if (!dir) {
    tellProfile({ state: 'failed', message: 'no workspace is open' })
    return
  }
  capturing = true
  const file = profileFileName(new Date())
  const target = join(dir, file)
  let recording = false
  try {
    await ensureDir(dir)
    await contentTracing.startRecording({ included_categories: PROFILE_CATEGORIES, excluded_categories: ['*'] })
    recording = true
    tellProfile({ state: 'recording', seconds: Math.round(PROFILE_MS / 100) / 10 })
    await new Promise((resolve) => setTimeout(resolve, PROFILE_MS))
    recording = false
    const path = await contentTracing.stopRecording(target)
    tellProfile({ state: 'saved', file, path })
  } catch (err) {
    console.error('[perf-log] profile capture failed', err)
    if (recording) {
      await contentTracing.stopRecording(target).catch(() => undefined)
      await fs.rm(target, { force: true }).catch(() => undefined)
    }
    tellProfile({ state: 'failed', message: err instanceof Error ? err.message : String(err) })
  } finally {
    capturing = false
  }
}
