// modules: core, tabs
// T-434 e2e — several tabs of one app in one project (docs/HOST-API.md §4 "Own tab"). The + menu opens a new
// tab every time and says how many are open; "Duplicate this tab" copies one at its page; an open at a page
// goes to the tab that shows it, else to the one used last. The calls come from the hello fixture's side panel,
// as a link's or a notice's would. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import {
  activeProjectOf,
  activeTabOf,
  callIn,
  connectedFrame,
  eventsOf,
  HELLO_DIR,
  markOf,
  openHelloFromMenu,
  routeOf,
  setActiveProject,
  tabsOf,
  type TabInfo
} from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)

test.describe('T-434 — several tabs of one app', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let panel: Frame
  let alpha: string
  let beta: string
  /** The two tabs the + menu opened, in the order they were opened. */
  let first: string
  let second: string

  const start = async (): Promise<void> => {
    app = await launchApp(fixture, { POMADE_DEV_APPS: HELLO_DIR })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    await page.getByTestId('strip-app-hello-panel').click()
    panel = await connectedFrame(page.getByTestId('panel-frame-app-hello-panel'))
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    beta = fixture.projects.beta
    await start()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  const appTabs = async (projectId = alpha): Promise<TabInfo[]> => (await tabsOf(page, projectId)).filter((t) => t.kind === 'app')
  const routes = async (projectId = alpha): Promise<Record<string, string>> =>
    Object.fromEntries((await appTabs(projectId)).map((t) => [t.id, t.route ?? '']))
  const frameOf = (id: string): Promise<Frame> => connectedFrame(page.getByTestId(`app-pane-${id}`).locator('iframe'))
  const open = async (params: Record<string, unknown>): Promise<void> => {
    expect(await callIn(panel, 'tabs.openApp', params)).toEqual({ ok: true, value: {} })
  }
  const expectActive = (id: string, projectId = alpha): Promise<void> => expect.poll(() => activeTabOf(page, projectId)).toBe(id)
  const tabMenu = async (id: string, item: string): Promise<void> => {
    await page.getByTestId(`tab-${id}`).click({ button: 'right' })
    await page.getByTestId(item).click()
  }
  const activeTab = async (projectId = alpha): Promise<string> => (await activeTabOf(page, projectId)) ?? ''

  test('+ ▸ the app twice: two tabs, and its line says 2', async () => {
    await page.getByTestId('tab-add').click()
    await expect(page.getByRole('menuitem', { name: 'Hello', exact: true })).toBeVisible()
    await expect(page.getByTestId('tab-add-app-count-hello')).toHaveCount(0)
    await page.keyboard.press('Escape')

    await openHelloFromMenu(page)
    first = await activeTab()
    await openHelloFromMenu(page)
    await expect.poll(async () => (await appTabs()).length).toBe(2)
    second = await activeTab()
    expect((await appTabs()).map((t) => t.id)).toEqual([first, second])
    // Each is a frame of its own.
    expect(await markOf(await frameOf(first))).not.toBe(await markOf(await frameOf(second)))

    await page.getByTestId('tab-add').click()
    await expect(page.getByTestId('tab-add-app-count-hello')).toHaveText('2')
    await expect(page.getByRole('menuitem', { name: 'Hello, 2 open', exact: true })).toBeVisible()
    await saveShot(SHOTS, page, 'plus-menu-count.png')
    await page.keyboard.press('Escape')
  })

  test('a link to a page brings the tab at it in front; to another page, it navigates the one used last', async () => {
    // `second` is in front: it takes page A. `first`, brought in front, reports page B itself.
    await open({ route: 'page/a' })
    await page.getByTestId(`tab-${first}`).click()
    expect((await callIn(await frameOf(first), 'tabs.setRoute', { route: 'page/b' })).ok).toBe(true)
    await expect.poll(() => routes()).toEqual({ [first]: 'page/b', [second]: 'page/a' })

    await open({ route: 'page/a' })
    await expectActive(second)
    await open({ route: 'page/b' })
    await expectActive(first)
    expect(await routes()).toEqual({ [first]: 'page/b', [second]: 'page/a' })
    expect(await eventsOf(await frameOf(first), 'route.changed')).toEqual([])

    await open({ route: 'page/c' })
    await expect.poll(() => routes()).toEqual({ [first]: 'page/c', [second]: 'page/a' })
    expect(await routeOf(await frameOf(first))).toBe('page/c')
  })

  test("a tab frame's own call navigates that tab; in the background nothing comes in front", async () => {
    await expectActive(first)
    expect((await callIn(await frameOf(second), 'tabs.openApp', { route: 'page/d', background: true })).ok).toBe(true)
    await expect.poll(() => routes()).toEqual({ [first]: 'page/c', [second]: 'page/d' })
    await expectActive(first)
  })

  test('Duplicate this tab: right of the original, in front, at its page; navigating one leaves the other', async () => {
    await tabMenu(second, 'menu-tab-color')
    await page.getByTestId('menu-tab-color-blue').click()
    await page.getByTestId(`tab-${first}`).click()

    await page.getByTestId(`tab-${second}`).click({ button: 'right' })
    await expect(page.getByTestId('menu-tab-duplicate')).toHaveText('Duplicate this tab')
    await saveShot(SHOTS, page, 'tab-menu-duplicate.png')
    await page.getByTestId('menu-tab-duplicate').click()
    await expect.poll(async () => (await appTabs()).length).toBe(3)
    const copy = await activeTab()
    expect((await appTabs()).map((t) => t.id)).toEqual([first, second, copy])
    expect((await routes())[copy]).toBe('page/d')
    await expect(page.getByTestId(`tab-${copy}`)).toHaveAttribute('data-color', 'blue')
    const frame = await frameOf(copy)
    expect(await routeOf(frame)).toBe('page/d')

    expect((await callIn(frame, 'tabs.setRoute', { route: 'page/e' })).ok).toBe(true)
    await expect.poll(() => routes()).toEqual({ [first]: 'page/c', [second]: 'page/d', [copy]: 'page/e' })
    expect(await routeOf(await frameOf(second))).toBe('page/d')
    await tabMenu(copy, 'menu-tab-close')
  })

  test("a keyed tab's duplicate has no key: the key still names the original", async () => {
    await open({ key: 'run-1', title: 'Scraper · output', route: 'output/1' })
    const keyed = await activeTab()
    await tabMenu(keyed, 'menu-tab-duplicate')
    await expect.poll(async () => (await appTabs()).length).toBe(4)
    const copy = await activeTab()
    await expect(page.getByTestId(`tab-title-${copy}`)).toHaveText('Scraper · output')
    expect((await callIn(await frameOf(copy), 'host.info')).value).not.toHaveProperty('key')

    await open({ key: 'run-1', route: 'output/2' })
    await expectActive(keyed)
    expect(await routes()).toMatchObject({ [keyed]: 'output/2', [copy]: 'output/1' })
    await page.getByTestId('tab-add').click()
    await expect(page.getByTestId('tab-add-app-count-hello')).toHaveText('4')
    await page.keyboard.press('Escape')
    await tabMenu(keyed, 'menu-tab-close')
    await tabMenu(copy, 'menu-tab-close')
    await expect.poll(async () => (await appTabs()).length).toBe(2)
  })

  test('closed and reopened, or moved to another project, each is itself', async () => {
    await tabMenu(second, 'menu-tab-close')
    await expect.poll(() => routes()).toEqual({ [first]: 'page/c' })
    await page.getByTestId('bulk-actions').click()
    await page.getByTestId('bulk-reopen-closed-tab').click()
    await expect.poll(() => routes()).toEqual({ [first]: 'page/c', [second]: 'page/d' })
    expect(await routeOf(await frameOf(second))).toBe('page/d')

    await tabMenu(second, 'menu-tab-duplicate')
    await expect.poll(async () => (await appTabs()).length).toBe(3)
    const copy = await activeTab()
    for (const id of [second, copy]) {
      await tabMenu(id, 'menu-tab-move')
      await page.getByTestId(`menu-tab-move-project-${beta}`).click()
      await expect.poll(async () => Object.keys(await routes(beta))).toContain(id)
    }
    expect(await routes()).toEqual({ [first]: 'page/c' })
    expect(await routes(beta)).toEqual({ [second]: 'page/d', [copy]: 'page/d' })
  })

  test('closing a tab a call brought in front goes back where it took the user from', async () => {
    await page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().setAfterClosingTab('origin'))
    await page.getByTestId(`tab-${first}`).click()
    await open({ projectId: beta, route: 'page/z' })
    await expect.poll(() => activeProjectOf(page)).toBe(beta)
    const target = await activeTab(beta)
    const left = Object.keys(await routes(beta)).find((id) => id !== target)!
    expect(await routes(beta)).toEqual({ [target]: 'page/z', [left]: 'page/d' })
    await page.getByTestId(`close-${target}`).click()
    await expect.poll(() => activeProjectOf(page)).toBe(alpha)
    await expectActive(first)
    expect(await routes(beta)).toEqual({ [left]: 'page/d' })
    await page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().setAfterClosingTab('previous'))
  })

  test('a restart brings every tab back at its page; the active one is the one used last', async () => {
    test.slow() // a second app start
    await setActiveProject(page, alpha)
    await openHelloFromMenu(page)
    const third = await activeTab()
    await page.getByTestId(`tab-${first}`).click()
    await expectActive(first)
    expect(Object.keys(await routes())).toEqual([first, third])
    await app.close()
    await start()
    expect(await routes()).toEqual({ [first]: 'page/c', [third]: '' })
    await open({ route: 'page/f' })
    await expect.poll(() => routes()).toEqual({ [first]: 'page/f', [third]: '' })
    await expectActive(first)
  })
})
