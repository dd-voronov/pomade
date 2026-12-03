// modules: core
// T-253 e2e — the exit deadline (docs/contracts/ipc-app.md, quit step 6). After the quit
// pipeline, `app.exit(0)` hands over to Chromium's own teardown, which waits for its helper
// processes; a helper that does not answer (on a heavily loaded Mac: starved of CPU) held the quit
// for 30 s and more. The spec freezes the GPU helper (SIGSTOP) — a deterministic stand-in for the
// starved one — and quits: Pomade is gone within the deadline, killed by its watchdog together with
// its helpers.

import { execFileSync } from 'node:child_process'

import { expect, test, type ElectronApplication } from '@playwright/test'

import { launchAppPage } from './fixtures/app'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** The pids of `parent`'s Chromium helpers of one `--type` (gpu-process, renderer, utility…). */
function helpers(parent: number, type: string): number[] {
  return execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols[1] === String(parent) && cols.includes(`--type=${type}`))
    .map((cols) => Number(cols[0]))
}

test.describe('T-253 the exit deadline', () => {
  let fixture: Fixture
  let app: ElectronApplication | null = null
  let main = 0
  const frozen: number[] = []

  test.afterAll(async () => {
    for (const pid of frozen) if (alive(pid)) process.kill(pid, 'SIGKILL')
    if (main && alive(main)) process.kill(main, 'SIGKILL')
    await app?.close().catch(() => undefined)
    await fixture?.cleanup()
  })

  test('a quit ends within the deadline while a helper process does not answer', async () => {
    fixture = await createFixtureWorkspace()
    const launched = await launchAppPage(fixture)
    app = launched.app
    await expect(launched.page.getByTestId('app-shell')).toBeVisible()
    const proc = app.process()
    main = proc.pid!
    const gpu = helpers(main, 'gpu-process')
    expect(gpu).toHaveLength(1)
    frozen.push(...gpu)
    process.kill(gpu[0], 'SIGSTOP')

    const started = Date.now()
    await app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => undefined)
    // The pipeline (well under a second here) plus the 3 s deadline; Chromium alone waits 30 s+.
    await expect.poll(() => alive(main), { timeout: 10_000 }).toBe(false)
    expect(Date.now() - started).toBeLessThan(10_000)
    await expect.poll(() => proc.signalCode, { timeout: 5_000 }).toBe('SIGKILL')
    // The helper goes with it: one left behind would hold Pomade's output (and a test's close) open.
    await expect.poll(() => alive(gpu[0]), { timeout: 2_000 }).toBe(false)
  })
})
