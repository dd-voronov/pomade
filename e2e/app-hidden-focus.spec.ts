// modules: core, tabs, browser
// T-425 e2e — an app frame out of sight neither keeps nor takes the keyboard (docs/HOST-API.md §5 "Keyboard").
// The hello fixture has a screen, a tab and a side panel; their pages ask for the keyboard themselves with
// `window.focus()` while another place is in front, and what the user types must reach that place: an editor,
// where Pomade's document hears the keyboard leave, and another app frame, where it hears nothing. A frame that
// goes out of view with the keyboard loses it, and has it again when it comes back. So does a web page in a
// browser tab.

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { goTo, newBrowserTab, runInPage } from './fixtures/browser-pages'
import { activeTabOf, afterFiveFrames, callIn, connectedFrame, HELLO_DIR, openHelloFromMenu } from './fixtures/hello-app'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

/** What a frame's page counts for this spec. */
interface Counts {
  got: number
  keys: string
}
type Counting = typeof window & { __t425: Counts }

test.describe('T-425 a hidden app frame and the keyboard', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let alpha: string
  let tab: Frame
  let tabId: string
  let screen: Frame
  let panel: Frame
  let docId: string
  const web = new WebServer()

  /** The frame counts how often its window gets the keyboard, and the keys it gets. */
  const count = (frame: Frame) =>
    frame.evaluate(() => {
      const counts: Counts = { got: 0, keys: '' }
      ;(window as Counting).__t425 = counts
      window.addEventListener('focus', () => counts.got++)
      window.addEventListener('keydown', (e) => (counts.keys += e.key), true)
    })
  const countAgain = async (): Promise<void> => {
    for (const frame of [tab, screen, panel]) {
      await frame.evaluate(() => {
        const counts = (window as Counting).__t425
        counts.got = 0
        counts.keys = ''
      })
    }
  }
  const countsOf = (frame: Frame) => frame.evaluate(() => (window as Counting).__t425)
  const editor = () => page.getByTestId(`pane-${docId}`).locator('.cm-content, .ProseMirror')
  const tabIframe = () => page.getByTestId(`app-pane-${tabId}`).locator('iframe')
  const screenIframe = () => page.getByTestId('screen-frame-hello')
  const activate = (id: string) =>
    page.evaluate(([p, t]) => window.__pomadeStores.useTabsStore.getState().setActive(p, t), [alpha, id] as const)
  /** Bring the project's columns in front of the screen. */
  const columns = () => page.evaluate((p) => window.__pomadeStores.useWorkspaceStore.getState().setActiveProject(p), alpha)
  /** The app frame with the keyboard in Pomade's own document; '' = no app frame. */
  const frameWithKeyboard = () =>
    page.evaluate(() => {
      const at = document.activeElement
      return at instanceof HTMLIFrameElement ? (at.dataset.testid ?? '') : ''
    })

  /** The hidden frame's page asks for the keyboard, and gets it for a moment: its window hears so. */
  async function ask(frame: Frame): Promise<void> {
    const { got } = await countsOf(frame)
    await frame.evaluate(() => window.focus())
    await expect.poll(async () => (await countsOf(frame)).got).toBeGreaterThan(got)
  }

  /** The app's tab in front, the keyboard in it by the user's click. */
  async function clickIntoTab(): Promise<void> {
    await activate(tabId)
    await columns()
    await expect(tabIframe()).toBeVisible()
    await afterFiveFrames(page)
    await tabIframe().contentFrame().locator('body').click({ position: { x: 4, y: 4 } })
    await expect.poll(frameWithKeyboard).toBe('app-frame-hello')
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    app = await launchApp(fixture, { POMADE_DEV_APPS: HELLO_DIR })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    await openHelloFromMenu(page)
    tab = await connectedFrame(page.getByTestId('app-frame-hello'))
    tabId = present(await activeTabOf(page, alpha), 'the app tab')
    await page.getByTestId('strip-app-hello-panel').click()
    panel = await connectedFrame(page.getByTestId('panel-frame-app-hello-panel'))
    await page.getByTestId('strip-files').click()
    expect(await callIn(tab, 'screen.open', { screen: 'crew' })).toEqual({ ok: true, value: {} })
    screen = await connectedFrame(screenIframe())
    await columns()
    for (const frame of [tab, screen, panel]) await count(frame)
    await page.evaluate((p) => void window.__pomadeStores.useTabsStore.getState().openDocByPath(p, 'Projects/alpha/README.md'), alpha)
    await expect.poll(() => activeTabOf(page, alpha)).not.toBe(tabId)
    docId = present(await activeTabOf(page, alpha), 'the document tab')
    await expect(editor()).toBeVisible()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    await web.stop()
  })

  test('typing stays in the editor when a hidden screen, tab and panel ask for the keyboard', async () => {
    await activate(docId)
    await editor().click()
    await expect(editor()).toBeFocused()
    for (const [frame, typed] of [[screen, 'overscreen'], [tab, 'overtab'], [panel, 'overpanel']] as const) {
      await ask(frame)
      await expect(editor()).toBeFocused()
      await page.keyboard.type(typed)
      await expect(editor()).toContainText(typed)
      expect((await countsOf(frame)).keys).toBe('')
    }
  })

  test('the window losing the focus moves nothing', async () => {
    await activate(docId)
    await editor().click()
    await expect(editor()).toBeFocused()
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expectQuiet(() => expect(editor()).toBeFocused(), 300)
  })

  test('a screen in front keeps the keyboard when the hidden tab asks', async () => {
    await activate(tabId)
    await countAgain()
    expect(await callIn(tab, 'screen.open', { screen: 'crew' })).toEqual({ ok: true, value: {} })
    await expect.poll(frameWithKeyboard).toBe('screen-frame-hello')
    const { got } = await countsOf(screen)
    await ask(tab)
    await expect.poll(async () => (await countsOf(screen)).got).toBeGreaterThan(got)
    await expect.poll(frameWithKeyboard).toBe('screen-frame-hello')
    await page.keyboard.type('s')
    await expect.poll(async () => (await countsOf(screen)).keys).toBe('s')
    expect((await countsOf(tab)).keys).toBe('')
  })

  test('a tab the user clicked into keeps the keyboard when the hidden screen asks', async () => {
    await clickIntoTab()
    await countAgain()
    const { got } = await countsOf(tab)
    await ask(screen)
    await expect.poll(async () => (await countsOf(tab)).got).toBeGreaterThan(got)
    await expect.poll(frameWithKeyboard).toBe('app-frame-hello')
    await page.keyboard.type('t')
    await expect.poll(async () => (await countsOf(tab)).keys).toBe('t')
    expect((await countsOf(screen)).keys).toBe('')
  })

  test('a tab that goes out of view loses the keyboard, and has it again when it is back', async () => {
    await clickIntoTab()
    await countAgain()
    await activate(docId)
    await expect(tabIframe()).toBeHidden()
    await expect.poll(frameWithKeyboard).toBe('')
    await page.keyboard.type('h')
    await activate(tabId)
    await expect.poll(frameWithKeyboard).toBe('app-frame-hello')
    await page.keyboard.type('u')
    await expect.poll(async () => (await countsOf(tab)).keys).toBe('u')
  })

  test('going back from a screen just opened never leaves the keyboard in it', async () => {
    await clickIntoTab()
    for (let i = 0; i < 10; i++) {
      await activate(tabId)
      // The columns are back a frame later, before the new screen's process has answered that it has the keyboard.
      await page.getByTestId('screen-host').evaluate((host, p) => {
        const watch = new MutationObserver(() => {
          watch.disconnect()
          requestAnimationFrame(() => window.__pomadeStores.useWorkspaceStore.getState().setActiveProject(p))
        })
        watch.observe(host, { attributeFilter: ['data-shown'] })
      }, alpha)
      expect(await callIn(tab, 'screen.open', { screen: 'crew', key: `quick${i % 5}` })).toEqual({ ok: true, value: {} })
      await expect(tabIframe()).toBeVisible()
      // The answer moves the keyboard from frame to frame, which Pomade sees at its next look: the tab may lose it
      // for that long, never for good.
      await expect(() => expectQuiet(async () => expect(await frameWithKeyboard()).toBe('app-frame-hello'), 250, 25)).toPass()
    }
  })

  test('a web page that goes out of view gets no more keys, and has the keyboard again when it is back', async () => {
    await web.start()
    const webTab = await newBrowserTab(page, alpha)
    await goTo(page, web.url('/greedy'))
    const keys = () => runInPage<string[] | null>(app, page, webTab, 'window.gotKeys ?? null').catch(() => null)
    await expect.poll(keys).toEqual([])
    const pageHasKeyboard = () =>
      page.evaluate((id) => document.activeElement?.getAttribute('data-testid') === `browser-page-${id}`, webTab)
    await expect.poll(pageHasKeyboard).toBe(true)
    await page.keyboard.press('a')
    await expect.poll(keys).toEqual(['KeyA'])

    // The app's tab takes no keyboard when it comes in front.
    await activate(tabId)
    await expect(tabIframe()).toBeVisible()
    await expect.poll(pageHasKeyboard).toBe(false)
    await page.keyboard.press('b')
    await activate(webTab)
    await expect.poll(pageHasKeyboard).toBe(true)
    await page.keyboard.press('c')
    await expect.poll(keys).toEqual(['KeyA', 'KeyC'])
  })
})
