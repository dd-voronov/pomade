// modules: git
// Pomade T-328 e2e — a click on an operation's button is never lost while its preview refreshes.
// An operation surface re-reads its preview whenever the repo's state moves and after a failed run.
// The refresh of the same request keeps the shown preview runnable: the run's token check is what
// refuses a preview the repository has moved past. Here the refresh is HELD (every git the app runs
// waits while a hold file exists — a wrapper first on the app's PATH), so the click deterministically
// lands while it is in flight.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { launchAppPage } from './fixtures/app'
import { createGitOpsFixture, gitIn, write, type GitOpsFixture } from './fixtures/git-ops-repos'
import { showGitPanel } from './fixtures/panels'

let fx: GitOpsFixture
let app: ElectronApplication
let page: Page

const view = (): ReturnType<Page['locator']> => page.getByTestId('git-repo-view')
const dialog = (): ReturnType<Page['locator']> => page.getByTestId('git-op-dialog')
const toast = (text: string | RegExp): ReturnType<Page['locator']> => page.getByTestId('toast').filter({ hasText: text })
const hold = (): string => join(fx.scratch, 'git-hold')
const held = (): string => join(fx.scratch, 'git-held')
const exists = (p: string): Promise<boolean> =>
  fs.access(p).then(
    () => true,
    () => false
  )

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  fx = await createGitOpsFixture()
  const realGit = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim()
  const bin = join(fx.scratch, 'bin')
  // The app's git: waits (bounded: 30 s) while the hold file exists, saying so once it waits.
  await write(
    join(bin, 'git'),
    `#!/bin/sh\ni=0\nwhile [ -e '${hold()}' ] && [ $i -lt 300 ]; do touch '${held()}'; sleep 0.1; i=$((i+1)); done\nexec '${realGit}' "$@"\n`
  )
  await fs.chmod(join(bin, 'git'), 0o755)
  // alpha's remote refuses one push (when the fail-once file exists) and puts the hold in place:
  // the dialog's refresh after that failure is held.
  await write(
    join(fx.scratch, 'receive-pack'),
    `#!/bin/sh\nif [ -e '${join(fx.scratch, 'push-fails-once')}' ]; then rm -f '${join(fx.scratch, 'push-fails-once')}'; touch '${hold()}'; echo "refused for the test" >&2; exit 1; fi\nexec '${realGit}' receive-pack "$@"\n`
  )
  await fs.chmod(join(fx.scratch, 'receive-pack'), 0o755)
  gitIn(fx.scratch, fx.alpha, 'config', 'remote.origin.receivepack', join(fx.scratch, 'receive-pack'))
  ;({ app, page } = await launchAppPage(fx, { ...fx.env, PATH: `${bin}:${process.env.PATH ?? ''}` }))
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterEach(async () => {
  await fs.rm(hold(), { force: true })
})

test.afterAll(async () => {
  await fs.rm(hold(), { force: true })
  await app?.close()
  await fx?.cleanupGit()
})

test('a click on Run while the dialog refreshes its preview after a failure runs the operation', async () => {
  await page.getByTestId(`project-${fx.projects.alpha}`).click()
  await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', fx.projects.alpha)
  await showGitPanel(page)
  await expect(view()).toHaveAttribute('data-repo', 'Projects/alpha')
  await write(join(fx.alpha, 'local.md'), 'committed, not pushed\n')
  gitIn(fx.scratch, fx.alpha, 'add', 'local.md')
  gitIn(fx.scratch, fx.alpha, 'commit', '-q', '-m', 'Alpha: local')
  // Nothing to commit, one commit to push.
  await expect(view().getByTestId('git-commit-open')).toHaveText('Push…')

  await view().getByTestId('git-repo-menu').click()
  await page.getByTestId('git-menu-sync').click()
  await expect(dialog().getByTestId('git-op-preview')).toContainText('put your 1 unpushed commit on top of them (rebase), then push')
  await write(join(fx.scratch, 'push-fails-once'), '')
  await dialog().getByTestId('git-op-run').click()
  await expect(dialog().getByTestId('git-op-failure')).toBeVisible()
  // The dialog re-reads its preview after the failure; that refresh is held now.
  await expect.poll(() => exists(held())).toBe(true)

  // The user clicks again at once. The button must take it — not be disabled while the same
  // request's preview refreshes.
  // eslint-disable-next-line playwright/no-force-option -- a user's click at this moment, not a wait for enabled
  await dialog().getByTestId('git-op-run').click({ force: true })
  await expect(dialog().getByTestId('git-op-run')).toHaveText('Working…')

  await fs.rm(hold(), { force: true })
  await expect(dialog()).toHaveCount(0)
  await expect(toast(/^Nothing new there — pushed yours to .+\.$/)).toBeVisible()
  expect(gitIn(fx.scratch, fx.remote, 'rev-parse', 'refs/heads/main').trim()).toBe(gitIn(fx.scratch, fx.alpha, 'rev-parse', 'HEAD').trim())
})
