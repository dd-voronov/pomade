// Pomade — the exit deadline: a bound on Chromium's own teardown after `app.exit(0)`.
//
// The quit pipeline (index.ts, `will-quit`) writes Pomade's state, reaps the PTYs, stops the
// backends and releases the locks; then `app.exit(0)` hands over to Electron, which tears Chromium
// down — windows, the GPU, network and storage services, its thread pool — and waits for each
// part. That teardown has no bound of its own: a helper process that does not answer (frozen, or
// starved of CPU on a heavily loaded Mac, where its low-priority threads get no time) holds the
// process for 10–30 s and more, while nothing of Pomade's is left to do.
//
// A watchdog process bounds it. `armExitDeadline` starts it when the quit begins (so starting it
// costs the quit nothing); `startExitDeadline`, called right before `app.exit(0)`, tells it to
// start counting. If Pomade is still alive EXIT_DEADLINE_MS later, the watchdog kills it and its
// helper processes (SIGKILL); when Pomade exits first, the watchdog finds itself re-parented and ends without acting. It
// is Pomade's own binary in Node mode, like the app backends — no system tool needed — with stdout
// and stderr discarded, so it holds none of Pomade's output open.
//
// It is also the one that starts Pomade again when it was asked to open during its quit
// (quit-reopen.ts): only a process that outlives Pomade sees its end, the kill above included.

import { spawn, type ChildProcess } from 'node:child_process'

import type { LaunchSpec } from './app-commands-core'

/** How long Chromium's teardown may take after `app.exit(0)` before the process is killed. A
 *  normal teardown takes well under a second. */
export const EXIT_DEADLINE_MS = 3_000

/** The watchdog's program (Node mode): argv = [pid, deadline ms]. Counting starts at the first
 *  line on stdin: `null`, or the command (JSON, a `LaunchSpec`) to run once Pomade has ended.
 *  From then on stdin's end means nothing — Electron's teardown closes Pomade's end of the pipe long
 *  before the process is gone — so the watchdog checks its parent instead: once Pomade has exited it
 *  is re-parented, runs that command and ends. At the deadline it kills Pomade's other children
 *  first — Chromium's helpers, which would otherwise outlive it, as starved as the teardown was —
 *  then Pomade, still its parent (so never a process that took over Pomade's pid). Before counting,
 *  stdin's end means Pomade went without a quit (a crash) and the watchdog ends. */
const WATCHDOG = `
const { execFileSync, spawn } = require('node:child_process')
const [pid, ms] = process.argv.slice(1).map(Number)
const kill = (p) => { try { process.kill(p, 'SIGKILL') } catch {} }
const helpers = () => {
  try {
    return execFileSync('/bin/ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' })
      .split('\\n')
      .map((line) => line.trim().split(/\\s+/).map(Number))
      .filter(([child, parent]) => parent === pid && child !== process.pid)
      .map(([child]) => child)
  } catch {
    return []
  }
}
const ended = (next) => {
  if (!next) process.exit(0)
  const child = spawn(next.argv[0], next.argv.slice(1), { env: next.env, detached: true, stdio: 'ignore' })
  child.on('error', () => process.exit(1))
  child.on('spawn', () => process.exit(0))
}
let counting = false
let line = ''
process.stdin.on('data', (chunk) => {
  line += chunk
  if (counting || !line.includes('\\n')) return
  counting = true
  const next = JSON.parse(line)
  const deadline = Date.now() + ms
  let killed = false
  const timer = setInterval(() => {
    if (process.ppid !== pid) {
      clearInterval(timer)
      ended(next)
      return
    }
    if (killed || Date.now() < deadline) return
    killed = true
    helpers().forEach(kill)
    kill(pid)
  }, 100)
})
process.stdin.on('end', () => { if (!counting) process.exit(0) })
process.stdin.on('error', () => { if (!counting) process.exit(0) })
`

let watchdog: ChildProcess | null = null

/** Start the watchdog, idle. Without it (the spawn failed) the quit runs unbounded, as Electron's. */
export function armExitDeadline(): void {
  if (watchdog) return
  try {
    const child = spawn(process.execPath, ['-e', WATCHDOG, String(process.pid), String(EXIT_DEADLINE_MS)], {
      env: { ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['pipe', 'ignore', 'ignore'],
      detached: true
    })
    child.on('error', () => {
      if (watchdog === child) watchdog = null
    })
    child.stdin?.on('error', () => undefined)
    child.unref()
    watchdog = child
  } catch {
    watchdog = null
  }
}

/** Start the countdown: from here Pomade has EXIT_DEADLINE_MS to be gone. `next` is run once it is. */
export function startExitDeadline(next: LaunchSpec | null): void {
  watchdog?.stdin?.write(`${JSON.stringify(next)}\n`)
}
