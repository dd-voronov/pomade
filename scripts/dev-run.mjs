#!/usr/bin/env node
// Runs the dev build's launcher — `node scripts/dev-run.mjs electron-vite dev` behind `npm run dev`
// and `npm run test-build` — so that a stop signal stops Pomade cleanly and the command ends only
// once Pomade has.
//
// electron-vite spawns Electron and exits when it exits, but a signal reaches it before Electron
// is done: Ctrl+C hits the terminal's whole process group, so electron-vite dies at once while
// Electron is still quitting; a SIGTERM to npm is forwarded to electron-vite alone, which closes
// its dev server and exits, leaving Electron running without it. Here the launcher runs in its own
// process group, so the terminal's Ctrl+C reaches only this script, and a stop signal (SIGINT,
// SIGTERM, SIGHUP) goes to the launcher's Electron child alone. Pomade quits through its normal
// pipeline (it takes a signal as a confirmed quit), electron-vite follows it out, and this script
// exits with electron-vite's code. Before Electron has started (the first build) the signal goes to
// the launcher's group instead.
//
// The launcher's stdin is a pipe this script holds open: Vite stops its dev server when stdin ends,
// and a process outside the terminal's foreground group must not read the terminal.

import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { constants } from 'node:os'

const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP']

const command = process.argv.slice(2)
if (command.length === 0) {
  console.error('usage: node scripts/dev-run.mjs <command> [args…]')
  process.exit(2)
}

/** The Electron binary electron-vite starts (the `electron` package exports its path). */
const electronPath = createRequire(import.meta.url)('electron')

const child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'inherit', 'inherit'], detached: true })

/** The pids of `parent`'s Electron children. */
function electronChildren(parent) {
  const ps = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
  return ps
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line))
    .filter((m) => m !== null && Number(m[2]) === parent && m[3].startsWith(electronPath))
    .map((m) => Number(m[1]))
}

function stop(signal) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const electrons = electronChildren(child.pid)
  for (const pid of electrons.length > 0 ? electrons : [-child.pid]) {
    try {
      process.kill(pid, signal)
    } catch {
      // Gone already: its exit ends this script.
    }
  }
}

for (const signal of STOP_SIGNALS) process.on(signal, () => stop(signal))

child.on('error', (err) => {
  console.error(`dev-run: ${command[0]}: ${err.message}`)
  process.exit(1)
})
child.on('exit', (code, signal) => {
  process.exit(code ?? 128 + (constants.signals[signal] ?? 0))
})
