// modules: git, projects, core
// Pomade T-356 e2e — a failed git operation marks the projects that hold the repo, not the whole
// workspace. Fixture repos with LOCAL remotes (e2e/fixtures/git-ops-repos.ts) plus two projects made
// from the same folder, Apps/gamma, whose push GitHub refuses (a fake ssh): the failure marks the Git
// icon in both gamma projects and in the Workspace project, not in Alpha (another repo); every
// holding project's row counts it, summed with its unread tabs; a project added later over the folder
// is marked too; opening the repo clears the icon and every row. Set POMADE_TEST_SHOTS=<dir> for
// screenshots.

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { join } from 'node:path'

import { launchAppPage } from './fixtures/app'
import { createGitOpsFixture, write, type GitOpsFixture } from './fixtures/git-ops-repos'
import { showGitPanel } from './fixtures/panels'
import { saveShot, shotsDir } from './fixtures/shots'

const WS = '__workspace__'
const GAMMA_A = 'proj-gamma-a'
const GAMMA_B = 'proj-gamma-b'
const GAMMA_LATE = 'proj-gamma-late'
const SHOTS = shotsDir(__filename)

let fx: GitOpsFixture
let app: ElectronApplication
let page: Page

const icon = (): ReturnType<Page['locator']> => page.getByTestId('strip-badge-git')
const row = (id: string): ReturnType<Page['locator']> => page.getByTestId(`project-attention-${id}`)
const view = (): ReturnType<Page['locator']> => page.getByTestId('git-repo-view')

async function shot(name: string): Promise<void> {
  if (!SHOTS) return
  for (const t of await page.getByTestId('toast').all()) await t.click({ timeout: 500 }).catch(() => {})
  await saveShot(SHOTS, page, `${name}.png`)
}

/** Switch project with the Files panel showing, so the Git panel does not open (and clear) the repo. */
async function selectProject(id: string): Promise<void> {
  await page.getByTestId(`project-${id}`).click()
  await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', id)
  if (await page.getByTestId('side-panel-git').isVisible()) await page.getByTestId('strip-files').click()
  await expect(page.getByTestId('side-panel-git')).toBeHidden()
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  fx = await createGitOpsFixture()
  const project = (id: string, name: string, rootPath: string, order: number): Record<string, unknown> => ({
    id,
    name,
    rootPath,
    visibleAgents: ['*'],
    order
  })
  await write(
    join(fx.workspaceRoot, '.pomade/workspace.json'),
    JSON.stringify({
      groups: [],
      projects: [
        project(fx.projects.alpha, 'Alpha', 'Projects/alpha', 0),
        project(fx.projects.beta, 'Beta', 'Projects/beta', 1),
        project(GAMMA_A, 'Gamma', 'Apps/gamma', 2),
        project(GAMMA_B, 'Gamma copy', 'Apps/gamma', 3)
      ]
    })
  )
  ;({ app, page } = await launchAppPage(fx, fx.env))
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fx?.cleanupGit()
})

test('a failed push marks the Git icon only in the projects holding the repo, and each of their rows', async () => {
  await page.getByTestId(`project-${WS}`).click()
  await showGitPanel(page)
  await page.getByTestId('git-repo-row-Apps/gamma').click()
  await write(join(fx.gamma, 'README.md'), '# Gamma\n\nGamma app, edited.\n')
  await expect(view().getByTestId('git-changes-count')).toHaveText('1')
  await view().getByTestId('git-commit-open').click()
  await view().getByTestId('git-commit-message').fill('Gamma: readme')
  await view().getByTestId('git-commit-run').click()
  await expect(view().getByTestId('git-commit-failure')).toBeVisible()
  await page.getByTestId('git-back').click()

  // The Workspace project holds every repo.
  await expect(icon()).toHaveText('1')
  await expect(row(WS)).toHaveText('1')
  // Both projects made from Apps/gamma hold it; Alpha and Beta do not.
  await expect(row(GAMMA_A)).toHaveText('1')
  await expect(row(GAMMA_B)).toHaveText('1')
  await expect(row(fx.projects.alpha)).toHaveCount(0)
  await expect(row(fx.projects.beta)).toHaveCount(0)

  await selectProject(fx.projects.alpha)
  await expect(icon()).toHaveCount(0)
  await shot('other-project-unmarked')
  await selectProject(GAMMA_A)
  await expect(icon()).toHaveText('1')
  await selectProject(GAMMA_B)
  await expect(icon()).toHaveText('1')
  await shot('holding-project-marked')
})

test('a row counts its unread tabs and the failed repo together', async () => {
  await page.evaluate((pid) => {
    const tabs = window.__pomadeStores.useTabsStore.getState()
    tabs.openTab(
      { id: 'gamma-readme', projectId: pid, kind: 'doc', title: 'README.md', path: 'Apps/gamma/README.md', mode: 'raw', dirty: false },
      { background: true }
    )
    tabs.updateTab(pid, 'gamma-readme', { attention: true })
  }, GAMMA_A)
  await expect(row(GAMMA_A)).toHaveText('2')
  await expect(row(GAMMA_B)).toHaveText('1')
  await shot('row-sums-tabs-and-failure')
})

test('a project added over the folder later holds the repo too', async () => {
  await page.evaluate((id) => {
    window.__pomadeStores.useWorkspaceStore
      .getState()
      .addProject({ id, name: 'Gamma late', rootPath: 'Apps/gamma', visibleAgents: ['*'], order: 4 })
  }, GAMMA_LATE)
  await expect(row(GAMMA_LATE)).toHaveText('1')
  // Re-rooted away from the repo, it no longer does.
  await page.evaluate((id) => {
    window.__pomadeStores.useWorkspaceStore.getState().updateProject(id, { rootPath: 'Projects/beta' })
  }, GAMMA_LATE)
  await expect(row(GAMMA_LATE)).toHaveCount(0)
})

test('opening the repo clears the icon and every row; unread tabs keep their count', async () => {
  await selectProject(GAMMA_A)
  await showGitPanel(page)
  await expect(view()).toHaveAttribute('data-repo', 'Apps/gamma')
  await expect(icon()).toHaveCount(0)
  await expect(row(GAMMA_A)).toHaveText('1')
  await expect(row(GAMMA_B)).toHaveCount(0)
  await expect(row(WS)).toHaveCount(0)
  await selectProject(GAMMA_B)
  await expect(icon()).toHaveCount(0)
  await selectProject(WS)
  await expect(icon()).toHaveCount(0)
  await shot('cleared')
})
