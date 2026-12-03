// modules: core, tabs
// T-216 e2e — Reload in an app tab's context menu and in an app panel's ⋯ menu loads that one frame
// again: the app gets a new document and a fresh `welcome`; the tab (id, route, project) and the
// panel's route stay, every other frame is untouched. The hello fixture gives each document a
// random `mark`, so a new mark is a new load.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import {
  activeTabOf,
  callIn,
  connectedFrame,
  eventsOf,
  HELLO_DIR,
  markOf,
  routeOf,
  tabsOf,
  welcomeOf
} from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)

test.describe('T-216 reload an app frame', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let panel: Frame

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    app = await launchApp(fixture, { POMADE_DEV_APPS: HELLO_DIR })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await page.getByTestId('strip-app-hello-panel').click()
    panel = await connectedFrame(page.getByTestId('panel-frame-app-hello-panel'))
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  const appTabs = async () => (await tabsOf(page, fixture.projects.alpha)).filter((t) => t.kind === 'app')
  const tabFrame = (tabId: string) => connectedFrame(page.getByTestId(`app-pane-${tabId}`).locator('iframe'))

  test('the tab menu reloads that tab only; the tab keeps its route and the app is welcomed again', async () => {
    expect((await callIn(panel, 'tabs.openApp', { route: 'board' })).ok).toBe(true)
    await expect.poll(async () => (await appTabs()).length).toBe(1)
    expect((await callIn(panel, 'tabs.openApp', { route: 'roadmap/T-001' })).ok).toBe(true)
    await expect.poll(async () => (await appTabs()).length).toBe(2)
    const tabs = await appTabs()
    const board = tabs.find((t) => t.icon === 'both')!
    const roadmap = tabs.find((t) => t.icon === undefined)!

    // The roadmap tab is navigated, so a reload has a route to keep.
    expect((await callIn(panel, 'tabs.openApp', { route: 'roadmap/T-002' })).ok).toBe(true)
    await expect.poll(async () => (await appTabs()).find((t) => t.id === roadmap.id)?.route).toBe('roadmap/T-002')
    const roadmapFrame = await tabFrame(roadmap.id)
    await expect.poll(() => routeOf(roadmapFrame)).toBe('roadmap/T-002')
    expect(await activeTabOf(page, fixture.projects.alpha)).toBe(roadmap.id)
    await page.getByTestId(`tab-${board.id}`).click()
    const boardFrame = await tabFrame(board.id)

    const marks = { panel: await markOf(panel), board: await markOf(boardFrame), roadmap: await markOf(roadmapFrame) }

    await page.getByTestId(`tab-${roadmap.id}`).click({ button: 'right' })
    await expect(page.getByTestId('menu-tab-reload')).toBeVisible()
    await saveShot(SHOTS, page, 'tab-menu.png')
    await page.getByTestId('menu-tab-reload').click()

    // A new document: the old frame is gone, the new one is welcomed again at the tab's route.
    await expect(roadmapFrame.evaluate(() => 1)).rejects.toThrow()
    const reloaded = await tabFrame(roadmap.id)
    expect(await markOf(reloaded)).not.toBe(marks.roadmap)
    expect(await welcomeOf(reloaded)).toEqual({ surface: 'tab', route: 'roadmap/T-002' })
    expect(await routeOf(reloaded)).toBe('roadmap/T-002')
    expect(await eventsOf(reloaded, 'route.changed')).toEqual([])
    expect((await callIn(reloaded, 'host.info')).value).toMatchObject({ surface: 'tab', route: 'roadmap/T-002' })
    expect(await appTabs()).toEqual(tabs.map((t) => (t.id === roadmap.id ? { ...t, route: 'roadmap/T-002' } : t)))
    // Every other frame kept its document.
    expect(await markOf(boardFrame)).toBe(marks.board)
    expect(await markOf(panel)).toBe(marks.panel)
  })

  test('the panel menu reloads the panel frame only, at the panel route', async () => {
    const tabs = await appTabs()
    const before = { panel: await markOf(panel), tabs: await Promise.all(tabs.map(async (t) => markOf(await tabFrame(t.id)))) }

    await page.getByTestId('panel-kebab-app-hello-panel').click()
    await expect(page.getByTestId('panel-menu-reload-app-hello-panel')).toBeVisible()
    await page.getByTestId('panel-menu-reload-app-hello-panel').hover()
    await saveShot(SHOTS, page, 'panel-menu.png')
    await page.getByTestId('panel-menu-reload-app-hello-panel').click()

    await expect(panel.evaluate(() => 1)).rejects.toThrow()
    const reloaded = await connectedFrame(page.getByTestId('panel-frame-app-hello-panel'))
    expect(await markOf(reloaded)).not.toBe(before.panel)
    expect(await welcomeOf(reloaded)).toMatchObject({ surface: 'panel', icon: 'panel' })
    expect((await callIn(reloaded, 'host.info')).value).toMatchObject({ surface: 'panel', icon: 'panel' })
    expect(await Promise.all(tabs.map(async (t) => markOf(await tabFrame(t.id))))).toEqual(before.tabs)
    panel = reloaded
  })
})
