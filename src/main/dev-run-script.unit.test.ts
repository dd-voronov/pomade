// scripts/dev-run.mjs against a stand-in launcher shaped like electron-vite dev: it starts the real
// Electron binary (as plain Node, so no app and no Dock icon), exits with it, exits at once on
// SIGTERM and when its stdin ends, and dies of SIGINT. A stop signal to the script reaches Electron
// alone, and the script ends only after Electron has finished quitting.

import { spawn, type ChildProcess } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const SCRIPT = resolve(__dirname, '../../scripts/dev-run.mjs')
const ELECTRON = resolve(__dirname, '../../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')

/** The stand-in Electron main: writes `ready`, and on a stop signal takes a while to quit, then
 *  writes what stopped it. `SELF_EXIT=<code>` quits by itself instead (Cmd+Q). */
const FAKE_MAIN = `const fs = require('node:fs')
const out = process.env.OUT
if (process.env.SELF_EXIT) setTimeout(() => process.exit(Number(process.env.SELF_EXIT)), 300)
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => setTimeout(() => { fs.writeFileSync(out + '/quit', sig); process.exit(0) }, 400))
}
fs.writeFileSync(out + '/ready', String(process.pid))
setInterval(() => {}, 1000)
`

/** The stand-in launcher: electron-vite's process handling. `NO_ELECTRON=1`: still building. */
const FAKE_LAUNCHER = `import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
process.once('SIGTERM', () => process.exit())
process.stdin.on('end', () => process.exit())
process.stdin.resume()
if (process.env.NO_ELECTRON) writeFileSync(process.env.OUT + '/ready', 'launcher')
else spawn(process.env.ELECTRON, [process.env.FAKE_MAIN], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).on('close', process.exit)
`

let tmp: string
const started: ChildProcess[] = []
/** The stand-in Electrons' pids: a failing run can leave one behind its dead launcher. */
const electrons: number[] = []

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'pomade-dev-run-test-'))
  await fs.writeFile(join(tmp, 'main.cjs'), FAKE_MAIN)
  await fs.writeFile(join(tmp, 'launcher.mjs'), FAKE_LAUNCHER)
})

afterAll(async () => {
  for (const p of started) if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL')
  for (const pid of electrons) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Gone, as it should be.
    }
  }
  await fs.rm(tmp, { recursive: true, force: true })
})

async function exists(path: string): Promise<boolean> {
  return fs.access(path).then(
    () => true,
    () => false
  )
}

/** Start the script over the stand-in launcher; resolves once the launcher (or Electron) is up. */
async function run(name: string, env: Record<string, string> = {}): Promise<{ proc: ChildProcess; out: string; exit: Promise<number | null> }> {
  const out = join(tmp, name)
  await fs.mkdir(out)
  const proc = spawn(process.execPath, [SCRIPT, process.execPath, join(tmp, 'launcher.mjs')], {
    env: { ...process.env, OUT: out, ELECTRON, FAKE_MAIN: join(tmp, 'main.cjs'), ...env },
    stdio: 'ignore'
  })
  started.push(proc)
  const exit = new Promise<number | null>((done) => proc.on('exit', (code) => done(code)))
  await expect.poll(() => exists(join(out, 'ready')), { timeout: 10_000 }).toBe(true)
  const pid = Number(await fs.readFile(join(out, 'ready'), 'utf8'))
  if (pid) electrons.push(pid)
  return { proc, out, exit }
}

describe('dev-run', () => {
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    it(`${signal}: Electron gets it and quits, then the script ends with the launcher's code`, async () => {
      const { proc, out, exit } = await run(signal)
      const electron = electrons[electrons.length - 1]
      proc.kill(signal)
      expect(await exit).toBe(0)
      // Electron finished its quit before the script ended, and is gone.
      expect(await fs.readFile(join(out, 'quit'), 'utf8')).toBe(signal)
      expect(() => process.kill(electron, 0)).toThrow()
    }, 20_000)
  }

  it('Electron quitting by itself ends the script with its code', async () => {
    const { exit } = await run('self', { SELF_EXIT: '3' })
    expect(await exit).toBe(3)
  }, 20_000)

  it('before Electron has started, the signal goes to the launcher', async () => {
    const { proc, exit } = await run('early', { NO_ELECTRON: '1' })
    proc.kill('SIGINT')
    expect(await exit).toBe(130)
  }, 20_000)
})
