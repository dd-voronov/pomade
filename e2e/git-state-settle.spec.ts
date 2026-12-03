// modules: git, core
// T-353 e2e — git state settles: the native watcher (FSEvents) can drop the second change to a path
// changed moments before, and a git operation writes `HEAD` twice in quick succession (a rebase
// detaches it and its abort puts it back — a `pomade-git` run that hit a conflict). This app runs
// with POMADE_TEST_WATCH_LOSS_MS (docs/contracts/test-hooks.md): every in-workspace descriptor is
// deaf for its first LOSS_MS and drops an event for a path heard less than LOSS_MS before. A branch
// switched away and straight back — the second `HEAD` write is dropped — still ends on the branch
// the disk is on, because the git-state service re-reads after a git-metadata change.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { showGitPanel } from './fixtures/panels'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

/** The simulated loss window: the switch back lands well inside it. */
const LOSS_MS = 2500

let fixture: Fixture
let app: ElectronApplication
let page: Page

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=Test', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8'
  })

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  const alpha = join(fixture.workspaceRoot, 'Projects/alpha')
  git(alpha, 'init', '-q', '-b', 'main')
  git(alpha, 'add', '-A')
  git(alpha, 'commit', '-q', '-m', 'Alpha: start')
  app = await launchApp(fixture, { POMADE_TEST_WATCH_LOSS_MS: String(LOSS_MS) })
  page = await firstAppWindow(app)
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test("a HEAD change the watcher drops is still read: the panel ends on the disk's branch", async () => {
  const alpha = join(fixture.workspaceRoot, 'Projects/alpha')
  await page.getByTestId(`project-${fixture.projects.alpha}`).click()
  await showGitPanel(page)
  const branch = page.getByTestId('git-repo-view').getByTestId('git-repo-branch')
  await expect(branch).toHaveText('main')
  // Past the descriptor's deaf start: nothing on screen marks its end.
  // eslint-disable-next-line playwright/no-wait-for-timeout -- the simulated loss window is time-based, with no observable end
  await page.waitForTimeout(LOSS_MS + 200)

  git(alpha, 'checkout', '-q', '-b', 'side')
  await expect(branch).toHaveText('side')
  // The second HEAD write, inside the loss window: the watcher drops it.
  git(alpha, 'checkout', '-q', 'main')
  await expect(branch).toHaveText('main', { timeout: 4000 })
})
