// modules: core, filetree, editor, tabs
// Pomade E-054 / T-368 e2e — rendered by default: a CSV opens as its table from the file tree; the
// tree's menu offers `Open raw` for every file with both views (markdown, CSV, html, SVG) and, with "New
// markdown opens as: Raw", `Open rendered` for markdown. An open tab of the file switches view
// instead of opening twice. Runs against the FIXTURE workspace; seeds its own `ov/` subtree.

import {
  test,
  expect,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchApp } from './fixtures/app'
import { LOGO_SVG, PICTURES } from './fixtures/pictures'

// The default active project is the Workspace project (WORKSPACE_PROJECT_ID).
const WS = '__workspace__'

let fixture: Fixture
let app: ElectronApplication
let page: Page

const row = (rel: string): ReturnType<Page['getByTestId']> => page.getByTestId(`tree-node-${rel}`)
const vis = (sel: string): ReturnType<Page['locator']> => page.locator(`${sel}:visible`)
const pane = (): ReturnType<Page['locator']> => vis('[data-testid="editor-pane"]')

interface TabSnap {
  id: string
  path?: string
  mode?: string
}

function tabsOf(): Promise<TabSnap[]> {
  return page.evaluate((p) => {
    const s = window.__pomadeStores.useTabsStore.getState()
    return (s.tabsByProject[p] ?? []).map((t) => ({ id: t.id, path: t.path, mode: t.mode }))
  }, WS)
}

async function resetTabs(): Promise<void> {
  await page.evaluate((p) => {
    const s = window.__pomadeStores.useTabsStore.getState()
    for (const t of [...(s.tabsByProject[p] ?? [])]) s.closeTab(p, t.id)
  }, WS)
  await expect.poll(() => tabsOf().then((t) => t.length)).toBe(0)
}

async function setMdDefault(mode: 'raw' | 'rendered'): Promise<void> {
  await page.evaluate(async (m) => {
    await window.__pomadeStores.useAppSettingsStore.getState().setMarkdownDefaultMode(m)
  }, mode)
  await expect
    .poll(() =>
      page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().markdownDefaultMode)
    )
    .toBe(mode)
}

async function openMenuOn(rel: string): Promise<void> {
  await row(rel).click({ button: 'right' })
  await expect(page.getByTestId('tree-menu')).toBeVisible()
}

/** Right-click `rel`, press the open-view item, wait for the menu to close. */
async function pressOpenView(rel: string): Promise<void> {
  await openMenuOn(rel)
  await page.getByTestId('menu-open-view').click()
  await expect(page.getByTestId('tree-menu')).toHaveCount(0)
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  const root = fixture.workspaceRoot
  await fs.mkdir(join(root, 'ov'), { recursive: true })
  await fs.writeFile(join(root, 'ov/note.md'), '# Note\n\nSome prose.\n')
  await fs.writeFile(join(root, 'ov/note2.md'), '# Second\n\nMore prose.\n')
  await fs.writeFile(join(root, 'ov/people.csv'), 'name,role\nAda,Engineer\nGrace,Admiral\n')
  await fs.writeFile(join(root, 'ov/broken.csv'), 'a,b\n"oops,c\n')
  await fs.writeFile(join(root, 'ov/plain.txt'), 'just text\n')
  await fs.writeFile(join(root, 'ov/logo.svg'), LOGO_SVG)
  await fs.writeFile(join(root, 'ov/dot.png'), PICTURES.png.bytes)

  app = await launchApp({ workspaceRoot: root, userDataDir: fixture.userDataDir })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await expect(page.getByTestId('filetree-root')).toBeVisible()
  await row('ov').click()
  await expect(row('ov/note.md')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('a CSV opens as its table from the file tree; a malformed one falls back to raw', async () => {
  await resetTabs()
  await row('ov/people.csv').click()
  await expect(pane()).toHaveAttribute('data-mode', 'rendered')
  await expect(vis('[data-testid="csv-table"]')).toBeVisible()
  await expect(vis('[data-testid="mode-toggle"]')).toHaveText('Table')

  await row('ov/broken.csv').click()
  await expect(vis('[data-testid="csv-malformed"]')).toBeVisible()
  await expect(vis('[data-testid="csv-table"]')).toHaveCount(0)
})

test('markdown still opens rich from the tree under the default setting', async () => {
  await resetTabs()
  await row('ov/note.md').click()
  await expect(pane()).toHaveAttribute('data-mode', 'live')
})

test('a file with one view has no open-view item', async () => {
  await openMenuOn('ov/plain.txt')
  await expect(page.getByTestId('menu-open-editor')).toBeVisible()
  await expect(page.getByTestId('menu-open-view')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('tree-menu')).toHaveCount(0)
})

test('Open raw opens a markdown and a CSV raw', async () => {
  await resetTabs()
  await openMenuOn('ov/note.md')
  await expect(page.getByTestId('menu-open-view')).toHaveText('Open raw')
  await page.getByTestId('menu-open-view').click()
  await expect(pane()).toHaveAttribute('data-mode', 'raw')

  await pressOpenView('ov/people.csv')
  await expect(pane()).toHaveAttribute('data-mode', 'raw')
  await expect(vis('[data-testid="mode-toggle"]')).toHaveText('Raw')

  const tabs = await tabsOf()
  expect(tabs.map((t) => [t.path, t.mode]).sort()).toEqual([
    ['ov/note.md', 'raw'],
    ['ov/people.csv', 'raw']
  ])
})

test('Open raw on a file open rendered switches that tab instead of opening twice', async () => {
  await resetTabs()
  // Open both rich as real tabs through "Open in editor".
  for (const rel of ['ov/note2.md', 'ov/people.csv']) {
    await openMenuOn(rel)
    await page.getByTestId('menu-open-editor').click()
  }
  await expect.poll(() => tabsOf().then((t) => t.map((x) => x.mode).sort())).toEqual(['live', 'rendered'])
  const before = (await tabsOf()).map((t) => t.id).sort()

  await pressOpenView('ov/note2.md')
  await pressOpenView('ov/people.csv')

  const after = await tabsOf()
  expect(after.map((t) => t.id).sort()).toEqual(before)
  expect(after.map((t) => t.mode)).toEqual(['raw', 'raw'])

  // The item on a raw tab still reads Open raw (a plain open is rich) and leaves the tab raw.
  await pressOpenView('ov/note2.md')
  expect(await tabsOf()).toHaveLength(2)
})

test('with markdown opening raw, the item reads Open rendered and opens markdown rendered', async () => {
  await setMdDefault('raw')
  try {
    await resetTabs()
    await row('ov/note.md').click()
    await expect(pane()).toHaveAttribute('data-mode', 'raw')
    await page.keyboard.press('Escape')

    // A new tab opens rich and keeps it (the raw default does not pull it back).
    await resetTabs()
    await openMenuOn('ov/note.md')
    await expect(page.getByTestId('menu-open-view')).toHaveText('Open rendered')
    await page.getByTestId('menu-open-view').click()
    await expect(pane()).toHaveAttribute('data-mode', 'live')
    await expect(vis('[data-testid="mode-toggle"]')).toHaveText('Live')
    await expect.poll(() => tabsOf().then((t) => t.map((x) => x.mode))).toEqual(['live'])

    // The item always asks for the view a plain open does not give: on a raw tab it switches to
    // rendered, on a tab already rendered it changes nothing.
    await vis('[data-testid="mode-toggle"]').click()
    await expect(pane()).toHaveAttribute('data-mode', 'raw')
    await pressOpenView('ov/note.md')
    await expect(pane()).toHaveAttribute('data-mode', 'live')
    expect(await tabsOf()).toHaveLength(1)

    // CSV keeps `Open raw` under the markdown setting.
    await openMenuOn('ov/people.csv')
    await expect(page.getByTestId('menu-open-view')).toHaveText('Open raw')
    await page.keyboard.press('Escape')
  } finally {
    await setMdDefault('rendered')
  }
})

test('an SVG opens as a picture and Open raw shows its text; a PNG has no Open raw', async () => {
  await resetTabs()
  await row('ov/logo.svg').click()
  await expect(vis('[data-testid="picture"]')).toBeVisible()
  await pressOpenView('ov/logo.svg')
  await expect(pane().locator('.cm-content')).toContainText('<svg')
  expect(await tabsOf()).toHaveLength(1)
  await openMenuOn('ov/dot.png')
  await expect(page.getByTestId('menu-open-view')).toHaveCount(0)
  await page.keyboard.press('Escape')
})
