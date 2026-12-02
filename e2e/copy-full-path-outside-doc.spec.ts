// modules: tabs, editor
// Pomade T-302 e2e — Copy full path of a doc: the tab menu and the editor menu both paste the
// real absolute path, for a doc inside the workspace (workspace root + relative path) and for a
// doc outside it (its stored absolute path, with no workspace root in front).
//
// The outside doc lives in a second OS-tmp dir (never a real user path); both docs are seeded
// into .pomade/state, the app's own restore path.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchApp } from './fixtures/app'
import { tempDir } from './fixtures/temp'

const PID = 'proj-alpha'
const IN_REL = 'Projects/alpha/docs/inside.md'

function docTab(id: string, path: string): Record<string, unknown> {
  return {
    id,
    projectId: PID,
    kind: 'doc',
    title: path.slice(path.lastIndexOf('/') + 1),
    path,
    mode: 'raw',
    dirty: false
  }
}

function readClipboard(page: Page): Promise<string> {
  return page.evaluate(() => window.pomade.app.clipboardRead())
}

test.describe('T-302 Copy full path of a doc', () => {
  let fixture: Fixture
  let outsideDir: string
  let outsideAbs: string
  let insideAbs: string
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    outsideDir = await tempDir('pomade-t302-outside-')
    outsideAbs = join(outsideDir, 'elsewhere.md')
    await fs.writeFile(outsideAbs, '# Elsewhere\n')
    insideAbs = join(fixture.workspaceRoot, IN_REL)
    await fs.mkdir(join(fixture.workspaceRoot, 'Projects/alpha/docs'), { recursive: true })
    await fs.writeFile(insideAbs, '# Inside\n')

    const state = {
      openTabs: [docTab('doc-in', IN_REL), docTab('doc-out', outsideAbs)],
      activeTabId: 'doc-in'
    }
    await fs.mkdir(join(fixture.workspaceRoot, '.pomade/state'), { recursive: true })
    await fs.writeFile(
      join(fixture.workspaceRoot, '.pomade/state', `${PID}.json`),
      JSON.stringify(state, null, 2)
    )
    app = await launchApp(fixture)
    page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await page.getByTestId(`project-${PID}`).click()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (outsideDir) await fs.rm(outsideDir, { recursive: true, force: true })
  })

  for (const [label, tabId, abs] of [
    ['a workspace doc', 'doc-in', (): string => insideAbs],
    ['an outside-workspace doc', 'doc-out', (): string => outsideAbs]
  ] as const) {
    test(`tab menu: ${label} copies its real absolute path`, async () => {
      await page.getByTestId(`tab-${tabId}`).click({ button: 'right' })
      await page.getByTestId('menu-tab-copy-full-path').click()
      expect(await readClipboard(page)).toBe(abs())
    })

    test(`editor menu: ${label} copies its real absolute path`, async () => {
      await page.getByTestId(`tab-${tabId}`).click()
      await page
        .locator('[data-testid="editor-pane"]:visible [data-testid="editor-title"]')
        .click({ button: 'right' })
      await page.getByTestId('menu-copy-full-path').click()
      expect(await readClipboard(page)).toBe(abs())
    })
  }
})
