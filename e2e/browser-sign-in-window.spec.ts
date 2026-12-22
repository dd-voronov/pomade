// modules: browser, tabs, core
// T-372 e2e — a window of its own for a page that needs its opener: a sign-in completes and the page
// that opened it is signed in; the window has every page's lock, shows its address in its title, loads
// no local page, needs a click and closes with the site, with Cmd+W and with its tab. Ordinary
// new-window requests still open a browser tab.
// The site and its sign-in are local websites (fixtures/web-server.ts).

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { browserTab, clickInPage, goTo, guestId, newBrowserTab, runInPage } from './fixtures/browser-pages'
import { activeIdOf, tabsOf } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

test.describe('T-372 sign-in windows', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let alpha: string
  const web = new WebServer()
  const provider = new WebServer()
  let tab: string

  test.beforeAll(async () => {
    await provider.start()
    provider.extra['/sign-in'] = {
      body: `<!doctype html><title>Garden Almanac — https://bank.example</title><h1>Sign in</h1><script>
        function done() { document.cookie = 'provider=nora; path=/'; opener.postMessage({ user: 'Nora' }, '*'); window.close() }
      </script>`
    }
    web.extra['/login'] = {
      body: `<!doctype html><title>Login</title><p id="who">Nobody</p>
        <button id="in" onclick="w = window.open('${provider.url('/sign-in?state=1')}', 'login', 'width=480,height=600')">Sign in with…</button>
        <button id="blank" onclick="w = window.open(''); w.location = '${provider.url('/sign-in')}'">Later</button>
        <button id="plain" onclick="window.open('/beds')">Beds</button>
        <button id="own" onclick="window.open('/beds', 'x', 'noopener,width=300')">Beds alone</button>
        <button id="twice" onclick="for (const n of ['one', 'two']) window.open('${provider.url('/sign-in')}', n, 'width=300')">Two</button>
        <script>addEventListener('message', (e) => { who.textContent = 'Signed in as ' + e.data.user })</script>`
    }
    await web.start()
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    // Playwright answers the dialogs of every page it sees by itself, unless somebody listens.
    app.context().on('dialog', () => undefined)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    tab = await newBrowserTab(page, alpha)
    await goTo(page, web.url('/login'))
    await expect.poll(async () => (await browserTab(page, alpha, tab))?.title).toBe('Login')
  })

  test.afterAll(async () => {
    await app?.close()
    await web.stop()
    await provider.stop()
    await fixture?.cleanup()
  })

  const press = (id: string): Promise<void> => clickInPage(app, page, tab, `#${id}`)
  /** The titles of the windows pages have of their own. */
  const windows = (): Promise<string[]> =>
    app.evaluate(({ BaseWindow, BrowserWindow }) => {
      const own = new Set(BrowserWindow.getAllWindows().map((w) => w.id))
      return BaseWindow.getAllWindows().filter((w) => !own.has(w.id)).map((w) => w.getTitle())
    })
  /** Run `script` in the one such page, as a user's gesture; null while the window has no page yet. */
  const inWindow = (script: string): Promise<unknown> =>
    app.evaluate(({ webContents }, script) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'window' && /^http|^about/.test(w.getURL()))
      return wc ? (wc.executeJavaScript(script, true) as Promise<unknown>) : null
    }, script)
  const tabCount = async (): Promise<number> => (await tabsOf(page, alpha)).length
  const signInTitle = (): string => provider.url('/sign-in')

  test('a sign-in completes in its own window, and the page that opened it is signed in', async () => {
    const tabs = await tabCount()
    await press('in')
    // The address, whatever the page calls itself; the window closes nothing and changes no tab.
    await expect.poll(windows).toEqual([signInTitle()])
    await expect.poll(() => inWindow('document.readyState + !!opener')).toBe('completetrue')
    expect(await windows()).toEqual([signInTitle()])
    expect(await tabCount()).toBe(tabs)
    expect(await activeIdOf(page, alpha)).toBe(tab)
    await inWindow('setTimeout(done); 1')
    await expect.poll(() => runInPage(app, page, tab, 'who.textContent')).toBe('Signed in as Nora')
    await expect.poll(windows).toEqual([])
    // One session with every tab.
    expect(await runInPage(app, page, tab, 'document.cookie')).toContain('provider=nora')
  })

  test('the window has every page’s lock, and is none of Pomade’s windows', async () => {
    await press('in')
    await expect.poll(windows).toEqual([signInTitle()])
    await expect.poll(() => inWindow('document.readyState')).toBe('complete')
    expect(await inWindow('[typeof window.pomade, typeof require, typeof process, typeof module].join()')).toBe(
      'undefined,undefined,undefined,undefined'
    )
    const lock = await app.evaluate(({ webContents, BrowserWindow, session }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'window' && w.getURL().startsWith('http'))!
      const prefs = (wc as unknown as { getLastWebPreferences(): Electron.WebPreferences }).getLastWebPreferences()
      return {
        sandbox: prefs.sandbox,
        node: prefs.nodeIntegration,
        isolated: prefs.contextIsolation,
        tag: prefs.webviewTag,
        preload: prefs.preload ?? null,
        session: wc.session === session.fromPartition('persist:browser'),
        pomades: BrowserWindow.getAllWindows().length
      }
    })
    expect(lock).toEqual({ sandbox: true, node: false, isolated: true, tag: false, preload: null, session: true, pomades: 1 })
    // A test instance's window never takes the keyboard (T-078), as Pomade's own.
    const focusable = await app.evaluate(({ BaseWindow, BrowserWindow }) => {
      const own = new Set(BrowserWindow.getAllWindows().map((w) => w.id))
      return BaseWindow.getAllWindows().filter((w) => !own.has(w.id)).map((w) => w.isFocusable())
    })
    expect(focusable).toEqual([false])
  })

  test('what it asks is a native alert on it, which names the site', async () => {
    await app.evaluate(() => {
      globalThis.__pomadeAlerts = { answers: ['OK', 'Allow'], shown: [] }
    })
    expect(await inWindow(`confirm('Remember this Mac?')`)).toBe(true)
    expect(await inWindow('Notification.requestPermission()')).toBe('granted')
    const shown = await app.evaluate(() => globalThis.__pomadeAlerts!.shown)
    expect(shown.map((a) => [a.message, a.detail, a.buttons.join()])).toEqual([
      [`${provider.host} says`, 'Remember this Mac?', 'OK,Cancel'],
      [`${provider.host} wants to show notifications.`, '', "Allow,Don't allow"]
    ])
  })

  test('it goes to web addresses only', async () => {
    const guest = await guestId(page, tab)
    const local = await page.evaluate((path) => window.pomade.browser.localPage(path), `${fixture.workspaceRoot}/x.html`)
    for (const address of [local, `file://${fixture.workspaceRoot}/welcome.md`, 'pomade-app://planner/']) {
      await app.evaluate(
        ({ webContents }, { guest, address }) => webContents.fromId(guest)!.executeJavaScript(`w.location = ${JSON.stringify(address)}; 1`, true).catch(() => 0),
        { guest, address }
      )
      await expectQuiet(async () => expect(await inWindow('location.href')).toBe(provider.url('/sign-in?state=1')), 300)
    }
    // Its title follows where it goes.
    await inWindow(`location.href = ${JSON.stringify(web.url('/seeds?token=1'))}; 1`)
    await expect.poll(windows).toEqual([web.url('/seeds')])
  })

  test('Cmd+W closes the window, not the tab behind it', async () => {
    const tabs = await tabCount()
    await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getType() === 'window' && w.getURL().startsWith('http'))!
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'W', modifiers: ['meta'] })
    })
    await expect.poll(windows).toEqual([])
    expect(await tabCount()).toBe(tabs)
  })

  test('a blank window the page sends on later keeps its opener too', async () => {
    await press('blank')
    await expect.poll(windows).toEqual([signInTitle()])
    await expect.poll(() => inWindow('document.readyState')).toBe('complete')
    await inWindow('setTimeout(done); 1')
    await expect.poll(windows).toEqual([])
  })

  test('an ordinary request opens a tab; one without its opener too', async () => {
    for (const id of ['plain', 'own']) {
      const tabs = await tabCount()
      await press(id)
      await expect.poll(tabCount).toBe(tabs + 1)
      expect(await windows()).toEqual([])
      const opened = (await activeIdOf(page, alpha))!
      await expect.poll(async () => (await browserTab(page, alpha, opened))?.url).toBe(web.url('/beds'))
      await page.getByTestId('browser-close').locator('visible=true').click()
      // Closing asks the page first.
      await expect.poll(tabCount).toBe(tabs)
      await page.getByTestId(`tab-${tab}`).click()
    }
  })

  test('one click opens one window; it closes with its tab', async () => {
    const tabs = await tabCount()
    await press('twice')
    await expect.poll(async () => (await windows()).length).toBe(1)
    await expect.poll(tabCount).toBe(tabs + 1)
    await page.getByTestId(`tab-${tab}`).click()
    await page.getByTestId('browser-close').locator('visible=true').click()
    await expect.poll(windows).toEqual([])
  })
})
