// modules: browser, tabs, core, editor
// T-370 e2e — a page's tools: find on page, zoom (the page's, never the window's), the developer tools,
// the right-click menu on a selection, a link, an image and a field, and a website's source. The website
// is a local one (fixtures/web-server.ts). Chromium opens the developer tools in a solid window that takes
// the front; here they load with no window (`toolsWithoutWindow`), so a run leaves the screen alone.

import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { MENU_WORD_MS } from 'pomade-kit/page-comments'

import { firstAppWindow, launchApp, relaunchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { addressField, browserTab, closePageMenu, goTo, guestId, newBrowserTab, rightClickInPage, runInPage } from './fixtures/browser-pages'
import { saveShot, shotsDir } from './fixtures/shots'
import { expectQuiet } from './fixtures/timing'
import { activeIdOf, tabsOf } from './fixtures/stores'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const REPORT = 'Projects/alpha/yield.html'

const ALMANAC = `<!doctype html><title>Almanac</title><style>
  body { margin: 0; font: 16px Georgia } body > * { position: absolute; left: 40px; margin: 0 }
</style><h1 id="head" style="top: 20px">Corn, corn and more CORN</h1>
<p id="text" style="top: 100px">Plant the beans late.</p>
<a id="link" style="top: 150px" href="/beds">Beds</a>
<a id="mail" style="top: 190px" href="mailto:nora@example.com">Write to us</a>
<a id="local" style="top: 230px" href="file:///etc/hosts">A local file</a>
<img id="image" style="top: 270px; width: 40px; height: 40px" src="/icon.png" alt="">
<input id="note" style="top: 340px" value="sow in May">
<script>document.title = 'Almanac ran'; addEventListener('contextmenu', (e) => (window.menuAt = e.timeStamp), true)</script>`

test.describe('T-370 page tools', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let alpha: string
  const web = new WebServer()
  let tab: string

  const visible = (id: string) => page.getByTestId(id).locator('visible=true')
  const inPage = <T,>(script: string, tabId = tab): Promise<T> => runInPage<T>(app, page, tabId, script)
  const title = async (tabId = tab): Promise<string | undefined> => (await browserTab(page, alpha, tabId))?.title
  const menuClick = (id: string): Promise<void> =>
    app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.click(), id)
  const pageZoom = async (tabId = tab): Promise<number> => {
    const id = await guestId(page, tabId)
    return app.evaluate(({ webContents }, id) => Math.round(webContents.fromId(id)!.getZoomFactor() * 100), id)
  }
  const windowZoom = (): Promise<number> =>
    page.evaluate(() => Math.round(window.pomade.browser.windowZoom() * 100))
  /** Main has heard where keyboard focus is: the window tells it a task after focus moves. */
  const focusTold = (): Promise<unknown> =>
    page.evaluate(() => new Promise((done) => setTimeout(done, 0)).then(() => window.pomade.browser.favicon('')))
  const focusPage = async (): Promise<void> => {
    await page.getByTestId(`browser-page-${tab}`).focus()
    await expect.poll(() => inPage<boolean>('document.hasFocus()')).toBe(true)
    await focusTold()
  }
  const focusOutside = async (): Promise<void> => {
    // A page given focus a moment ago answers from its own process, which would take the focus back.
    await focusTold()
    await inPage('0')
    await page.getByTestId(`project-${alpha}`).focus()
    await focusTold()
    await expect(page.getByTestId(`project-${alpha}`)).toBeFocused()
  }
  const rightClick = (selector: string, tabId = tab): Promise<string[]> => rightClickInPage(app, page, tabId, selector)
  const closeMenu = (): Promise<void> => closePageMenu(page)
  /** Whether the page's developer tools are open, and the element they show as selected. */
  const devTools = async (tabId = tab): Promise<string | null> => {
    const id = await guestId(page, tabId)
    return app.evaluate(async ({ webContents }, id) => {
      const page = webContents.fromId(id)!
      const tools = page.devToolsWebContents
      if (!tools || !page.isDevToolsOpened()) return null
      return (await tools.executeJavaScript(`(() => {
        const found = []
        const walk = (n) => {
          if (n.classList?.contains('selected') && n.tagName === 'LI') found.push(n.textContent)
          if (n.shadowRoot) walk(n.shadowRoot)
          for (const c of n.children ?? []) walk(c)
        }
        if (document.body) walk(document.body)
        return found.join(' ').replaceAll('\\u200b', '')
      })()`)) as string
    }, id)
  }

  /** From now on, the developer tools of every page load in web contents that no window shows. Electron
   *  neither closes such tools nor calls them open, and its Inspect does not open them: done here. The view
   *  is held as long as its tools live: Electron ends the web contents of a view that is garbage-collected. */
  const toolsWithoutWindow = (): Promise<void> =>
    app.evaluate(({ app, WebContentsView }) => {
      const views = new Set<Electron.WebContentsView>()
      app.on('web-contents-created', (_event, page) => {
        if (page.getType() !== 'webview') return
        let tools: Electron.WebContents | null = null
        const open = page.openDevTools.bind(page)
        const inspect = page.inspectElement.bind(page)
        page.isDevToolsOpened = () => tools !== null
        page.openDevTools = () => {
          if (tools) return
          const view = new WebContentsView()
          views.add(view)
          tools = view.webContents
          tools.once('destroyed', () => {
            views.delete(view)
            tools = null
          })
          page.setDevToolsWebContents(tools)
          open()
        }
        page.closeDevTools = () => tools?.close()
        page.toggleDevTools = () => (tools ? page.closeDevTools() : page.openDevTools())
        page.inspectElement = (x, y) => {
          page.openDevTools()
          inspect(x, y)
        }
      })
    })

  test.beforeAll(async () => {
    await web.start()
    web.extra['/almanac'] = { body: ALMANAC }
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    await fs.writeFile(join(fixture.workspaceRoot, 'Projects/alpha/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="#24573f"/></svg>')
    await fs.writeFile(join(fixture.workspaceRoot, 'Projects/alpha/late.html'), '<!doctype html><title>Late</title><h1>Late beds</h1>')
    await fs.writeFile(
      join(fixture.workspaceRoot, REPORT),
      '<!doctype html><title>Yield</title><h1>Yield</h1><p>Beans, beans.</p><p><a id="late" href="late.html">Late</a></p><img id="logo" src="logo.svg" alt="">'
    )
    app = await launchApp(fixture)
    await toolsWithoutWindow()
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    tab = await newBrowserTab(page, alpha)
    await goTo(page, web.url('/almanac'))
    await expect.poll(() => title()).toBe('Almanac ran')
  })

  test.afterAll(async () => {
    await app?.close()
    await web.stop()
    await fixture?.cleanup()
  })

  test('Find in Document finds on the page, steps through the matches and closes', async () => {
    const count = page.getByTestId('find-count')
    await focusPage()
    await menuClick('menu-editor-find')
    await expect(visible('find-input')).toBeFocused()
    await visible('find-input').fill('corn')
    await expect(count).toHaveText('1 of 3')
    await page.keyboard.press('Enter')
    await expect(count).toHaveText('2 of 3')
    await page.keyboard.press('Shift+Enter')
    await expect(count).toHaveText('1 of 3')
    await saveShot(SHOTS, page, '01-find')
    await visible('find-case').click()
    await expect(count).toHaveText(/of 1$/)
    await visible('find-case').click()
    await visible('find-input').fill('turnip')
    await expect(count).toHaveText('No results')
    await visible('find-input').fill('')
    await expect(count).toHaveText('')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('find-panel')).toHaveCount(0)
    await expect.poll(() => inPage<boolean>('document.hasFocus()')).toBe(true)
  })

  test('⋯ opens find with the text selected on the page', async () => {
    await inPage("getSelection().selectAllChildren(document.getElementById('text'))")
    await visible('browser-more').click()
    await page.getByTestId('browser-find').click()
    await expect(visible('find-input')).toHaveValue('Plant the beans late.')
    await expect(visible('find-input')).toBeFocused()
    await expect(visible('find-count')).toHaveText('1 of 1')
    await page.keyboard.press('Escape')
    await inPage('getSelection().removeAllRanges()')
  })

  test("the zoom menu items zoom the focused page, and Pomade's window otherwise", async () => {
    await focusPage()
    await menuClick('menu-zoom-in')
    await expect.poll(() => pageZoom()).toBe(110)
    await menuClick('menu-zoom-in')
    await expect.poll(() => pageZoom()).toBe(125)
    expect(await windowZoom()).toBe(100)

    // ⋯ shows the zoom, and stays open while it changes.
    await visible('browser-more').click()
    await expect(page.getByTestId('browser-zoom-reset')).toContainText('Reset zoom (125%)')
    await page.getByTestId('browser-zoom-in').click()
    await expect(page.getByTestId('browser-zoom-reset')).toContainText('Reset zoom (150%)')
    await page.getByTestId('browser-zoom-out').click()
    await expect(page.getByTestId('browser-zoom-reset')).toContainText('Reset zoom (125%)')
    await saveShot(SHOTS, page, '02-more-menu')
    // The menu has the keyboard, and gives it back to the page.
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('browser-more-menu')).toHaveCount(0)
    await expect(page.getByTestId(`browser-page-${tab}`)).toBeFocused()

    // The window's own zoom leaves the page's alone.
    await focusOutside()
    await menuClick('menu-zoom-in')
    await expect.poll(windowZoom).toBe(110)
    expect(await pageZoom()).toBe(125)
  })

  test('the menu opens under the pointer with the page and the window both zoomed', async () => {
    expect(await rightClick('#link')).toContain('Open link in new tab')
    await closeMenu()
    await focusOutside()
    await menuClick('menu-zoom-reset')
    await expect.poll(windowZoom).toBe(100)
    expect(await pageZoom()).toBe(125)
  })

  test('a page opened at once on its address takes the keyboard from the page before it', async () => {
    await focusPage()
    const ids = ['link-1', 'link-2', 'link-3']
    for (const id of ids) {
      await page.evaluate(
        ([projectId, id, url]) =>
          window.__pomadeStores.useTabsStore.getState().openTab({ id, projectId, kind: 'browser', url, title: '' }),
        [alpha, id, web.url('/beds')]
      )
      await expect.poll(() => title(id)).toBe('Beds')
      await expect(page.getByTestId(`browser-page-${id}`)).toBeFocused()
    }
    for (const id of ids) {
      await page.evaluate(([p, t]) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t), [alpha, id])
    }
    await page.getByTestId(`tab-${tab}`).click()
  })

  test('two tabs of one site share its zoom; another site has its own', async () => {
    const other = await newBrowserTab(page, alpha)
    await goTo(page, web.url('/beds'))
    await expect.poll(() => title(other)).toBe('Beds')
    expect(await pageZoom(other)).toBe(125)
    await goTo(page, `http://127.0.0.1:${web.port}/beds`)
    // The local website listens on localhost's first address only, which may not be this one.
    await expect(addressField(page)).toHaveValue(/127\.0\.0\.1/)
    await visible('browser-close').click()
    await expect.poll(() => activeIdOf(page, alpha)).toBe(tab)
    await focusPage()
    await menuClick('menu-zoom-reset')
    await expect.poll(() => pageZoom()).toBe(100)
  })

  test('the right-click menu: a selection, a link, an image, a field', async () => {
    expect(await rightClick('#image')).toEqual(['Save image…', 'View page source', 'Inspect'])
    await closeMenu()

    // A link no page leads to is no link here.
    await rightClick('#mail')
    await expect(page.getByTestId('page-menu-open-link')).toHaveCount(0)
    await closeMenu()
    await rightClick('#local')
    await expect(page.getByTestId('page-menu-open-link')).toHaveCount(0)
    await closeMenu()

    // The edit commands act in the page; the system clipboard stays out of the test.
    const id = await guestId(page, tab)
    await app.evaluate(({ webContents }, id) => {
      const wc = webContents.fromId(id)!
      const asked: string[] = []
      Object.assign(globalThis, { pageEdits: asked })
      for (const name of ['cut', 'copy', 'paste'] as const) wc[name] = () => void asked.push(name)
    }, id)
    await inPage("document.getElementById('note').focus(); document.getElementById('note').select()")
    expect(await rightClick('#note')).toEqual(['Cut', 'Copy', 'Paste', 'Copy for agent', 'New agent chat', 'View page source', 'Inspect'])
    await page.getByTestId('page-menu-cut').click()
    // Chromium offers Paste only when the Mac's clipboard, which the test leaves alone, holds something.
    const canPaste = await app.evaluate(async ({ clipboard }) => (await clipboard.read()).some((item) => item.types.length > 0))
    await rightClick('#note')
    await expect(page.getByTestId('page-menu-paste')).toBeEnabled({ enabled: canPaste })
    await closeMenu()

    // Made once the time of the menus above for the word macOS selects is over, a selection is the person's in any case:
    // it reaches Pomade, the button beside it says so, and the menu has Comment.
    await expect.poll(() => inPage<number>('performance.now() - menuAt')).toBeGreaterThan(MENU_WORD_MS)
    await inPage("getSelection().selectAllChildren(document.getElementById('text'))")
    await expect(page.getByTestId('comment-selection')).toBeVisible()
    expect(await rightClick('#text')).toEqual(['Copy', 'Comment', 'Copy for agent', 'New agent chat', 'View page source', 'Inspect'])
    await saveShot(SHOTS, page, '03-menu-selection')
    await page.getByTestId('page-menu-copy').click()
    await expect
      .poll(() => app.evaluate(() => (globalThis as unknown as { pageEdits: string[] }).pageEdits.join()))
      .toBe('cut,copy')
    await expect(page.getByTestId(`browser-page-${tab}`)).toBeFocused()
  })

  test('a link opens in a new tab behind the page; its address is copied', async () => {
    // The text selected above is the page's selection Pomade knows; macOS selects the link's word as this menu opens,
    // and the page tells of that a moment later. The menu is settled as it opens, without Comment: its items never
    // move under the pointer. The window covers the page's wait before it tells, and the way to Pomade.
    expect(await rightClick('#link')).not.toContain('Comment')
    const shown = (): Promise<(string | null)[]> =>
      page.getByTestId('page-menu').evaluate((menu) => [...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.getAttribute('data-testid')))
    const items = await shown()
    await expectQuiet(async () => expect(await shown()).toEqual(items), 1000)
    await saveShot(SHOTS, page, '04-menu-link')
    await page.getByTestId('page-menu-copy-link').click()
    expect(await page.evaluate(() => window.pomade.app.clipboardRead())).toBe(web.url('/beds'))
    await rightClick('#link')
    await page.getByTestId('page-menu-open-link').click()
    await expect.poll(async () => (await tabsOf(page, alpha)).map((t) => t.title)).toContain('Beds')
    expect(await activeIdOf(page, alpha)).toBe(tab)
    const beds = present((await tabsOf(page, alpha)).find((t) => t.title === 'Beds'), 'the Beds tab')
    await page.evaluate(([p, t]) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t), [alpha, beds.id])
  })

  /** Save the image `selector` of tab `tabId` through the Save window (stubbed): the name it suggests and the size of
   *  the file that lands. */
  const savedImage = async (selector: string, tabId: string): Promise<{ name: string; bytes: number }> => {
    const folder = await fs.mkdtemp(join(tmpdir(), 'pomade-image-'))
    const target = join(folder, 'saved')
    try {
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = ((...args: unknown[]) => {
          const { defaultPath } = args[args.length - 1] as { defaultPath: string }
          Object.assign(globalThis, { suggested: defaultPath })
          return Promise.resolve({ canceled: false, filePath })
        }) as typeof dialog.showSaveDialog
      }, target)
      await rightClick(selector, tabId)
      await page.getByTestId('page-menu-save-image').click()
      const size = (): Promise<number> => fs.stat(target).then((st) => st.size, () => 0)
      await expect.poll(size).toBeGreaterThan(0)
      const suggested = await app.evaluate(() => (globalThis as unknown as { suggested: string }).suggested)
      return { name: basename(suggested), bytes: await size() }
    } finally {
      await fs.rm(folder, { recursive: true, force: true })
    }
  }

  test('Save image downloads it through the page', async () => {
    expect(await savedImage('#image', tab)).toEqual({ name: 'icon.png', bytes: expect.any(Number) })
  })

  test("View page source shows a website's text in a tab where nothing runs", async () => {
    await rightClick('#text')
    await page.getByTestId('page-menu-source').click()
    await expect.poll(() => activeIdOf(page, alpha)).not.toBe(tab)
    const source = present(await activeIdOf(page, alpha), 'the source tab')
    const address = `view-source:${web.url('/almanac')}`
    await expect(addressField(page)).toHaveValue(address)
    await expect.poll(async () => (await browserTab(page, alpha, source))?.url).toBe(address)
    expect(await title(source)).toBe(`Source: ${web.host}/almanac`)
    // A page opened at once has the keyboard, as Pomade sees it too.
    await expect(page.getByTestId(`browser-page-${source}`)).toBeFocused()
    // The page's script would have named the tab. Its text is there to find.
    await menuClick('menu-editor-find')
    await visible('find-input').fill("document.title = 'Almanac ran'")
    await expect(visible('find-count')).toHaveText('1 of 1')
    await page.keyboard.press('Escape')
    await saveShot(SHOTS, page, '05-page-source')
    // A page cannot open a source itself.
    const before = (await tabsOf(page, alpha)).length
    await inPage(`window.open(${JSON.stringify(address)}); location.href = ${JSON.stringify(address)}`)
    expect(await inPage<string>('location.href')).toBe(web.url('/almanac'))
    expect(await tabsOf(page, alpha)).toHaveLength(before)
    // Enter in the address field stays on the source.
    const loads = web.loads['/almanac']
    await addressField(page).press('Enter')
    await expect.poll(() => web.loads['/almanac']).toBe(loads + 1)
    await expect(visible('browser-reload')).toBeVisible()
    expect((await browserTab(page, alpha, source))?.url).toBe(address)
  })

  test('the source tab comes back after a restart, with the zoom of its site', async () => {
    const source = present(await activeIdOf(page, alpha), 'the source tab')
    await page.getByTestId(`browser-page-${source}`).focus()
    await focusTold()
    await menuClick('menu-zoom-out')
    await expect.poll(() => pageZoom(source)).toBe(90)
    ;({ app, page } = await relaunchApp(app, fixture))
    await toolsWithoutWindow()
    await expect(addressField(page)).toHaveValue(`view-source:${web.url('/almanac')}`)
    await expect.poll(() => pageZoom(source).catch(() => 0)).toBe(90)
    await menuClick('menu-editor-find')
    await visible('find-input').fill('Plant the beans')
    await expect(visible('find-count')).toHaveText('1 of 1')
    await page.keyboard.press('Escape')

    // A source that cannot load stays a source.
    await web.stop()
    await visible('browser-reload').click()
    await expect(visible('browser-failure')).toContainText(`Nothing is running at ${web.host}`)
    await expect(addressField(page)).toHaveValue(`view-source:${web.url('/almanac')}`)
    await web.start()
    await visible('browser-retry').click()
    await expect(page.getByTestId('browser-failure')).toHaveCount(0)
    await expect(addressField(page)).toHaveValue(`view-source:${web.url('/almanac')}`)
    await visible('browser-close').click()
    await page.getByTestId(`tab-${tab}`).click()
    await expect.poll(() => title()).toBe('Almanac ran')
    await focusPage()
    await menuClick('menu-zoom-reset')
    await expect.poll(() => pageZoom()).toBe(100)
  })

  test('the developer tools open and close with the button and the menu item; Inspect selects the element', async () => {
    const button = visible('browser-devtools')
    await expect(button).toHaveAttribute('aria-pressed', 'false')
    await rightClick('#text')
    await page.getByTestId('page-menu-inspect').click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => devTools(), { timeout: 15_000 }).toContain('id="text"')
    await button.click()
    await expect.poll(() => devTools()).toBeNull()
    await expect(button).toHaveAttribute('aria-pressed', 'false')
    await page.getByTestId(`browser-page-${tab}`).focus()
    await focusTold()
    await menuClick('menu-toggle-devtools')
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await saveShot(SHOTS, page, '06-devtools-open')
  })

  test('the developer tools close with the tab', async () => {
    const tools = (): Promise<number> =>
      app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => w.getURL().startsWith('devtools://')).length)
    await expect.poll(tools).toBe(1)
    await visible('browser-close').click()
    await expect.poll(tools).toBe(0)
  })

  test('a local page has the same tools; its source is its Raw view', async () => {
    await page.getByTestId(`tree-node-${REPORT}`).click()
    await expect.poll(async () => (await tabsOf(page, alpha)).some((t) => t.title === 'yield.html')).toBe(true)
    tab = present(await activeIdOf(page, alpha), "the report's tab")
    await expect.poll(() => inPage<string>('document.title').catch(() => '')).toBe('Yield')
    await focusPage()
    await menuClick('menu-editor-find')
    await visible('find-input').fill('beans')
    await expect(visible('find-count')).toHaveText('1 of 2')
    await expect(page.getByTestId('find-panel')).toHaveCount(1)
    await page.keyboard.press('Escape')

    expect(await savedImage('#logo', tab)).toEqual({ name: 'logo.svg', bytes: expect.any(Number) })
    await rightClick('#late')
    await page.getByTestId('page-menu-open-link').click()
    await expect.poll(async () => (await tabsOf(page, alpha)).map((t) => t.title)).toContain('late.html')
    expect(await activeIdOf(page, alpha)).toBe(tab)

    await rightClick('h1')
    await page.getByTestId('page-menu-source').click()
    await expect(visible('mode-toggle')).toHaveAttribute('data-mode', 'raw')
    // Find on the page did not open the Editor's own behind it.
    await expect(page.locator('.cm-content').locator('visible=true')).toBeVisible()
    await expect(page.locator('.cm-search')).toHaveCount(0)
    expect(await activeIdOf(page, alpha)).toBe(tab)
  })
})
