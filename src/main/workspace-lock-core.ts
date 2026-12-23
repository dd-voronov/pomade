// Pomade — the workspace lock's decisions, pure (T-134): pinned by workspace-lock-core.unit.test.ts.
// workspace-lock.ts reads the lock file, probes the holder's process and asks the user.

import { STOP_ALL_MAX_MS } from './app-stop-order'
import { EXIT_DEADLINE_MS } from './exit-deadline'

/** `.pomade/state/instance.lock` — who has the workspace open. */
export interface LockRecord {
  pid: number
  /** The holder's build: `stable` is the installed app, `dev` a dev build. */
  build: 'stable' | 'dev'
  /** When the holder opened the workspace (ms since the epoch). */
  since: number
  /** When the holder's process started (ms since the epoch) — tells a reused pid apart. */
  processStartedAt: number
  /** Unique per open: a holder releases the lock only while it still names this token. */
  token: string
  /** When the holder's quit became certain (ms since the epoch); absent while it runs on. */
  quittingAt?: number
}

/** What `ps` says of a pid: gone, or alive since a moment. */
export type ProcessProbe = { alive: false } | { alive: true; startedAt: number | null }

/** Clock slack between two readings of one process's start time (`ps` rounds to the second; the
 *  holder's own reading comes from its uptime). */
export const START_SLACK_MS = 5000

/** A lock record read off disk, or null when the text is not one (a torn or hand-edited file is
 *  treated as no lock: it names nobody who could be hurt). */
export function parseLock(text: string): LockRecord | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
  if (!num(r.pid) || !Number.isInteger(r.pid) || r.pid <= 0) return null
  if (r.build !== 'stable' && r.build !== 'dev') return null
  if (!num(r.since) || !num(r.processStartedAt) || typeof r.token !== 'string') return null
  return {
    pid: r.pid,
    build: r.build,
    since: r.since,
    processStartedAt: r.processStartedAt,
    token: r.token,
    ...(num(r.quittingAt) ? { quittingAt: r.quittingAt } : {})
  }
}

/** The lock file's text saying its holder quits, or null when it no longer names `token` (another
 *  Pomade took the workspace over). Every other field stays as it is on disk. */
export function markedQuitting(text: string, token: string, now: number): string | null {
  if (parseLock(text)?.token !== token) return null
  return JSON.stringify({ ...(JSON.parse(text) as object), quittingAt: now }, null, 2)
}

/** The longest a marked holder may still be there: its backends' stop, then the exit deadline, and a
 *  reserve for the quit's other steps (the last writes, the terminals' ends) on a busy Mac. */
export const QUIT_WAIT_MAX_MS = STOP_ALL_MAX_MS + EXIT_DEADLINE_MS + 5000

/** How long a Pomade that finds `lock` at `now` waits for its holder to end; 0 — it does not. A mark
 *  from the future (the clock was set back) counts as made now. */
export function quitWaitMs(lock: LockRecord, now: number): number {
  if (lock.quittingAt === undefined) return 0
  return Math.max(0, Math.min(lock.quittingAt, now) + QUIT_WAIT_MAX_MS - now)
}

/** `free` — nobody holds it; `ours` — this process does; `stale` — the holder is gone (dead pid,
 *  a pid now used by another process, or a lock from before the last boot); `held` — another live
 *  Pomade has it open. */
export type LockVerdict = 'free' | 'ours' | 'stale' | 'held'

export interface Self {
  pid: number
  processStartedAt: number
  bootedAt: number
}

export function lockVerdict(lock: LockRecord | null, self: Self, probe: (pid: number) => ProcessProbe): LockVerdict {
  if (!lock) return 'free'
  if (lock.processStartedAt < self.bootedAt - START_SLACK_MS) return 'stale'
  if (lock.pid === self.pid) {
    return Math.abs(lock.processStartedAt - self.processStartedAt) <= START_SLACK_MS ? 'ours' : 'stale'
  }
  const p = probe(lock.pid)
  if (!p.alive) return 'stale'
  // Alive, but unknown since when: the holder is taken at its word. The alert's "Open anyway"
  // still clears it.
  if (p.startedAt === null) return 'held'
  return Math.abs(p.startedAt - lock.processStartedAt) <= START_SLACK_MS ? 'held' : 'stale'
}

/** `ps -o etime=`: `[[dd-]hh:]mm:ss` → seconds; null when it is not that. */
export function parseEtime(text: string): number | null {
  const m = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*$/.exec(text)
  if (!m) return null
  const [, d, h, min, s] = m
  return Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(min) * 60 + Number(s)
}

/** `ps -o stat=,etime=` of one pid → the probe. Empty output (no such process) or a zombie
 *  (`Z`: exited, not yet reaped) is gone; an unreadable elapsed time is alive since unknown. */
export function probeFromPs(output: string, now: number): ProcessProbe {
  const line = output.trim()
  if (!line) return { alive: false }
  const [stat, etime] = line.split(/\s+/)
  if (stat.startsWith('Z')) return { alive: false }
  const secs = etime === undefined ? null : parseEtime(etime)
  return { alive: true, startedAt: secs === null ? null : now - secs * 1000 }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `14:02` today, `30 Nov, 14:02` on another day — local time. */
export function sinceLabel(since: Date, now: Date): string {
  const hhmm = `${String(since.getHours()).padStart(2, '0')}:${String(since.getMinutes()).padStart(2, '0')}`
  const sameDay =
    since.getFullYear() === now.getFullYear() && since.getMonth() === now.getMonth() && since.getDate() === now.getDate()
  return sameDay ? hhmm : `${since.getDate()} ${MONTHS[since.getMonth()]}, ${hhmm}`
}

export function buildLabel(build: LockRecord['build']): string {
  return build === 'dev' ? 'dev build' : 'installed build'
}

export const HELD_BUTTONS = ['Choose another workspace…', 'Quit', 'Open anyway'] as const
export const CONFIRM_BUTTONS = ['Open anyway', 'Cancel'] as const

/** The first alert: who holds the workspace and since when. */
export function heldAlert(lock: LockRecord, root: string, now: Date): { message: string; detail: string } {
  return {
    message: `This workspace is open in another Pomade (${buildLabel(lock.build)}, since ${sinceLabel(new Date(lock.since), now)}).`,
    detail: root
  }
}

/** The second alert, after "Open anyway". */
export const CONFIRM_ALERT = {
  message: 'Open this workspace anyway?',
  detail:
    'The other Pomade keeps it open too. Tabs and agent sessions of the two may overwrite each other. This Pomade takes the workspace over.'
} as const
