// modules: projects, tabs, editor, filetree, core
// Pomade T-439 e2e — a project whose folder is the workspace itself. A workspace.json that holds it as
// `.` (and another one as `./sub`) is read in the canonical form: no file of the workspace is outside
// such a project, its header shows the short path, go to path stays in it. The project window stores
// `.` as '' and shows '' as `.`, so the project can be edited again. It stays its own project beside
// the Workspace project. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchApp } from './fixtures/app'
import { hoverClick } from './fixtures/interactions'
import { saveShot, shotsDir } from './fixtures/shots'

const SHOTS = shotsDir(__filename)
const WORKSPACE_ID = '__workspace__'
const ROOT_ID = 'proj-root'
const ROOT_DOC = 'welcome.md'
const DEEP_DOC = 'Projects/alpha/README.md'

let fixture: Fixture
let app: ElectronApplication
let page: Page

const workspaceJson = (): string => join(fixture.workspaceRoot, '.pomade/workspace.json')

interface StoredProject {
  id: string
  name: string
  rootPath: string
}

async function savedProject(name: string): Promise<StoredProject | undefined> {
  const saved = JSON.parse(await fs.readFile(workspaceJson(), 'utf8')) as { projects: StoredProject[] }
  return saved.projects.find((p) => p.name === name)
}

function docTabs(projectId: string): Promise<{ id: string; path: string }[]> {
  return page.evaluate((pid) => {
    const tabs = window.__pomadeStores.useTabsStore.getState().tabsByProject[pid] ?? []
    return tabs.filter((t) => t.kind === 'doc').map((t) => ({ id: t.id, path: t.path ?? '' }))
  }, projectId)
}

/** Open `path` in `projectId` as the app does; its tab id. */
async function openDoc(projectId: string, path: string): Promise<string> {
  await page.evaluate(
    ({ pid, p }) => window.__pomadeStores.useTabsStore.getState().openDocByPath(pid, p),
    { pid: projectId, p: path }
  )
  await expect.poll(async () => (await docTabs(projectId)).some((t) => t.path === path)).toBe(true)
  return (await docTabs(projectId)).find((t) => t.path === path)!.id
}

const title = (): Locator => page.locator('[data-testid="editor-pane"]:visible [data-testid="editor-title"]')
const headerMark = (): Locator => page.locator('[data-testid="editor-pane"]:visible [data-testid="editor-scope"]')

/** Put the header in path mode (one setting for every doc) unless it is. */
async function showHeaderPath(): Promise<void> {
  await expect(title()).toBeVisible()
  if ((await title().getAttribute('data-expanded')) !== 'true') await title().click()
  await expect(title()).toHaveAttribute('data-expanded', 'true')
}

/** The tab is in front with no scope mark on it or in the header, which shows `path`. */
async function expectInProject(tabId: string, path: string): Promise<void> {
  await page.getByTestId(`tab-${tabId}`).click()
  await showHeaderPath()
  await expect(title()).toHaveText(path)
  await expect(headerMark()).toHaveCount(0)
  await expect(page.getByTestId(`tab-scope-${tabId}`)).toHaveCount(0)
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  const config = JSON.parse(await fs.readFile(workspaceJson(), 'utf8')) as { projects: Record<string, unknown>[] }
  config.projects[1].rootPath = './Projects/beta'
  config.projects.push({ id: ROOT_ID, name: 'Whole', rootPath: '.', visibleAgents: ['*'], order: 2 })
  await fs.writeFile(workspaceJson(), JSON.stringify(config, null, 2))

  app = await launchApp(fixture)
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('file tabs moved from the Workspace project to a project stored at "." have no mark and show the short path', async () => {
  await page.getByTestId(`project-${WORKSPACE_ID}`).click()
  const ids: Record<string, string> = {}
  for (const path of [ROOT_DOC, DEEP_DOC]) ids[path] = await openDoc(WORKSPACE_ID, path)
  for (const path of [ROOT_DOC, DEEP_DOC]) {
    await page.getByTestId(`tab-${ids[path]}`).click({ button: 'right' })
    await page.getByTestId('menu-tab-move').click()
    await page.getByTestId(`menu-tab-move-project-${ROOT_ID}`).click()
    await expect.poll(async () => (await docTabs(ROOT_ID)).map((t) => t.path)).toContain(path)
  }
  expect(await docTabs(WORKSPACE_ID)).toEqual([])

  await page.getByTestId(`project-${ROOT_ID}`).click()
  for (const { id, path } of await docTabs(ROOT_ID)) await expectInProject(id, path)
  await saveShot(SHOTS, page, 'T-439-moved-tabs')
})

test('go to path opens a deep file in the project itself, selected in its tree', async () => {
  await page.getByTestId(`project-${ROOT_ID}`).click()
  await page.getByTestId('tree-goto').fill('Projects/beta/README.md')
  await page.getByTestId('tree-goto').press('Enter')
  await expect(page.getByTestId('tree-node-Projects/beta/README.md')).toHaveAttribute('data-selected', 'true')
  await expect.poll(async () => (await docTabs(ROOT_ID)).map((t) => t.path)).toContain('Projects/beta/README.md')
  expect(await docTabs(WORKSPACE_ID)).toEqual([])
})

test('an absolute path is still outside the workspace; a project at "./sub" marks only what is outside sub', async () => {
  await page.getByTestId(`project-${ROOT_ID}`).click()
  const hosts = await openDoc(ROOT_ID, '/etc/hosts')
  await expect(page.getByTestId(`tab-scope-${hosts}`)).toHaveAttribute('data-tone', 'danger')

  const beta = fixture.projects.beta
  await page.getByTestId(`project-${beta}`).click()
  const own = await openDoc(beta, 'Projects/beta/data.csv')
  const other = await openDoc(beta, 'Projects/alpha/notes.txt')
  await expect(page.getByTestId(`tab-scope-${other}`)).toHaveAttribute('data-tone', 'warning')
  await expect(page.getByTestId(`tab-scope-${own}`)).toHaveCount(0)
})

test('the project window shows the workspace root as "." and saves it as \'\'', async () => {
  await hoverClick(page.getByTestId(`project-${ROOT_ID}`), page.getByTestId(`project-menu-${ROOT_ID}`))
  await page.getByTestId(`project-edit-${ROOT_ID}`).click()
  await expect(page.getByTestId('project-root')).toHaveValue('.')
  await saveShot(SHOTS, page, 'T-439-edit-window')
  await page.getByTestId('project-name').fill('Whole renamed')
  await page.getByTestId('project-save').click()
  await expect(page.getByTestId('project-modal')).toHaveCount(0)

  await expect.poll(() => savedProject('Whole renamed')).toMatchObject({ id: ROOT_ID, rootPath: '' })
  // The save writes every project in the canonical form.
  expect(await savedProject('Beta')).toMatchObject({ rootPath: 'Projects/beta' })
  await expect(page.getByTestId(`project-${WORKSPACE_ID}`)).toContainText('Workspace')
})

for (const [typed, stored, doc, short] of [
  ['.', '', DEEP_DOC, DEEP_DOC],
  ['./Apps/gamma/', 'Apps/gamma', 'Apps/gamma/README.md', 'README.md']
]) {
  test(`a project created with the folder "${typed}" is stored as "${stored}"; its file has no mark`, async () => {
    const name = `Made at ${typed}`
    await page.getByTestId('new-project').click()
    await page.getByTestId('project-name').fill(name)
    await expect(page.getByTestId('project-save')).toBeDisabled()
    await page.getByTestId('project-root').fill(typed)
    // The folder is looked at like any other: the fixture workspace has no repository.
    await expect(page.getByTestId('project-track-git')).not.toBeChecked()
    await page.getByTestId('project-save').click()
    await expect(page.getByTestId('project-modal')).toHaveCount(0)

    await expect.poll(async () => (await savedProject(name))?.rootPath).toBe(stored)
    const { id } = (await savedProject(name))!
    // A copy open in another project carries the mark of its own: only this one stays open.
    await page.evaluate((path) => {
      const s = window.__pomadeStores.useTabsStore.getState()
      for (const [pid, tabs] of Object.entries(s.tabsByProject)) for (const t of tabs) if (t.path === path) s.closeTab(pid, t.id)
    }, doc)
    await expectInProject(await openDoc(id, doc), short)
  })
}
