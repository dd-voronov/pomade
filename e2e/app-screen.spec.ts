// modules: core, projects
// T-401 e2e — an app's screen takes the whole area beside the Projects panel (docs/HOST-API.md §4
// `screen`). The hello fixture's tab opens its `crew` screen (a stand-in of Crew's Group Leader): the
// icon strip, the side panel and the tabs give way, the Projects panel stays where it is and draws no
// project active, and the screen frame takes the keyboard. A click on a project row brings the
// project's columns back exactly as they were; opening the screen again shows the very same frame,
// with its typed text, counter and scroll position. A key is a frame of its own; a route navigates;
// a call that shows a project brings it in front; a hidden frame may not open a screen; Cmd+W closes
// nothing behind a screen; an overlay opens over the screen and closes when the place changes;
// `screen.close` takes the frame away. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { afterFiveFrames, callIn, connectedFrame, eventsOf, HELLO_DIR, markOf, openHelloFromMenu, routeOf, tabsOf } from './fixtures/hello-app'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { saveShot, shotsDir } from './fixtures/shots'
import { present } from './fixtures/assert'
import { expectQuiet } from './fixtures/timing'

const SHOTS = shotsDir(__filename)

test.describe('T-401 an app screen', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let tab: Frame
  let alpha: Frame
  /** The layout boxes before any screen was opened: nothing may move when a screen comes and goes. */
  let before: { projects: Box; columns: Box; tabStrip: Box; tabFrame: Box }

  interface Box {
    x: number
    y: number
    width: number
    height: number
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    app = await launchApp(fixture, { POMADE_DEV_APPS: HELLO_DIR })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await openHelloFromMenu(page)
    tab = await connectedFrame(page.getByTestId('app-frame-hello'))
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  const box = async (testId: string): Promise<Box> => present(await page.getByTestId(testId).boundingBox(), testId)
  const projectsPanel = () => page.getByRole('navigation', { name: 'Projects', exact: true })
  const projectsBox = async (): Promise<Box> => present(await projectsPanel().boundingBox(), 'the Projects panel')
  const screenHost = () => page.getByTestId('screen-host')
  const slot = (id: string) => page.locator(`[data-testid="screen-slot"][data-screen-id="${id}"]`)
  const screenIframe = (id: string) => slot(id).getByTestId('screen-frame-hello')
  /** The test id of the element focused in Pomade's own document (an app frame's `<iframe>`). */
  const pomadeFocus = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '')
  const activeRows = () => page.locator('[data-project-row][data-active="true"]')
  const inFrame = <T,>(frame: Frame, fn: () => T) => frame.evaluate(fn)

  /** The project's columns are in front: the strip, the side panel and the tabs show, no screen does. */
  async function expectColumns(): Promise<void> {
    await expect(screenHost()).toHaveAttribute('data-shown', '')
    await expect(page.getByTestId('project-columns')).toHaveAttribute('data-behind-screen', 'false')
    await expect(page.getByTestId('icon-strip')).toBeVisible()
    await expect(page.getByTestId('tabstrip')).toBeVisible()
    await expect(page.getByTestId('app-frame-hello')).toBeVisible()
  }

  test('screen.open from the tab: the screen takes the whole area beside the Projects panel, which stays', async () => {
    await expect(page.getByTestId('side-panel')).toBeVisible()
    before = {
      projects: await projectsBox(),
      columns: await box('project-columns'),
      tabStrip: await box('tabstrip'),
      tabFrame: await box('app-frame-hello')
    }
    await expect(activeRows()).toHaveCount(1)

    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: 'alpha' })).toEqual({ ok: true, value: {} })
    await expect(screenHost()).toHaveAttribute('data-shown', 'hello/crew/alpha')
    await expect(screenIframe('hello/crew/alpha')).toBeVisible()
    await expect(page.getByTestId('project-columns')).toHaveAttribute('data-behind-screen', 'true')
    await expect(page.getByTestId('icon-strip')).toBeHidden()
    await expect(page.getByTestId('side-panel')).toBeHidden()
    await expect(page.getByTestId('tabstrip')).toBeHidden()
    await expect(page.getByTestId('app-frame-hello')).toBeHidden()
    await expect(projectsPanel()).toBeVisible()
    // Nothing moved: the Projects panel where it was, the screen exactly over the columns' area.
    expect(await projectsBox()).toEqual(before.projects)
    expect(await box('screen-host')).toEqual(before.columns)
    expect(await box('project-columns')).toEqual(before.columns)
    // No project is drawn active while the screen is in front.
    await expect(activeRows()).toHaveCount(0)

    alpha = await connectedFrame(screenIframe('hello/crew/alpha'))
    expect(await inFrame(alpha, () => window.__hello.welcome)).toMatchObject({
      surface: 'screen',
      screen: 'crew',
      key: 'alpha',
      route: '',
      project: { id: '__workspace__', kind: 'workspace' }
    })
    expect((await callIn(alpha, 'host.info')).value).toMatchObject({ surface: 'screen', screen: 'crew', key: 'alpha', route: '' })
    // The screen frame has the keyboard, on the app's message box.
    await expect.poll(pomadeFocus).toBe('screen-frame-hello')
    await expect.poll(() => inFrame(alpha, () => document.activeElement?.id ?? '')).toBe('message')
    await saveShot(SHOTS, page, '01-screen.png')
  })

  test('a project row brings the columns back as they were; the screen comes back with its state', async () => {
    const tabMark = await markOf(tab)
    const screenMark = await markOf(alpha)
    await page.keyboard.type('Ship the card')
    const count = screenIframe('hello/crew/alpha').contentFrame().locator('#screen-count')
    await count.click()
    await count.click()
    await inFrame(alpha, () => {
      document.getElementById('waiting')!.scrollTop = 300
    })
    const scrolled = await inFrame(alpha, () => document.getElementById('waiting')!.scrollTop)
    expect(scrolled).toBeGreaterThan(0)

    // The active project's own row brings it in front.
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await expectColumns()
    await expect(page.getByTestId(`project-${fixture.projects.alpha}`)).toHaveAttribute('data-active', 'true')
    await expect(slot('hello/crew/alpha')).toBeHidden()
    expect(await projectsBox()).toEqual(before.projects)
    expect(await box('tabstrip')).toEqual(before.tabStrip)
    expect(await box('app-frame-hello')).toEqual(before.tabFrame)
    expect(await markOf(tab)).toBe(tabMark)
    await saveShot(SHOTS, page, '02-project-back.png')

    // Again: the very same frame, as it was left — no reload, no route change.
    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: 'alpha' })).toEqual({ ok: true, value: {} })
    await expect(screenIframe('hello/crew/alpha')).toBeVisible()
    expect(await markOf(alpha)).toBe(screenMark)
    expect(await inFrame(alpha, () => (document.getElementById('message') as HTMLInputElement).value)).toBe('Ship the card')
    await expect(count).toHaveText('Clicked 2')
    expect(await inFrame(alpha, () => document.getElementById('waiting')!.scrollTop)).toBe(scrolled)
    expect(await eventsOf(alpha, 'route.changed')).toEqual([])
    await expect.poll(pomadeFocus).toBe('screen-frame-hello')
    expect(await box('screen-host')).toEqual(before.columns)
    await saveShot(SHOTS, page, '03-screen-again.png')
  })

  test('a key is a frame of its own; a route navigates a kept frame; another project leaves the screen', async () => {
    expect(await callIn(alpha, 'screen.open', { key: 'beta', route: 'card/3' })).toEqual({ ok: true, value: {} })
    await expect(screenHost()).toHaveAttribute('data-shown', 'hello/crew/beta')
    const beta = await connectedFrame(screenIframe('hello/crew/beta'))
    expect(await inFrame(beta, () => window.__hello.welcome)).toMatchObject({ surface: 'screen', screen: 'crew', key: 'beta', route: 'card/3' })
    await expect(slot('hello/crew/alpha')).toBeHidden()
    await expect(page.locator('[data-testid="screen-slot"]')).toHaveCount(2)

    const alphaMark = await markOf(alpha)
    expect(await callIn(beta, 'screen.open', { key: 'alpha', route: 'card/9' })).toEqual({ ok: true, value: {} })
    await expect(screenIframe('hello/crew/alpha')).toBeVisible()
    await expect.poll(() => routeOf(alpha)).toBe('card/9')
    expect(await eventsOf(alpha, 'route.changed')).toEqual([{ route: 'card/9' }])
    expect(await markOf(alpha)).toBe(alphaMark)
    // beta is hidden now: its call is refused. The same route again: nothing to send.
    expect(await callIn(beta, 'screen.open', { key: 'alpha', route: 'card/9' })).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    expect(await callIn(alpha, 'screen.open', { key: 'alpha', route: 'card/9' })).toEqual({ ok: true, value: {} })
    expect(await eventsOf(alpha, 'route.changed')).toEqual([{ route: 'card/9' }])

    await page.getByTestId(`project-${fixture.projects.beta}`).click()
    await expect(screenHost()).toHaveAttribute('data-shown', '')
    await expect(page.getByTestId('tabstrip')).toBeVisible()
    await expect(page.getByTestId(`project-${fixture.projects.beta}`)).toHaveAttribute('data-active', 'true')
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await expectColumns()
  })

  test('a hidden frame may not open a screen; an unknown screen is not-found; a bad key invalid-params', async () => {
    expect(await callIn(tab, 'screen.open', { screen: 'nope' })).toMatchObject({ ok: false, error: { code: 'not-found' } })
    expect(await callIn(tab, 'screen.open', { key: '' })).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    expect(await callIn(tab, 'screen.close')).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    await expectColumns()
    // The screen in front hides the tab: its frame may not take the area back.
    expect(await callIn(tab, 'screen.open', { key: 'alpha' })).toEqual({ ok: true, value: {} })
    await expect(screenIframe('hello/crew/alpha')).toBeVisible()
    expect(await callIn(tab, 'screen.open', { key: 'beta' })).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    await expect(screenHost()).toHaveAttribute('data-shown', 'hello/crew/alpha')
  })

  test('behind a screen Cmd+W closes nothing', async () => {
    const tabsBefore = await tabsOf(page, fixture.projects.alpha)
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('menu-close-tab')?.click())
    await expectQuiet(async () => {
      expect(await tabsOf(page, fixture.projects.alpha)).toEqual(tabsBefore)
      await expect(screenHost()).toHaveAttribute('data-shown', 'hello/crew/alpha')
    }, 600)
  })

  test('an overlay opens over the screen, and closes when a project comes in front', async () => {
    expect(await callIn(alpha, 'overlay.open', { route: 'quick-add' })).toEqual({ ok: true, value: {} })
    const overlay = page.getByTestId('app-overlay')
    await expect(overlay).toBeVisible()
    await expect(screenHost().getByTestId('app-overlay')).toHaveCount(1)
    // Its scrim dims the screen's area, the same box as the screen.
    expect(await box('app-overlay')).toEqual(before.columns)
    await connectedFrame(page.getByTestId('overlay-frame-hello'))
    await saveShot(SHOTS, page, '04-overlay-over-screen.png')

    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await expect(overlay).toHaveCount(0)
    await expectColumns()
  })

  test('a call that shows a project brings it in front; screen.close takes the frame away', async () => {
    expect(await callIn(tab, 'screen.open', { key: 'alpha' })).toEqual({ ok: true, value: {} })
    await expect(screenIframe('hello/crew/alpha')).toBeVisible()
    // A screen frame belongs to no project: a call that names none shows the Workspace project.
    expect(await callIn(alpha, 'files.reveal', { path: 'welcome.md' })).toEqual({ ok: true, value: {} })
    await expect(screenHost()).toHaveAttribute('data-shown', '')
    await expect.poll(() => page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().activeProjectId)).toBe('__workspace__')
    await expect(page.getByTestId('project-__workspace__')).toHaveAttribute('data-active', 'true')

    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    expect(await callIn(tab, 'screen.open', { key: 'alpha' })).toEqual({ ok: true, value: {} })
    await expect(screenIframe('hello/crew/alpha')).toBeVisible()
    // HOST-API §5: a frame just shown takes pointer input once the window has drawn it.
    await afterFiveFrames(page)
    await screenIframe('hello/crew/alpha').contentFrame().locator('#screen-close').click()
    await expect(slot('hello/crew/alpha')).toHaveCount(0)
    await expectColumns()
    await expect(page.locator('[data-testid="screen-slot"]')).toHaveCount(1)
    await expect(page.getByTestId(`project-${fixture.projects.alpha}`)).toHaveAttribute('data-active', 'true')

    // Opened again, it is a new frame at the default route.
    expect(await callIn(tab, 'screen.open', { key: 'alpha' })).toEqual({ ok: true, value: {} })
    const fresh = await connectedFrame(screenIframe('hello/crew/alpha'))
    expect(await routeOf(fresh)).toBe('')
    expect(await inFrame(fresh, () => (document.getElementById('message') as HTMLInputElement).value)).toBe('')
  })
})
