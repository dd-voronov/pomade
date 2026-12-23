// Pomade — the workspace lock (T-134). One Pomade per workspace: two of them (the installed app
// and a dev build, say) would each rewrite `.pomade/state/<projectId>.json` from their own memory
// and bind each other's agent transcripts to their own tabs. Opening a workspace writes
// `.pomade/state/instance.lock` naming this process; a Pomade that finds another live one there
// asks the user (native alerts) before it opens anything. A Pomade that quits marks its lock, and
// one that starts meanwhile waits for its end instead of asking (T-424). The decisions are pure,
// in workspace-lock-core.ts.

import { app } from 'electron'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promises as fs, readFileSync, rmSync } from 'node:fs'
import { uptime } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { buildFlavor } from './app-settings-files'
import { createFileAtomic, writeFileAtomic, writeFileAtomicSync } from './atomic-write'
import {
  CONFIRM_ALERT,
  CONFIRM_BUTTONS,
  HELD_BUTTONS,
  heldAlert,
  lockVerdict,
  markedQuitting,
  parseLock,
  probeFromPs,
  quitWaitMs,
  type LockRecord,
  type ProcessProbe,
  type Self
} from './workspace-lock-core'
import { showAlert, showDialog, testPickAnswer } from './windows'

export function lockPath(root: string): string {
  return join(root, '.pomade', 'state', 'instance.lock')
}

/** The workspaces this process holds, by root → the token it wrote. */
const held = new Map<string, string>()

/** What `ps` says of `pid`. A failure to run `ps` is not proof of death: the pid is alive since
 *  an unknown moment. */
function probe(pid: number): ProcessProbe {
  try {
    process.kill(pid, 0)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ESRCH') return { alive: false }
  }
  try {
    const out = execFileSync('/bin/ps', ['-o', 'stat=,etime=', '-p', String(pid)], {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C' },
      stdio: ['ignore', 'pipe', 'ignore']
    })
    return probeFromPs(out, Date.now())
  } catch (err) {
    // `ps -p` exits 1 when no such process exists.
    if ((err as { status?: number }).status === 1) return { alive: false }
    return { alive: true, startedAt: null }
  }
}

let ownStart: number | null = null
/** This process as a lock names it; its start is read the way another Pomade will read it. */
function self(): Self {
  if (ownStart === null) {
    const p = probe(process.pid)
    ownStart = p.alive && p.startedAt !== null ? p.startedAt : Date.now() - process.uptime() * 1000
  }
  return { pid: process.pid, processStartedAt: ownStart, bootedAt: Date.now() - uptime() * 1000 }
}

async function readLock(root: string): Promise<LockRecord | null> {
  try {
    return parseLock(await fs.readFile(lockPath(root), 'utf8'))
  } catch {
    return null
  }
}

function newRecord(): LockRecord {
  const me = self()
  return {
    pid: me.pid,
    build: buildFlavor(process.env, app.isPackaged),
    since: Date.now(),
    processStartedAt: me.processStartedAt,
    token: randomUUID()
  }
}

/** Write this process's lock on `root`. `replace` overwrites whatever is there; otherwise the
 *  write is an exclusive create and returns false when another Pomade got there first. A
 *  workspace Pomade cannot write to opens unlocked — a lock must never keep a workspace shut. */
async function writeLock(root: string, replace: boolean): Promise<boolean> {
  const record = newRecord()
  const path = lockPath(root)
  try {
    await fs.mkdir(dirname(path), { recursive: true })
    if (replace) await writeFileAtomic(path, JSON.stringify(record, null, 2))
    else await createFileAtomic(path, JSON.stringify(record, null, 2))
  } catch (err) {
    if (!replace && (err as NodeJS.ErrnoException).code === 'EEXIST') return false
    console.error('[workspace-lock] cannot write the lock — opening unlocked', path, err)
    return true
  }
  held.set(root, record.token)
  return true
}

/** Take `root` unless another live Pomade holds it: null when this process now holds it (or
 *  opens it unlocked), else the holder's record. A free workspace is created exclusively, so of
 *  two Pomades starting at once only one gets it; a stale lock is replaced silently, and so is a
 *  file that is no lock (torn, hand-edited) once a second look still finds it unreadable. */
async function tryAcquire(root: string): Promise<LockRecord | null> {
  for (let attempt = 0; ; attempt++) {
    const lock = await readLock(root)
    const verdict = lockVerdict(lock, self(), probe)
    if (verdict === 'held') return lock
    if (verdict === 'ours' && lock) {
      held.set(root, lock.token)
      return null
    }
    if (await writeLock(root, verdict === 'stale' || attempt > 0)) return null
  }
}

/** How often a Pomade that waits for another one's end looks whether it is gone. */
const QUIT_POLL_MS = 200

/** Wait until the Pomade that `holder` names has ended — its process, not only its lock, which it
 *  lets go a moment earlier — or its quit has taken longer than a quit may. Not a word to the user. */
async function waitForQuit(holder: LockRecord): Promise<void> {
  const end = Date.now() + quitWaitMs(holder, Date.now())
  while (Date.now() < end && lockVerdict(holder, self(), probe) === 'held') await sleep(QUIT_POLL_MS)
}

/** Take `root` without asking: a lock another live Pomade holds is left alone (the user already
 *  answered for it, or nobody can be asked). */
export async function acquireQuietly(root: string): Promise<void> {
  await tryAcquire(root)
}

type HeldAnswer = 'choose' | 'quit' | 'open'

async function askHeld(holder: LockRecord, root: string): Promise<HeldAnswer> {
  for (;;) {
    const { message, detail } = heldAlert(holder, root, new Date())
    const choice = await showAlert({
      type: 'warning',
      message,
      detail,
      buttons: [...HELD_BUTTONS],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    })
    if (choice === 0) return 'choose'
    if (choice === 1) return 'quit'
    const confirm = await showAlert({
      type: 'warning',
      message: CONFIRM_ALERT.message,
      detail: CONFIRM_ALERT.detail,
      buttons: [...CONFIRM_BUTTONS],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    })
    if (confirm === 0) return 'open'
  }
}

/** The folder dialog behind "Choose another workspace…". */
async function pickAnother(refused: string): Promise<string | null> {
  const req = { defaultPath: dirname(refused), message: 'Choose another workspace folder' }
  if (process.env.NODE_ENV === 'test') return testPickAnswer(req)
  const r = await showDialog({
    title: req.message,
    defaultPath: req.defaultPath,
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Open Workspace'
  })
  return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]
}

/** The user chose Quit in the alert. */
export const QUIT = Symbol('quit')

/** Claim `root` for this Pomade: the root it may open (locked to it), null when the user chose
 *  another workspace and then cancelled, or QUIT. A workspace another live Pomade holds raises
 *  the alert: "Choose another workspace…" (a folder dialog; its choice is claimed the same way),
 *  "Quit", or "Open anyway" (a second alert warns, then the lock is taken over). `starting`: this
 *  Pomade has nothing open yet, so it first waits for a holder that is quitting to end; one that
 *  stays longer than a quit may take raises the alert too. */
export async function claimWorkspace(root: string, starting = false): Promise<string | null | typeof QUIT> {
  let candidate: string | null = root
  while (candidate) {
    let holder = await tryAcquire(candidate)
    if (starting && holder?.quittingAt !== undefined) {
      await waitForQuit(holder)
      holder = await tryAcquire(candidate)
    }
    if (!holder) return candidate
    const answer = await askHeld(holder, candidate)
    if (answer === 'quit') return QUIT
    if (answer === 'open') {
      await writeLock(candidate, true)
      return candidate
    }
    candidate = await pickAnother(candidate)
  }
  return null
}

/** Say in every lock this process holds that it quits. Called once nothing can stop the quit any
 *  more: a Pomade opened from then on waits for this one's end. */
export function markLocksQuitting(): void {
  for (const [root, token] of held) {
    const path = lockPath(root)
    try {
      const marked = markedQuitting(readFileSync(path, 'utf8'), token, Date.now())
      if (marked) writeFileAtomicSync(path, marked)
    } catch (err) {
      console.error('[workspace-lock] cannot mark the lock as quitting', path, err)
    }
  }
}

/** Release every lock this process holds except `keep`'s — a workspace switch. */
export function releaseLocksExcept(keep: string | null): void {
  for (const root of [...held.keys()]) if (root !== keep) release(root)
}

/** Release every lock this process holds — the quit. Synchronous: it runs as the process exits. */
export function releaseAllLocks(): void {
  releaseLocksExcept(null)
}

/** Remove `root`'s lock while it still names this process's token: a Pomade that took the
 *  workspace over ("Open anyway") keeps its lock when the one it displaced quits. */
function release(root: string): void {
  const token = held.get(root)
  held.delete(root)
  const path = lockPath(root)
  try {
    if (parseLock(readFileSync(path, 'utf8'))?.token === token) rmSync(path, { force: true })
  } catch {
    /* gone already, or unreadable — nothing of ours to remove */
  }
}
