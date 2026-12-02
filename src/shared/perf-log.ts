// Pomade — the performance log's shared types and pure decisions (T-334). The renderer measures
// typing delay and long tasks, main adds process metrics and context and appends one JSON line a
// minute to the workspace's perf folder; a captured profile lands beside the log. Where the folder
// is, what a line holds, which files a prune removes and how a minute's key delays are summarized
// are decided here and pinned by vitest (perf-log.unit.test.ts). Format: docs/contracts/perf-log.md.

import type { TabKind } from './types'

/** Log files and profiles are kept this many days. */
export const PERF_KEEP_DAYS = 30

/** A day's log stops growing past this size (a runaway guard; a normal day is ~2 MB). */
export const PERF_DAY_FILE_MAX_BYTES = 32 * 1024 * 1024

/** Event Timing reports only key presses at least this slow (ms); faster ones are only counted. */
export const PERF_KEY_THRESHOLD_MS = 16

/** Where a workspace keeps the performance log, relative to its root: the stable Pomade in
 *  `Apps/Pomade/perf`, a dev build in `Apps/Pomade/dev/perf`, so a dev run never mixes into the
 *  stable log. */
export function perfLogDir(flavor: 'stable' | 'dev'): string {
  return flavor === 'stable' ? 'Apps/Pomade/perf' : 'Apps/Pomade/dev/perf'
}

/** Is `rel` inside either flavor's perf folder? Skipped by path like the local-history stores: a
 *  line appended every minute must reach no watcher, index or snapshot. */
export function isPerfLogPath(rel: string): boolean {
  return (['stable', 'dev'] as const).some((f) => {
    const dir = perfLogDir(f)
    return rel === dir || rel.startsWith(`${dir}/`)
  })
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0')

/** `2026-03-07` — the local calendar day of `d`. */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The log file for the local day of `d`: `2026-03-07.jsonl`. */
export function dayFileName(d: Date): string {
  return `${localDay(d)}.jsonl`
}

/** A captured profile's file name: `profile-2026-03-07-142233.json` (local time). */
export function profileFileName(d: Date): string {
  return `profile-${localDay(d)}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.json`
}

const DAY_FILE = /^(\d{4})-(\d{2})-(\d{2})\.jsonl$/
const PROFILE_FILE = /^profile-(\d{4})-(\d{2})-(\d{2})-\d{6}\.json$/

/** The files of a perf folder a prune removes: logs and profiles whose day is more than
 *  `keepDays` days before `now`'s day. Anything else in the folder is never touched. */
export function expiredPerfFiles(names: readonly string[], now: Date, keepDays = PERF_KEEP_DAYS): string[] {
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - keepDays)
  return names.filter((name) => {
    const m = DAY_FILE.exec(name) ?? PROFILE_FILE.exec(name)
    if (!m) return false
    const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    return day.getTime() < cutoff.getTime()
  })
}

/** The `q`-quantile (0..1) of ascending `sorted`, nearest-rank; 0 for an empty list. */
export function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(q * sorted.length)))
  return sorted[rank - 1]
}

/** A minute's key presses: how many, how many were slow (≥ the threshold), and the delay from
 *  key press to the next paint at p50 / p95 / max in ms. Presses under the threshold are not
 *  reported by Event Timing, so they count as 0 in the percentiles: a p50 of 0 means "most
 *  presses painted within 16 ms". */
export interface KeyStats {
  n: number
  slow: number
  p50: number
  p95: number
  max: number
}

/** Summarize a minute: `slowMs` are the reported (slow) presses, `pressed` all key presses Event
 *  Timing counted in the minute (never fewer than the slow ones). */
export function keyStats(slowMs: readonly number[], pressed: number): KeyStats {
  const slow = [...slowMs].sort((a, b) => a - b)
  const n = Math.max(pressed, slow.length)
  const fast = n - slow.length
  const all = [...new Array<number>(fast).fill(0), ...slow]
  return {
    n,
    slow: slow.length,
    p50: quantile(all, 0.5),
    p95: quantile(all, 0.95),
    max: slow.length ? slow[slow.length - 1] : 0
  }
}

/** A document tab's view: Raw, Live or Rendered (a CSV's table is its Rendered view). */
export type PerfDocView = 'raw' | 'live' | 'rendered'

/** A tab as the renderer names it to main: main stats `path` for the size and never writes it. */
export interface PerfTabRef {
  kind: TabKind
  view?: PerfDocView
  /** A doc's path (workspace-relative, or absolute outside the workspace). */
  path?: string
}

/** A tab as a log line holds it: its kind and, for a document, its view, extension and size. */
export interface PerfTabContext {
  kind: TabKind
  view?: PerfDocView
  /** The file extension, lowercase, without the dot (`md`, `csv`); '' when it has none. */
  ext?: string
  /** The file's size on disk in bytes; absent when it could not be read. */
  bytes?: number
}

/** The renderer's minute, as it reports it to main (`perf.report`). */
export interface PerfRendererReport {
  /** All key presses since the last report. */
  keys: KeyStats
  /** The slow presses grouped by the tab that was active: `tab` keys `refs`. */
  slowKeys: { tab: string; n: number; max: number; sumMs: number }[]
  /** Long tasks (main thread busy ≥ 50 ms at a stretch) since the last report. */
  longTasks: { n: number; ms: number; max: number }
  /** The JS heap in MB, when Chromium reports it. */
  heap: { usedMB: number; totalMB: number } | null
  /** Elements in the document. */
  domNodes: number
  /** Open tabs by kind, over every loaded project. */
  tabs: Partial<Record<TabKind, number>>
  /** Every open doc's path (for the total size; never written to the log). */
  docPaths: string[]
  /** Terminal views alive in the window and the buffer lines they hold. */
  terminals: { views: number; lines: number }
  /** The active tab (`refs` key), null when there is none. */
  active: string | null
  /** The tabs `active` and `slowKeys` name. */
  refs: Record<string, PerfTabRef>
  /** What the sampler itself cost in the renderer this minute (ms): observer callbacks and the
   *  report's own collection. */
  costMs: { observers: number; collect: number }
}

/** One process in a line: Electron's type (`Browser`, `Tab`, `GPU`, `Utility`), CPU % averaged
 *  over the minute and the working set in MB. */
export interface PerfProcess {
  type: string
  name?: string
  cpu: number
  memMB: number
}

/** The renderer's part of a line: its report with tabs resolved to contexts and doc sizes added. */
export interface PerfRendererLine {
  keys: KeyStats
  /** `tab` null: no tab was active, or it closed before the minute was written. */
  slowKeys: { tab: PerfTabContext | null; n: number; max: number; meanMs: number }[]
  longTasks: { n: number; ms: number; max: number }
  heap: { usedMB: number; totalMB: number } | null
  domNodes: number
  tabs: Partial<Record<TabKind, number>>
  tabsTotal: number
  docs: { open: number; bytes: number; largestBytes: number }
  terminals: { views: number; lines: number }
  active: PerfTabContext | null
  costMs: { observers: number; collect: number }
}

/** One line of the log: one minute. */
export interface PerfLogLine {
  ev: 'minute'
  /** The run (one Pomade launch) the line belongs to: its `start` line's `run`. */
  run: string
  /** When the line was written (ISO). */
  t: string
  /** Pomade's version. */
  v: string
  /** Seconds since Pomade started. */
  up: number
  procs: PerfProcess[]
  /** Sums over `procs`. */
  cpu: number
  memMB: number
  /** Live terminals in main and the output their ring buffers hold (KB). */
  ptys: { live: number; ringKB: number }
  /** The Mac's PTYs (every app's, not only Pomade's): in use, and the pool's size
   *  (`kern.tty.ptmx_max`); null when `/dev` could not be read. */
  macPtys: { used: number; pool: number } | null
  /** The renderer's minute; null when the window did not answer in time (or there is none). */
  r: PerfRendererLine | null
  /** What writing this line cost in main (ms). */
  costMs: number
}

/** A run's first line: Pomade started (or first had a workspace to write into). */
export interface PerfStartLine {
  ev: 'start'
  run: string
  t: string
  v: string
  up: number
  pid: number
  /** Did the previous run in this folder end with a `quit` line? null when there was none. */
  prevClean: boolean | null
}

/** A run's last line, written on a clean quit after its final minute. */
export interface PerfQuitLine {
  ev: 'quit'
  run: string
  t: string
  v: string
  up: number
}

export type PerfLogEntry = PerfLogLine | PerfStartLine | PerfQuitLine

/** A new run's id: the launch time and the pid, base 36 (unique per launch, sortable by time). */
export function newRunId(now: number, pid: number): string {
  return `${now.toString(36)}-${pid.toString(36)}`
}

/** Did the last run before this one end cleanly? `newestFirst` holds the folder's entries, newest
 *  first (any shape: only `ev` and `run` are read). The newest `start` decides: true when its run
 *  has a `quit`, false when not, null when the folder holds no start. */
export function lastRunEndedCleanly(newestFirst: Iterable<{ ev?: unknown; run?: unknown }>): boolean | null {
  const quits = new Set<unknown>()
  for (const e of newestFirst) {
    if (e.ev === 'quit') quits.add(e.run)
    else if (e.ev === 'start') return quits.has(e.run)
  }
  return null
}

/** What `perf:profile` tells the window about a capture. */
export type PerfProfileStatus =
  | { state: 'recording'; seconds: number }
  | { state: 'saved'; file: string; path: string }
  | { state: 'busy' }
  | { state: 'failed'; message: string }
