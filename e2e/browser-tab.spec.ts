// modules: browser, tabs, core
// T-365 e2e — a web page in a browser tab: New browser tab and the address field, a site that forbids
// framing, the page's title and icon on the tab, Back / Forward / Reload / Stop, a page that wants a
// new window, a stopped server and Retry, Pomade's shortcuts and menus over the page, the application
// menu's Reload, the page kept through tab and project switches, and tabs and sign-ins after a restart.
// The pages come from a local website (fixtures/web-server.ts).

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp, relaunchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { addressField, browserTab, goTo, guestId, newBrowserTab, pressInPage, runInPage } from './fixtures/browser-pages'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, tabsOf } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)

test.describe('T-365 a web page in a browser tab', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let alpha: string
  let beta: string
  const web = new WebServer()
  /** The tab most tests work in. */
  let tab: string

  test.beforeAll(async () => {
    await web.start()
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    beta = fixture.projects.beta
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
  })

  test.afterAll(async () => {
    await app?.close()
    await web.stop()
    await fixture?.cleanup()
  })

  const inPage = <T,>(script: string, tabId = tab): Promise<T> => runInPage<T>(app, page, tabId, script)
  const title = async (tabId = tab): Promise<string | undefined> => (await browserTab(page, alpha, tabId))?.title
  const url = async (tabId = tab): Promise<string | undefined> => (await browserTab(page, alpha, tabId))?.url
  /** What a page's process may do, as Electron runs it. */
  const lockOf = (webContentsId: number) =>
    app.evaluate(({ webContents }, id) => {
      const wc = webContents.fromId(id)!
      // Electron leaves this method out of its types.
      const prefs = (wc as unknown as { getLastWebPreferences(): Electron.WebPreferences }).getLastWebPreferences()
      return {
        sandbox: prefs.sandbox,
        node: prefs.nodeIntegration,
        isolated: prefs.contextIsolation,
        webSecurity: prefs.webSecurity,
        preload: prefs.preload ?? null,
        storage: wc.session.storagePath
      }
    }, webContentsId)
  const locked = () => ({
    sandbox: true,
    node: false,
    isolated: true,
    webSecurity: true,
    preload: null,
    storage: `${fixture.userDataDir}/Partitions/browser`
  })
  const menuReload = (): Promise<void> =>
    app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('menu-reload')!.click())
  const focusPage = async (): Promise<void> => {
    await page.getByTestId(`browser-page-${tab}`).focus()
    await expect.poll(() => inPage<boolean>('document.hasFocus()')).toBe(true)
  }

  test('New browser tab opens blank with the address field focused; an address opens the page', async () => {
    tab = await newBrowserTab(page, alpha)
    expect(await title()).toBe('New tab')
    await expect(addressField(page)).toBeFocused()
    await expect(page.getByTestId('browser-blank').locator('visible=true')).toBeVisible()
    await expect(page.getByTestId('browser-reload').locator('visible=true')).toBeDisabled()
    await saveShot(SHOTS, page, '01-new-browser-tab')

    // No scheme: a loopback address opens over http. The page forbids framing and still loads.
    await goTo(page, `${web.host}/garden`)
    await expect.poll(() => title()).toBe('Garden Almanac')
    expect(await url()).toBe(web.url('/garden'))
    await expect(addressField(page)).toHaveValue(web.url('/garden'))
    await expect(page.getByTestId('browser-blank')).toHaveCount(0)
    // The tab strip shows the page's own icon.
    await expect(page.getByTestId(`page-icon-${tab}`)).toHaveAttribute('src', /^data:image\/png;base64,/)
    await saveShot(SHOTS, page, '02-website')
  })

  test('the page is sandboxed: no window.pomade, no Node, the browser session', async () => {
    expect(await inPage('[typeof window.pomade, typeof require, typeof process, typeof module].join()')).toBe(
      'undefined,undefined,undefined,undefined'
    )
    expect(await lockOf(await guestId(page, tab))).toEqual(locked())
    // Sites see the Chrome it is, not Electron or Pomade.
    expect(await inPage('navigator.userAgent')).toMatch(/Chrome\//)
    expect(await inPage('navigator.userAgent')).not.toMatch(/electron|pomade/i)
  })

  test('main locks a tag that asks for Node, a preload, no sandbox and another session; a file never attaches', async () => {
    const attach = (attributes: Record<string, string>): Promise<void> =>
      page.evaluate((attrs) => {
        const el = document.createElement('webview')
        for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value)
        el.dataset.testid = 'hostile-page'
        el.addEventListener('dom-ready', () => (el.dataset.ready = 'yes'))
        document.body.append(el)
      }, attributes)
    const hostile = page.getByTestId('hostile-page')

    await attach({
      src: web.url('/beds'),
      preload: 'file:///nowhere/preload.js',
      partition: 'persist:other',
      nodeintegration: '',
      disablewebsecurity: '',
      webpreferences: 'sandbox=no, contextIsolation=no'
    })
    await expect(hostile).toHaveAttribute('data-ready', 'yes')
    const id = await hostile.evaluate((el) => (el as unknown as { getWebContentsId(): number }).getWebContentsId())
    expect(await lockOf(id)).toEqual(locked())
    await hostile.evaluate((el) => el.remove())

    const pages = (): Promise<number> =>
      app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getType() === 'webview').length)
    await expect.poll(pages).toBe(1)
    await attach({ src: `file://${fixture.workspaceRoot}/welcome.md`, partition: 'persist:browser' })
    await expectQuiet(async () => expect(await hostile.getAttribute('data-ready')).toBeNull(), 500)
    await hostile.evaluate((el) => el.remove())
  })

  test('a link opens in the same tab; Back and Forward walk the history', async () => {
    await inPage("document.getElementById('next').click()")
    await expect.poll(() => title()).toBe('Beds')
    await expect(addressField(page)).toHaveValue(web.url('/beds'))
    await page.getByTestId('browser-back').locator('visible=true').click()
    await expect.poll(() => title()).toBe('Garden Almanac')
    // Further back is the blank page the tab opened with.
    await page.getByTestId('browser-back').locator('visible=true').click()
    await expect.poll(() => title()).toBe('New tab')
    await expect(addressField(page)).toHaveValue('')
    await expect(page.getByTestId('browser-blank')).toBeVisible()
    await expect(page.getByTestId('browser-back').locator('visible=true')).toBeDisabled()
    await page.getByTestId('browser-forward').locator('visible=true').click()
    await expect.poll(() => title()).toBe('Garden Almanac')
    await page.getByTestId('browser-forward').locator('visible=true').click()
    await expect.poll(() => title()).toBe('Beds')
    await page.getByTestId('browser-back').locator('visible=true').click()
    await expect.poll(() => title()).toBe('Garden Almanac')
    // One tab all along.
    expect((await tabsOf(page, alpha)).filter((t) => t.kind === 'browser').map((t) => t.id)).toEqual([tab])
  })

  test('an address entered before the blank page is ready opens, and Back returns to the blank page', async () => {
    // In one go inside the window: the address is submitted on the frame the field appears.
    await page.getByTestId('tab-add').click()
    await page.evaluate(async (address) => {
      const old = new Set(document.querySelectorAll('[data-testid="browser-address"]'))
      document.querySelector<HTMLElement>('[data-testid="tab-add-browser"]')!.click()
      let field: HTMLInputElement | undefined
      while (!field) {
        await new Promise((r) => setTimeout(r, 0))
        field = [...document.querySelectorAll<HTMLInputElement>('[data-testid="browser-address"]')].find((f) => !old.has(f))
      }
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, address)
      field.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((r) => setTimeout(r, 0))
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
    }, web.url('/beds'))
    const early = present(await activeIdOf(page, alpha), 'the new tab')
    expect(early).not.toBe(tab)
    await expect.poll(() => title(early)).toBe('Beds')
    await page.getByTestId('browser-back').locator('visible=true').click()
    await expect.poll(() => title(early)).toBe('New tab')
    await page.evaluate(([p, id]) => window.__pomadeStores.useTabsStore.getState().closeTab(p, id), [alpha, early])
    await expect.poll(() => activeIdOf(page, alpha)).toBe(tab)
  })

  test('a page that wants a new window gets a browser tab right of its own', async () => {
    await inPage("document.getElementById('blank').click()")
    await expect.poll(async () => (await tabsOf(page, alpha)).map((t) => t.title)).toContain('Seeds')
    const tabs = await tabsOf(page, alpha)
    const seeds = present(tabs.find((t) => t.title === 'Seeds'), 'the Seeds tab')
    expect(tabs.indexOf(seeds)).toBe(tabs.findIndex((t) => t.id === tab) + 1)
    expect(await activeIdOf(page, alpha)).toBe(seeds.id)
    await page.getByTestId('browser-close').locator('visible=true').click()
    await expect.poll(() => activeIdOf(page, alpha)).toBe(tab)
  })

  test('switching tabs and projects, moving and reordering the tab keep the page and its typed text', async () => {
    const other = await newBrowserTab(page, alpha)
    await goTo(page, web.url('/beds'))
    await expect.poll(() => title(other)).toBe('Beds')
    await page.getByTestId(`tab-${tab}`).click()
    await inPage("document.getElementById('note').value = 'plant in May'; window.kept = true")
    const loads = web.loads['/garden']
    const kept = (): Promise<string> => inPage("window.kept + ' ' + document.getElementById('note').value")

    await page.getByTestId(`tab-${other}`).click()
    await expect(page.getByTestId(`browser-page-${tab}`)).toBeHidden()
    await page.getByTestId(`tab-${tab}`).click()
    expect(await kept()).toBe('true plant in May')

    await page.getByTestId(`project-${beta}`).click()
    await expect(page.getByTestId(`browser-page-${tab}`)).toBeHidden()
    await page.getByTestId(`project-${alpha}`).click()
    expect(await kept()).toBe('true plant in May')

    // The strip's order and the tab's project change without moving the page's element.
    await page.evaluate(
      ([p, a, b]) => window.__pomadeStores.useTabsStore.getState().reorderTab(p, a, b, true),
      [alpha, tab, other]
    )
    await page.evaluate(
      ([from, t, to]) => window.__pomadeStores.useTabsStore.getState().moveTabToProject(from, t, to),
      [alpha, tab, beta]
    )
    await page.getByTestId(`project-${beta}`).click()
    await expect(page.getByTestId(`browser-page-${tab}`)).toBeVisible()
    expect(await kept()).toBe('true plant in May')
    await page.evaluate(
      ([from, t, to]) => window.__pomadeStores.useTabsStore.getState().moveTabToProject(from, t, to),
      [beta, tab, alpha]
    )
    await page.getByTestId(`project-${alpha}`).click()
    await page.getByTestId(`tab-${tab}`).click()
    expect(await kept()).toBe('true plant in May')
    expect(web.loads['/garden']).toBe(loads)
    await page.evaluate(([p, t]) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t), [alpha, other])
  })

  test("Pomade's shortcuts work while a page that keeps every key has focus", async () => {
    await goTo(page, web.url('/greedy'))
    await expect.poll(() => title()).toBe('Greedy page')
    await focusPage()
    await expect(addressField(page)).not.toBeFocused()

    // Cmd+L: the address field.
    await pressInPage(app, page, tab, 'L', ['meta'])
    await expect(addressField(page)).toBeFocused()
    expect(await addressField(page).evaluate((el: HTMLInputElement) => el.selectionEnd! - el.selectionStart!)).toBe(
      web.url('/greedy').length
    )

    // Cmd+Shift+B: the side panel, as main takes it in the window.
    const collapsed = (): Promise<boolean> =>
      page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().layout.fileTreeCollapsed)
    const before = await collapsed()
    await pressInPage(app, page, tab, 'B', ['meta', 'shift'])
    await expect.poll(collapsed).toBe(!before)
    await pressInPage(app, page, tab, 'B', ['meta', 'shift'])
    await expect.poll(collapsed).toBe(before)

    // Cmd+Shift+H: one of Pomade's window-level shortcuts (no document is open: it says so).
    await pressInPage(app, page, tab, 'H', ['meta', 'shift'])
    await expect(page.getByText('Open a saved document to see its history')).toBeVisible()

    // The page got none of them.
    expect(await inPage('gotKeys.join()')).toBe('')

    // Cmd+W and Cmd+Shift+T: the application menu's.
    await pressInPage(app, page, tab, 'W', ['meta'])
    await expect.poll(async () => (await tabsOf(page, alpha)).some((t) => t.id === tab)).toBe(false)
  })

  test('Reopen closed tab brings the browser tab back on its page', async () => {
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('menu-reopen-closed-tab')!.click())
    await expect.poll(async () => (await tabsOf(page, alpha)).some((t) => t.id === tab)).toBe(true)
    await expect.poll(() => title()).toBe('Greedy page')
    // A chord Pomade has no use for is the page's.
    await focusPage()
    await pressInPage(app, page, tab, 'K', ['meta'])
    await expect.poll(() => inPage('gotKeys.join()')).toBe('KeyK')
  })

  test("the application menu's Reload reloads the focused page, not Pomade", async () => {
    await goTo(page, web.url('/garden'))
    await expect.poll(() => title()).toBe('Garden Almanac')
    await page.evaluate(() => {
      ;(window as unknown as { sameWindow?: boolean }).sameWindow = true
    })
    await focusPage()
    let loads = web.loads['/garden']
    await menuReload()
    await expect.poll(() => web.loads['/garden']).toBe(loads + 1)
    // A reloaded page keeps its icon on the tab.
    await expect(page.getByTestId('browser-reload').locator('visible=true')).toBeVisible()
    await expectQuiet(() => expect(page.getByTestId(`page-icon-${tab}`)).toBeVisible(), 500)
    // With the address field focused it is still the page.
    await addressField(page).focus()
    loads = web.loads['/garden']
    await menuReload()
    await expect.poll(() => web.loads['/garden']).toBe(loads + 1)
    await expectQuiet(async () => {
      expect(await page.evaluate(() => (window as unknown as { sameWindow?: boolean }).sameWindow)).toBe(true)
    }, 500)
  })

  test('⋯ draws over the page and copies the address', async () => {
    await page.getByTestId('browser-more').locator('visible=true').click()
    const item = page.getByTestId('browser-copy-address')
    await expect(item).toBeVisible()
    const box = present(await item.boundingBox(), 'the menu item')
    const pageBox = present(await page.getByTestId(`browser-page-${tab}`).boundingBox(), 'the page')
    expect(box.y).toBeGreaterThanOrEqual(pageBox.y)
    // What is under the pointer there is the menu, not the page.
    expect(
      await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest('[data-testid]')?.getAttribute('data-testid'),
        [box.x + box.width / 2, box.y + box.height / 2]
      )
    ).toBe('browser-copy-address')
    await saveShot(SHOTS, page, '03-menu-over-page')
    await item.click()
    expect(await page.evaluate(() => window.pomade.app.clipboardRead())).toBe(web.url('/garden'))
  })

  test('Stop ends a page that keeps loading', async () => {
    await goTo(page, web.url('/slow'))
    const stop = page.getByTestId('browser-stop').locator('visible=true')
    await expect(stop).toBeVisible()
    await expect.poll(() => title()).toBe('Slow page')
    await saveShot(SHOTS, page, '04-loading')
    await stop.click()
    await expect(page.getByTestId('browser-reload').locator('visible=true')).toBeVisible()
    await expect(page.getByTestId('browser-failure')).toHaveCount(0)
  })

  test('a stopped server says so; Retry works once it runs', async () => {
    await web.stop()
    await goTo(page, web.url('/garden'))
    const failure = page.getByTestId('browser-failure')
    await expect(failure).toContainText(`Nothing is running at ${web.host}`)
    await expect(addressField(page)).toHaveValue(web.url('/garden'))
    expect(await title()).toBe(web.host)
    await saveShot(SHOTS, page, '05-cannot-load')
    await page.getByTestId('browser-retry').click()
    await expect(failure).toContainText(`Nothing is running at ${web.host}`)
    await web.start()
    await page.getByTestId('browser-retry').click()
    await expect.poll(() => title()).toBe('Garden Almanac')
    await expect(failure).toHaveCount(0)
  })

  test('after a restart the tab is back on its page, and a sign-in is there in another project', async () => {
    await goTo(page, web.url('/signed-in'))
    await expect.poll(() => title()).toBe('Signed in')
    await expect
      .poll(async () => (await tabsOf(page, alpha)).find((t) => t.id === tab)?.url)
      .toBe(web.url('/signed-in'))
    ;({ app, page } = await relaunchApp(app, fixture))
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    await expect(page.getByTestId(`browser-page-${tab}`)).toBeVisible()
    await expect(addressField(page)).toHaveValue(web.url('/signed-in'))
    await expect.poll(() => title()).toBe('Signed in')

    await page.getByTestId(`project-${beta}`).click()
    const inBeta = await newBrowserTab(page, beta)
    await goTo(page, web.url('/beds'))
    await expect.poll(async () => (await tabsOf(page, beta)).find((t) => t.id === inBeta)?.title).toBe('Beds')
    expect(web.cookies['/beds']).toContain('account=nora')
  })
})
