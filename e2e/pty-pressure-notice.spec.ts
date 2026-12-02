// modules: core
// T-342 e2e — the Mac's terminals (PTYs) running low. Each perf-log minute (tuned to 1 s here)
// samples the PTYs in use and the pool size into its line; more than 350 in use posts one Pomade
// notice to the Workspace project — whichever project is in front — naming the top two holders. A
// count that stays high adds none; the warning re-arms only after the count fell below 300. The
// sample is faked through `__pomadeMacPtySample` (docs/contracts/test-hooks.md): no real PTY is
// used up. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { saveShot, shotsDir } from './fixtures/shots'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { expectQuiet } from './fixtures/timing'

const SHOTS = shotsDir(__filename)
const INTERVAL_MS = 1000
const ENV = { POMADE_TEST_BUILD_FLAVOR: 'stable', POMADE_TEST_PERF_INTERVAL_MS: String(INTERVAL_MS) }
const TITLE = 'The Mac is running low on terminals'
const HOLDERS = [
  { name: 'node', pid: 4242, count: 300 },
  { name: 'Pomade', pid: 101, count: 40 },
  { name: 'zsh', pid: 77, count: 2 }
]

interface Minute {
  ev: string
  t: string
  macPtys?: { used: number; pool: number } | null
}

test.describe('T-342 a Workspace notice warns when the Mac’s terminals run low', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let perfDir: string

  const minutes = async (): Promise<Minute[]> => {
    const names = (await fs.readdir(perfDir).catch(() => [] as string[])).filter((n) => n.endsWith('.jsonl')).sort()
    const out: Minute[] = []
    for (const n of names) {
      for (const row of (await fs.readFile(join(perfDir, n), 'utf8')).split('\n')) {
        if (!row.trim()) continue
        const e = JSON.parse(row) as Minute
        if (e.ev === 'minute') out.push(e)
      }
    }
    return out
  }

  /** Fake the next samples at `used` of 511 and wait until two minute lines carry it (the second
   *  one proves the first was judged). */
  const sample = async (used: number): Promise<void> => {
    const before = (await minutes()).length
    await app.evaluate((_e, s) => {
      globalThis.__pomadeMacPtySample = s
    }, { used, pool: 511, holders: HOLDERS })
    await expect
      .poll(async () => (await minutes()).slice(before).filter((m) => m.macPtys?.used === used).length, { timeout: 15_000 })
      .toBeGreaterThanOrEqual(2)
  }

  /** The warning's rows in the Notices panel. */
  const warnings = (): ReturnType<Page['getByTestId']> => page.getByTestId('notice-row').filter({ hasText: TITLE })

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    perfDir = join(fixture.workspaceRoot, 'Apps/Pomade/perf')
    app = await launchApp(fixture, ENV)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await app.evaluate((_e, s) => {
      globalThis.__pomadeMacPtySample = s
    }, { used: 120, pool: 511, holders: HOLDERS })
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  test('each minute line carries the Mac’s PTYs in use and the pool size', async () => {
    await expect.poll(async () => (await minutes()).at(-1)?.macPtys).toEqual({ used: 120, pool: 511 })
  })

  test('past 350 in use, one notice in the Workspace project — not the one in front — naming the top two holders', async () => {
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await sample(351)
    const toast = page.getByTestId('notice-toast').filter({ hasText: TITLE })
    await expect(toast).toHaveCount(1)
    await expect(toast.getByTestId('notice-toast-source')).toHaveText('Pomade')
    await expect(toast.getByTestId('notice-toast-body')).toHaveText(
      '351 of 511 terminals (PTYs) are in use. node (pid 4242) holds 300, Pomade (pid 101) holds 40. ' +
        'A process may be leaking them; ask an agent to check “lsof /dev/ptmx”.'
    )
    await saveShot(SHOTS, page, 'T-342-toast.png')
    await page.getByTestId('strip-notices').click()
    await expect(warnings()).toHaveCount(1)
    await expect(warnings().getByTestId('notice-row-project')).toHaveText('Workspace')
    await saveShot(SHOTS, page, 'T-342-notices-panel.png')
  })

  test('a count that stays high adds none; below 300 and past 350 again, a second one', async () => {
    await sample(360)
    await sample(320)
    await sample(355)
    await expectQuiet(() => expect(warnings()).toHaveCount(1, { timeout: 50 }), 3 * INTERVAL_MS)
    await sample(290)
    await sample(355)
    await expect(warnings()).toHaveCount(2)
  })
})
