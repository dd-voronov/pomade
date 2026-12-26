// modules: core, git, filetree
// Pomade E-006 / T-026 e2e — unified Settings surface.
// Acceptance: one obvious entry (Projects panel footer gear + Cmd+, menu item), every section
// reachable and holding its own settings, one window size with the header and menu on screen while the
// content scrolls (T-428), and values persist to the RIGHT store — the preferences file (.pomade/settings.json)
// for the editor/startup prefs, the workspace config (.pomade/workspace.json) for the file tree
// ignored items. Also covers the old scattered entry points now deep-linking into this surface.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { join } from 'node:path'
import { promises as fs } from 'node:fs'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { launchApp } from './fixtures/app'
import { readSettingsJson } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'

const SHOTS = shotsDir(__filename)

/** Every section in menu order, with the test ids that show it holds its own settings. */
const SECTIONS: { id: string; holds: string[] }[] = [
  { id: 'general', holds: ['setting-preview-tab-mode', 'setting-confirm-workspace', 'setting-change-workspace'] },
  { id: 'apps', holds: ['settings-apps'] },
  { id: 'quickactions', holds: ['settings-quick-actions'] },
  {
    id: 'editor',
    holds: [
      'setting-md-default-mode',
      'setting-md-formatting',
      'setting-editor-raw-font',
      'setting-em-dash-replace',
      'setting-assets-place'
    ]
  },
  { id: 'terminal', holds: ['setting-terminal-font', 'setting-terminal-auto-copy'] },
  { id: 'browser', holds: ['setting-web-links-open-in', 'setting-clear-browser-data'] },
  { id: 'filetree', holds: ['ignore-settings', 'unwatched-settings'] },
  { id: 'localhistory', holds: ['lh-always-list', 'lh-never-list', 'setting-lh-cap', 'lh-purge'] },
  { id: 'agentpages', holds: ['agent-pages-settings'] }
]

let fixture: Fixture
let app: ElectronApplication
let page: Page

const savedPreferences = (): Promise<Record<string, unknown>> => readSettingsJson(fixture.workspaceRoot)

async function workspaceJson(): Promise<{ fileTree?: { ignore: string[] } }> {
  return JSON.parse(
    await fs.readFile(join(fixture.workspaceRoot, '.pomade/workspace.json'), 'utf8')
  )
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  app = await launchApp(fixture)
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

test('Projects panel footer gear opens the unified Settings surface; every section is reachable', async () => {
  await page.getByTestId('projects-panel-settings').click()
  await expect(page.getByTestId('settings-modal')).toBeVisible()

  // Opens on General by default.
  await expect(page.getByTestId('settings-general')).toBeVisible()

  // Every registered section is navigable.
  await page.getByTestId('settings-nav-filetree').click()
  await expect(page.getByTestId('ignore-settings')).toBeVisible()

  await page.getByTestId('settings-nav-general').click()
  await expect(page.getByTestId('settings-general')).toBeVisible()

  await page.getByTestId('modal-close').click()
  await expect(page.getByTestId('settings-modal')).toHaveCount(0)
})

test('Cmd+, app-menu item opens Settings (menu-item path, focus-independent)', async () => {
  await app.evaluate(({ Menu }) => {
    Menu.getApplicationMenu()?.getMenuItemById('menu-settings')?.click()
  })
  await expect(page.getByTestId('settings-modal')).toBeVisible()
  await page.getByTestId('modal-close').click()
  await expect(page.getByTestId('settings-modal')).toHaveCount(0)
})

test('Editor: markdown default mode persists to the preferences file (settings.json)', async () => {
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-editor').click()

  // T-257 — the options read Rich / Raw; the stored value for Rich stays 'rendered'.
  await expect(page.getByTestId('setting-md-default-mode').locator('option')).toHaveText(['Rich', 'Raw'])
  await expect(page.getByTestId('setting-md-default-mode')).toHaveValue('rendered')

  await page.getByTestId('setting-md-default-mode').selectOption('raw')
  await expect
    .poll(async () => (await savedPreferences()).markdownDefaultMode)
    .toBe('raw')

  // Flip back so the setting round-trips and later specs are unaffected.
  await page.getByTestId('setting-md-default-mode').selectOption('rendered')
  await expect
    .poll(async () => (await savedPreferences()).markdownDefaultMode)
    .toBe('rendered')

  await page.getByTestId('modal-close').click()
})

test('General: confirm-workspace-on-startup persists to the preferences file (settings.json)', async () => {
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-general').click()

  await page.getByTestId('setting-confirm-workspace').check()
  await expect
    .poll(async () => (await savedPreferences()).confirmWorkspaceOnStartup)
    .toBe(true)

  await page.getByTestId('setting-confirm-workspace').uncheck()
  await expect
    .poll(async () => (await savedPreferences()).confirmWorkspaceOnStartup)
    .toBe(false)

  await page.getByTestId('modal-close').click()
})

test('each setting is on its own section, and only there', async () => {
  await page.getByTestId('projects-panel-settings').click()
  for (const section of SECTIONS) {
    await page.getByTestId(`settings-nav-${section.id}`).click()
    for (const other of SECTIONS) {
      for (const id of other.holds) {
        await expect(page.getByTestId(id), `${id} on ${section.id}`).toHaveCount(other.id === section.id ? 1 : 0)
      }
    }
    await saveShot(SHOTS, page.getByTestId('settings-modal'), `section-${section.id}`)
  }
  await page.getByTestId('modal-close').click()
})

test('one window size on every section; only the content scrolls, and a section opens at its top', async () => {
  await page.getByTestId('projects-panel-settings').click()
  const dialog = page.getByTestId('settings-modal')
  const size = async (): Promise<{ width: number; height: number }> => {
    const box = (await dialog.boundingBox())!
    return { width: box.width, height: box.height }
  }
  for (const section of SECTIONS) {
    await page.getByTestId(`settings-nav-${section.id}`).click()
    await expect.poll(size, { message: section.id }).toEqual({ width: 880, height: 640 })
  }

  // Scrolled to the end of the longest section, the header and the menu have not moved.
  await page.getByTestId('settings-nav-localhistory').click()
  const content = page.getByTestId('settings-content-localhistory')
  const fixed = [page.getByTestId('modal-close'), page.getByTestId('settings-nav-general')]
  const placed = await Promise.all(fixed.map((l) => l.boundingBox()))
  await content.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  expect(await content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await expect(page.getByTestId('lh-purge')).toBeInViewport()
  expect(await Promise.all(fixed.map((l) => l.boundingBox()))).toEqual(placed)
  for (const l of fixed) await expect(l).toBeInViewport({ ratio: 1 })
  expect(await size()).toEqual({ width: 880, height: 640 })
  await saveShot(SHOTS, dialog, 'local-history-end')

  // The smallest window: the dialog fits in it.
  const setContentSize = (width: number, height: number): Promise<void> =>
    app.evaluate(
      ({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setContentSize(s.width, s.height),
      { width, height }
    )
  const full = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
  await setContentSize(900, 520)
  await expect.poll(() => page.evaluate(() => window.innerHeight)).toBeLessThan(640)
  await expect(dialog).toBeInViewport({ ratio: 1 })

  // A section left scrolled does not scroll the next one: two long lists make File tree scroll too.
  const names = Array.from({ length: 12 }, (_, i) => `made-up-${i}`)
  const keptTree = await page.evaluate((list) => {
    const store = window.__pomadeStores.useWorkspaceStore.getState()
    const kept = store.fileTree
    store.updateFileTree({ ignore: list, unwatched: list })
    return kept
  }, names)
  await content.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await saveShot(SHOTS, page, 'small-window')
  await page.getByTestId('settings-nav-filetree').click()
  const fileTree = page.getByTestId('settings-content-filetree')
  expect(await fileTree.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
  expect(await fileTree.evaluate((el) => el.scrollTop)).toBe(0)

  await page.evaluate((kept) => window.__pomadeStores.useWorkspaceStore.getState().updateFileTree(kept), keptTree)
  await setContentSize(full.width, full.height)
  await page.getByTestId('modal-close').click()
})

test('rows of General, Editor and Terminal write the preferences file from their section', async () => {
  const saved = (key: string): Promise<unknown> => savedPreferences().then((s) => s[key])
  await page.getByTestId('projects-panel-settings').click()

  await page.getByTestId('setting-preview-tab-mode').uncheck()
  await expect.poll(() => saved('previewTabMode')).toBe(false)
  await page.getByTestId('setting-preview-tab-mode').check()

  await page.getByTestId('settings-nav-editor').click()
  await page.getByTestId('setting-md-formatting').selectOption('adjust')
  await expect.poll(() => saved('markdownFormatting')).toBe('adjust')
  await page.getByTestId('setting-md-formatting').selectOption('keep')
  await page.getByTestId('setting-editor-raw-font').selectOption('pt-mono')
  await expect.poll(() => saved('editorRawFont')).toBe('pt-mono')
  await page.getByTestId('setting-editor-raw-font').selectOption('sf-mono')
  await page.getByTestId('setting-em-dash-replace').uncheck()
  await expect.poll(() => saved('emDashReplace')).toBe(false)
  await page.getByTestId('setting-em-dash-replace').check()

  await page.getByTestId('settings-nav-terminal').click()
  await page.getByTestId('setting-terminal-font').selectOption('pt-mono')
  await expect.poll(() => saved('terminalFont')).toBe('pt-mono')
  await page.getByTestId('setting-terminal-font').selectOption('sf-mono')

  await expect.poll(() => saved('terminalFont')).toBe('sf-mono')
  await page.getByTestId('modal-close').click()
})

test('File tree: ignored-items edits persist to the WORKSPACE store (workspace.json)', async () => {
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-filetree').click()

  await page.getByTestId('ignore-add-input').fill('coverage')
  await page.getByTestId('ignore-add-submit').click()
  await expect(page.getByTestId('ignore-entry-coverage')).toBeVisible()

  await expect
    .poll(async () => (await workspaceJson()).fileTree?.ignore ?? [])
    .toContain('coverage')

  // Removal persists too.
  await page.getByTestId('ignore-remove-coverage').click()
  await expect
    .poll(async () => (await workspaceJson()).fileTree?.ignore ?? [])
    .not.toContain('coverage')

  await page.getByTestId('modal-close').click()
})

test('the file-tree header gear deep-links straight to the File tree section', async () => {
  // T-144 — the Ignored items settings entry moved into the section ⋯ kebab.
  await page.getByTestId('tree-section-kebab').click()
  await page.getByTestId('menu-ignored-items').click()
  await expect(page.getByTestId('settings-modal')).toBeVisible()
  await expect(page.getByTestId('ignore-settings')).toBeVisible()
  await page.getByTestId('modal-close').click()
})
