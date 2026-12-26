// modules: tabs, core, projects
// T-430 e2e — Settings ▸ General "After closing a tab, show": with "Where I was before it opened", closing the
// tab that moved the user brings back the place it took them from. Driven by a copy of the hello fixture that
// may open tabs:
//   - the setting's row, its two choices, and its value in the workspace's settings;
//   - a tab a screen's call opens in Workspace: closing it puts the screen in front as it was, and a file it
//     focuses that was open already does the same; the default stays in Workspace;
//   - from Alpha a tab opened in Beta: closing it returns to Alpha's tab with no "Switched to" toast; after
//     the user went to Gamma and back to Beta by hand, closing stays in Beta;
//   - a file with unsaved edits asks first: Cancel moves nobody, Discard goes back.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { activeProjectOf, activeTabOf, callIn, connectedFrame, HELLO_DIR, markOf, openHelloFromMenu, tabsOf } from './fixtures/hello-app'
import { readSettingsJson } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'
import { expectQuiet } from './fixtures/timing'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const WORKSPACE = '__workspace__'
const GAMMA = 'proj-gamma'

test.describe('T-430 closing a tab returns to where it was opened from', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let appDir: string
  let app: ElectronApplication
  let page: Page
  let tab: Frame
  let screen: Frame
  let alpha: string
  let beta: string
  let helloTab: string

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    beta = fixture.projects.beta
    appDir = await tempDir('pomade-hello-origin-')
    await fs.cp(HELLO_DIR, appDir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as { capabilities: string[] }
    await fs.writeFile(join(appDir, 'manifest.json'), JSON.stringify({ ...manifest, capabilities: [...manifest.capabilities, 'tabs.open'] }))
    const configPath = join(fixture.workspaceRoot, '.pomade/workspace.json')
    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as { projects: unknown[] }
    const gamma = { id: GAMMA, name: 'Gamma', rootPath: 'Apps/gamma', visibleAgents: ['*'], order: 5 }
    await fs.writeFile(configPath, JSON.stringify({ ...config, projects: [...config.projects, gamma] }))
    await fs.writeFile(join(fixture.workspaceRoot, 'Projects/beta/notes.txt'), 'beta notes\n')
    app = await launchApp(fixture, { POMADE_DEV_APPS: appDir })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    await openHelloFromMenu(page)
    tab = await connectedFrame(page.getByTestId('app-frame-hello'))
    helloTab = present(await activeTabOf(page, alpha), 'the hello tab')
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (appDir) await fs.rm(appDir, { recursive: true, force: true })
  })

  const screenHost = () => page.getByTestId('screen-host')
  const SCREEN = 'hello/crew/mate'
  const toast = () => page.getByTestId('project-switch-toast')

  async function chooseSetting(value: 'previous' | 'origin', shot?: string): Promise<void> {
    await page.getByTestId('projects-panel-settings').click()
    const setting = page.getByTestId('setting-after-closing-tab')
    await setting.scrollIntoViewIfNeeded()
    await setting.selectOption(value)
    if (shot) await saveShot(SHOTS, page, shot)
    await expect.poll(async () => (await readSettingsJson(fixture.workspaceRoot))['afterClosingTab']).toBe(value)
    await page.getByTestId('modal-close').click()
  }

  /** Open `path` in `projectId` by a call from `frame`; the id of the tab that came in front. */
  async function openFileFrom(frame: Frame, projectId: string, path: string): Promise<string> {
    expect(await callIn(frame, 'tabs.openFile', { projectId, path })).toEqual({ ok: true, value: {} })
    await expect.poll(() => activeProjectOf(page)).toBe(projectId)
    await expect(screenHost()).toHaveAttribute('data-shown', '')
    return present(await activeTabOf(page, projectId), 'the opened tab')
  }

  async function openScreen(): Promise<void> {
    await page.getByTestId(`project-${alpha}`).click()
    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: 'mate' })).toEqual({ ok: true, value: {} })
    await expect(screenHost()).toHaveAttribute('data-shown', SCREEN)
    screen = await connectedFrame(page.getByTestId('screen-frame-hello'))
  }

  test('the default closes to the project’s previous tab', async () => {
    await openScreen()
    const doc = await openFileFrom(screen, WORKSPACE, 'welcome.md')
    await page.getByTestId(`close-${doc}`).click()
    await expect(page.getByTestId(`tab-${doc}`)).toHaveCount(0)
    await expectQuiet(async () => {
      await expect(screenHost()).toHaveAttribute('data-shown', '')
      expect(await activeProjectOf(page)).toBe(WORKSPACE)
    }, 400)
  })

  test('the setting is in Settings and kept in the workspace', async () => {
    await page.getByTestId('projects-panel-settings').click()
    const setting = page.getByTestId('setting-after-closing-tab')
    await expect(setting).toHaveValue('previous')
    await expect(setting.locator('option')).toHaveText(['Previous tab in the project', 'Where I was before it opened'])
    await page.getByTestId('modal-close').click()
    await chooseSetting('origin', '01-setting.png')
  })

  test('from a screen: closing the tab its call opened puts the screen in front as it was', async () => {
    await openScreen()
    const mark = await markOf(screen)
    await page.getByTestId('screen-frame-hello').contentFrame().locator('#message').fill('Ship the card')
    const doc = await openFileFrom(screen, WORKSPACE, 'welcome.md')
    await page.getByTestId(`close-${doc}`).click()
    await expect(screenHost()).toHaveAttribute('data-shown', SCREEN)
    expect(await markOf(screen)).toBe(mark)
    expect(await screen.evaluate(() => (document.getElementById('message') as HTMLInputElement).value)).toBe('Ship the card')
    // The toast of the way there names a switch that is undone.
    await expect(toast()).toHaveCount(0, { timeout: 500 })
    // The project behind the screen is the one that was there.
    expect(await activeProjectOf(page)).toBe(alpha)
    await saveShot(SHOTS, page, '02-back-on-screen.png')

    // A tab that was open already takes the user away just the same; Cmd+W closes it.
    const again = await openFileFrom(screen, WORKSPACE, 'welcome.md')
    await page.getByTestId(`project-${alpha}`).click()
    await openScreen()
    expect(await openFileFrom(screen, WORKSPACE, 'welcome.md')).toBe(again)
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('menu-close-tab')?.click())
    await expect(screenHost()).toHaveAttribute('data-shown', SCREEN)
  })

  test('from Alpha to a tab in Beta: closing returns to Alpha’s tab, with no toast', async () => {
    await page.getByTestId(`project-${alpha}`).click()
    expect(await activeTabOf(page, alpha)).toBe(helloTab)
    expect(await callIn(tab, 'tabs.openApp', { projectId: beta, key: 'card', route: 'card/1', title: 'Card' })).toEqual({ ok: true, value: {} })
    await expect.poll(() => activeProjectOf(page)).toBe(beta)
    const card = present(await activeTabOf(page, beta), 'the card tab')
    await expect(toast()).toContainText('Switched to Beta')

    await page.getByTestId(`close-${card}`).click()
    await expect.poll(() => activeProjectOf(page)).toBe(alpha)
    expect(await activeTabOf(page, alpha)).toBe(helloTab)
    await expect(toast()).toHaveCount(0, { timeout: 500 })
    await expectQuiet(() => expect(toast()).toHaveCount(0, { timeout: 1 }), 400)
    await saveShot(SHOTS, page, '03-back-in-alpha.png')
  })

  test('after the user went elsewhere by hand, closing stays in Beta', async () => {
    const doc = await openFileFrom(tab, beta, 'Projects/beta/README.md')
    await page.getByTestId(`project-${GAMMA}`).click()
    await page.getByTestId(`project-${beta}`).click()
    expect(await activeTabOf(page, beta)).toBe(doc)
    await page.getByTestId(`close-${doc}`).click()
    await expect(page.getByTestId(`tab-${doc}`)).toHaveCount(0)
    await expectQuiet(async () => expect(await activeProjectOf(page)).toBe(beta), 400)
  })

  test('unsaved edits ask first: Cancel moves nobody, Discard goes back', async () => {
    await page.getByTestId(`project-${alpha}`).click()
    const doc = await openFileFrom(tab, beta, 'Projects/beta/notes.txt')
    await page.locator('[data-testid="raw-editor"]:visible .cm-content').click()
    await page.keyboard.type('Water the beds ')
    await expect(page.locator('[data-testid="editor-dirty"]:visible')).toBeVisible()

    await page.getByTestId(`close-${doc}`).click()
    await page.locator('[data-testid="guard-cancel"]:visible').click()
    await expect(page.getByTestId('close-guard')).toHaveCount(0)
    expect(await activeProjectOf(page)).toBe(beta)
    expect(await activeTabOf(page, beta)).toBe(doc)

    await page.getByTestId(`close-${doc}`).click()
    await page.locator('[data-testid="guard-discard"]:visible').click()
    await expect.poll(() => activeProjectOf(page)).toBe(alpha)
    expect((await tabsOf(page, beta)).some((t) => t.id === doc)).toBe(false)
  })
})
