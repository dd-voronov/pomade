// Pomade — the Mac's PTY pool, watched (T-342). The perf log's minute (perf-log.ts) samples the
// PTYs in use — one `readdir('/dev')`, the pool size read once from `kern.tty.ptmx_max` — writes the
// sample into its line and hands it here. More than PTY_WARN_ABOVE in use posts one Pomade notice
// to the Workspace project (it comes with no command origin, so the window files it there), naming
// the top holders when `lsof` answers within HOLDERS_TIMEOUT_MS; the warning re-arms below
// PTY_REARM_BELOW. Every step is caught: nothing here can throw into the app.
//
// Under NODE_ENV=test, `globalThis.__pomadeMacPtySample` ({ used, pool, holders? }) stands in for
// the reads (docs/contracts/test-hooks.md).

import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'

import { BrowserWindow } from 'electron'

import { EV } from '@shared/ipc-api'
import type { DrainedNotice } from '@shared/types'

import {
  countPtyNodes,
  nextPtyAlarm,
  parsePoolSize,
  parsePtmxHolders,
  PTY_POOL_DEFAULT,
  ptyNoticeText,
  type MacPtySample,
  type PtyHolder
} from './pty-pressure-core'
import { safeBroadcast } from './windows'

/** The most the pool-size and holder reads may take. */
const SYSCTL_TIMEOUT_MS = 2_000
const HOLDERS_TIMEOUT_MS = 3_000

/** The test hook: a faked sample, and the holders to name with it. */
interface FakeSample extends MacPtySample {
  holders?: PtyHolder[]
}

function fakeSample(): FakeSample | null {
  if (process.env.NODE_ENV !== 'test') return null
  return (globalThis as { __pomadeMacPtySample?: FakeSample }).__pomadeMacPtySample ?? null
}

const warned = new Set<string>()
function warnOnce(kind: string, err: unknown): void {
  if (warned.has(kind)) return
  warned.add(kind)
  console.error(`[pty-pressure] ${kind} failed (logged once; the next minute tries again)`, err)
}

function run(file: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      // lsof exits 1 when one of its reads fails yet still prints what it found.
      if (err && !stdout) reject(err)
      else resolve(stdout)
    })
  })
}

let pool: Promise<number> | null = null
function poolSize(): Promise<number> {
  pool ??= run('/usr/sbin/sysctl', ['-n', 'kern.tty.ptmx_max'], SYSCTL_TIMEOUT_MS).then(parsePoolSize, (err: unknown) => {
    warnOnce('pool size', err)
    return PTY_POOL_DEFAULT
  })
  return pool
}

/** The Mac's PTYs in use and the pool size; null when `/dev` cannot be read. */
export async function sampleMacPtys(): Promise<MacPtySample | null> {
  const fake = fakeSample()
  if (fake) return { used: fake.used, pool: fake.pool }
  try {
    const [names, size] = await Promise.all([fs.readdir('/dev'), poolSize()])
    return { used: countPtyNodes(names), pool: size }
  } catch (err) {
    warnOnce('sample', err)
    return null
  }
}

/** The processes holding the most PTYs; empty when `lsof` fails or does not answer in time. */
async function holders(): Promise<PtyHolder[]> {
  const fake = fakeSample()
  if (fake) return fake.holders ?? []
  try {
    return parsePtmxHolders(await run('/usr/sbin/lsof', ['-n', '-w', '-F', 'pcf', '/dev/ptmx'], HOLDERS_TIMEOUT_MS))
  } catch (err) {
    warnOnce('holders', err)
    return []
  }
}

async function postWarning(sample: MacPtySample): Promise<void> {
  const { title, body } = ptyNoticeText(sample, await holders())
  const notice: DrainedNotice = { source: 'pomade', title, body, postedAt: new Date().toISOString() }
  safeBroadcast(EV.noticesQueued, [notice])
}

let armed = true

/** Judge a sample: past the threshold, post the warning once. With no window to show it, the
 *  crossing is not spent — the next minute tries again. */
export function notePtySample(sample: MacPtySample | null): void {
  if (!sample) return
  try {
    const next = nextPtyAlarm(armed, sample.used)
    if (next.warn && !BrowserWindow.getAllWindows().some((w) => !w.isDestroyed())) return
    armed = next.armed
    if (next.warn) void postWarning(sample).catch((err: unknown) => warnOnce('notice', err))
  } catch (err) {
    warnOnce('check', err)
  }
}
