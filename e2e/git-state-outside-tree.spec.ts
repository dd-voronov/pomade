// modules: git, core
// Pomade T-203 e2e — git state follows a change in a repo the file tree does not show: with project
// Alpha active, a file written in a Beta repo (an agent working in another project) shows in
// All repositories and in that repo's view, with no window focus change.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { join } from 'node:path'

import { launchAppPage } from './fixtures/app'
import { createGitFixture, write, type GitFixture } from './fixtures/git-repos'
import { showGitPanel } from './fixtures/panels'
import { saveShot, shotsDir } from './fixtures/shots'

let fx: GitFixture
let app: ElectronApplication
let page: Page

const SHOTS = shotsDir(__filename)

async function shot(name: string): Promise<void> {
  if (!SHOTS) return
  await saveShot(SHOTS, page, `${name}.png`)
}

async function selectProject(id: string): Promise<void> {
  await page.getByTestId(`project-${id}`).click()
  await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', id)
  await showGitPanel(page)
  await expect(page.getByTestId('git-panel')).toBeVisible()
}

test.beforeAll(async () => {
  fx = await createGitFixture()
  ;({ app, page } = await launchAppPage(fx))
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fx?.cleanupGit()
})

test('with Alpha active, a file written in a Beta repo shows in All repositories and its repo view', async () => {
  await selectProject('proj-alpha')
  await expect(page.getByTestId('git-repo-view')).toHaveAttribute('data-repo', 'Projects/alpha')
  // Hear every git-state broadcast from here on: Beta's uncommitted count in each.
  await page.evaluate(() => {
    const w = window as unknown as { __t203: number[] }
    w.__t203 = []
    window.pomade.git.onState((snap) => {
      w.__t203.push(snap.repos.find((r) => r.root === 'Projects/beta/one')?.changes.length ?? -1)
    })
  })
  const heard = (): Promise<number[]> => page.evaluate(() => (window as unknown as { __t203: number[] }).__t203)

  await write(join(fx.workspaceRoot, 'Projects/beta/one/agent-note.md'), 'written by an agent\n')
  // The snapshot follows the write while Alpha is still active — no focus change, no project switch.
  await expect.poll(async () => (await heard()).at(-1), { timeout: 3_000 }).toBe(1)
  await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', 'proj-alpha')

  await selectProject('__workspace__')
  await expect(page.getByTestId('git-uncommitted-Projects/beta/one')).toHaveAttribute('data-count', '1')
  await shot('T-203-01-all-repositories')
  await page.getByTestId('git-repo-row-Projects/beta/one').click()
  await expect(page.getByTestId('git-repo-view')).toHaveAttribute('data-repo', 'Projects/beta/one')
  await expect(page.getByTestId('git-change-Projects/beta/one/agent-note.md')).toHaveAttribute('data-git-status', 'U')
  await shot('T-203-02-repo-view')
})
