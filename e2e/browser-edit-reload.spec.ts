// modules: browser, editor, tabs, core
// T-367, T-377 e2e — an html file edited and seen: the Editor's unsaved text in Rendered, the dot and Cmd+S
// there, whatever leaves the file opening in a new tab while it has unsaved edits, and the one notice of the
// tab when its file or a file the page loaded changes on disk: the page and the text stay until Reload,
// which keeps the scroll position.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { addressField, goTo, guestId, newBrowserTab, pressInPage, runInPage } from './fixtures/browser-pages'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, tabsOf, type TabSnap } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const WS = '__workspace__'
const REPORT = 'reports/spring-yield.html'
const LATE = 'reports/late-beds.html'

test.describe('T-367 an html file edited and seen', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  const web = new WebServer()
  let tab: string

  const abs = (rel: string): string => join(fixture.workspaceRoot, rel)
  const visible = (id: string) => page.getByTestId(id).locator('visible=true')
  const mode = () => visible('mode-toggle')
  const inPage = <T>(script: string, tabId = tab): Promise<T> => runInPage<T>(app, page, tabId, script)
  const tabOf = async (id = tab): Promise<TabSnap | undefined> => (await tabsOf(page, WS)).find((t) => t.id === id)
  const active = async (): Promise<string> => present(await activeIdOf(page, WS), 'an active tab')
  const heading = (tabId = tab): Promise<string> => inPage("document.querySelector('h1')?.textContent ?? ''", tabId)
  const closeTab = (id: string): Promise<void> =>
    page.evaluate(([p, t]) => window.__pomadeStores.useTabsStore.getState().closeTab(p, t), [WS, id])
  const report = (title: string): string => `<!doctype html><title>Spring yield</title><link rel="stylesheet" href="report.css">
<h1>${title}</h1>
<p><a id="web" href="${web.url('/garden')}">The almanac</a> <a id="late" href="late-beds.html">Late beds</a> <a id="end-link" href="#end">End</a></p>
<div style="height: 3000px"></div><h2 id="end">End</h2>`

  /** Swap to Raw, make `title` the heading, swap back; nothing is saved. */
  const editTitle = async (title: string): Promise<void> => {
    await mode().click()
    await expect(mode()).toHaveText('Raw')
    await visible('editor-pane').locator('.cm-line', { hasText: '<h1>' }).click()
    await page.keyboard.press('Meta+ArrowLeft')
    await page.keyboard.press('Meta+Shift+ArrowRight')
    await page.keyboard.insertText(`<h1>${title}</h1>`) // typed, the Editor closes the tag itself
    await expect(visible('editor-pane').locator('.cm-content')).toContainText(`<h1>${title}</h1>`)
    await mode().click()
    await expect(mode()).toHaveText('Rendered')
  }
  /** What a new tab shows: its id, once the tab strip has it active. */
  const newTab = async (): Promise<string> => {
    await expect.poll(() => active()).not.toBe(tab)
    return active()
  }
  /** The report is still in its tab with its unsaved edits. */
  const keepsEdits = async (title: string): Promise<void> => {
    expect(await tabOf()).toMatchObject({ kind: 'doc', path: REPORT, dirty: true })
    expect(await heading()).toBe(title)
  }

  test.beforeAll(async () => {
    await web.start()
    fixture = await createFixtureWorkspace()
    await fs.mkdir(abs('reports'), { recursive: true })
    await fs.writeFile(abs(REPORT), report('Spring yield'))
    await fs.writeFile(abs('reports/report.css'), 'h1 { color: rgb(36, 87, 63) }')
    await fs.writeFile(abs(LATE), '<!doctype html><title>Late beds</title><h1>Late beds</h1>')
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await page.getByTestId('tree-node-reports').click()
    await page.getByTestId(`tree-node-${REPORT}`).click()
    await expect.poll(async () => (await tabsOf(page, WS)).some((t) => t.path === REPORT)).toBe(true)
    tab = await active()
    await expect.poll(() => heading()).toBe('Spring yield')
  })

  test.afterAll(async () => {
    await app?.close()
    await web.stop()
    await fixture?.cleanup()
  })

  test('Rendered shows unsaved edits where the page was scrolled to; Cmd+S in the page writes them', async () => {
    await inPage('scrollTo(0, 400)')
    await editTitle('Spring yield, draft')
    await expect.poll(() => heading()).toBe('Spring yield, draft')
    await expect.poll(() => inPage('scrollY')).toBe(400)
    expect((await tabOf())?.dirty).toBe(true)
    expect(await fs.readFile(abs(REPORT), 'utf8')).toBe(report('Spring yield'))
    await expect(page.getByTestId(`tab-${tab}`).getByLabel('unsaved')).toBeVisible()
    await inPage('scrollTo(0, 0)')
    await saveShot(SHOTS, page, '01-unsaved-in-rendered')

    await inPage('window.kept = 1')
    await pressInPage(app, page, tab, 's', ['meta'])
    await expect.poll(() => fs.readFile(abs(REPORT), 'utf8')).toBe(report('Spring yield, draft'))
    await expect.poll(async () => (await tabOf())?.dirty).toBe(false)
    // The page shows that text already: the save does not load it again.
    await expectQuiet(async () => expect(await inPage('window.kept')).toBe(1), 1200)
  })

  test('Cmd+S from the bar saves too; edits taken back in Raw leave the page', async () => {
    await editTitle('Two')
    await expect.poll(() => heading()).toBe('Two')
    await addressField(page).click()
    await page.keyboard.press('Meta+s')
    await expect.poll(() => fs.readFile(abs(REPORT), 'utf8')).toBe(report('Two'))
    await editTitle('Three')
    await expect.poll(() => heading()).toBe('Three')
    await editTitle('Two')
    await expect.poll(() => heading()).toBe('Two')
    expect((await tabOf())?.dirty).toBe(false)
  })

  const color = (): Promise<string> => inPage("getComputedStyle(document.querySelector('h1')).color")
  const css = (rgb: string): Promise<void> => fs.writeFile(abs('reports/report.css'), `h1 { color: ${rgb} }`)
  const notice = () => visible('editor-changed-outside')
  /** Everything the watchers and the page would have done by now; `kept` tells that the page did not load again. */
  const stays = (kept: number): Promise<void> =>
    expectQuiet(async () => expect(await inPage('window.kept')).toBe(kept), 1200)

  test('a rewritten stylesheet asks above the page; Reload keeps the scroll, Dismiss lasts until the next change', async () => {
    await inPage('scrollTo(0, 500); window.kept = 1')
    await css('rgb(200, 0, 0)')
    await expect(notice()).toContainText('This file changed on disk outside Pomade.')
    await stays(1)
    await inPage('scrollTo(0, 0)')
    await saveShot(SHOTS, page, '06-changed-above-the-page')
    await inPage('scrollTo(0, 500)')
    await visible('editor-reload').click()
    await expect.poll(color).toBe('rgb(200, 0, 0)')
    await expect.poll(() => inPage('scrollY')).toBe(500)
    await expect(notice()).toHaveCount(0)

    await inPage('window.kept = 2')
    await css('rgb(0, 90, 0)')
    // Raw has the same notice, and Dismiss there settles both views.
    await expect(notice()).toBeVisible()
    await mode().click()
    await expect(visible('editor-pane').locator('.cm-content')).toBeVisible()
    await expect(notice()).toBeVisible()
    await saveShot(SHOTS, page, '07-changed-in-raw')
    await visible('editor-dismiss-change').click()
    await expect(notice()).toHaveCount(0)
    await mode().click()
    await stays(2)
    await expect(notice()).toHaveCount(0)
    expect(await color()).toBe('rgb(200, 0, 0)')
    await css('rgb(0, 0, 90)')
    await expect(notice()).toBeVisible()
    await stays(2)
    await visible('browser-reload').click()
    await expect.poll(color).toBe('rgb(0, 0, 90)')
    await expect(notice()).toHaveCount(0)
  })

  test('a rewritten file: page and text stay until Reload in either view; Dismiss lasts until the next change', async () => {
    const text = () => visible('editor-pane').locator('.cm-content')
    await inPage('scrollTo(0, 500); window.kept = 3')
    // Replaced by rename, as agents write.
    await fs.writeFile(abs('reports/.new'), report('Rewritten'))
    await fs.rename(abs('reports/.new'), abs(REPORT))
    await expect(notice()).toBeVisible()
    await stays(3)
    await mode().click()
    await expect(text()).toContainText('<h1>Two</h1>')
    await visible('editor-reload').click()
    await expect(text()).toContainText('Rewritten')
    await expect(notice()).toHaveCount(0)
    await mode().click()
    await expect.poll(() => heading()).toBe('Rewritten')
    await expect.poll(() => inPage('scrollY')).toBe(500)
    await expect(notice()).toHaveCount(0)

    await inPage('window.kept = 4')
    await fs.writeFile(abs(REPORT), report('Again'))
    await visible('editor-dismiss-change').click()
    // A file beside it changes: that is no change of this one.
    await fs.writeFile(abs('reports/beside.txt'), 'x')
    await stays(4)
    await expect(notice()).toHaveCount(0)
    // The page's own reload shows what the tab holds, not what was dismissed.
    await inPage('location.reload()')
    await expect.poll(() => inPage('window.kept ?? 0')).toBe(0)
    await expect.poll(() => heading()).toBe('Rewritten')
    await mode().click()
    await expect(text()).toContainText('Rewritten')
    await expect(notice()).toHaveCount(0)
    await mode().click()
    await fs.writeFile(abs(REPORT), report('Once more'))
    await expect(notice()).toBeVisible()
    await visible('editor-reload').click()
    await expect.poll(() => heading()).toBe('Once more')
    await mode().click()
    await expect(text()).toContainText('Once more')
    await mode().click()

    // Cmd+R, the application menu's Reload, does the same with the page in focus.
    await page.getByTestId(`browser-page-${tab}`).focus()
    await fs.writeFile(abs(REPORT), report('By key'))
    await expect(notice()).toBeVisible()
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('menu-reload')!.click())
    await expect.poll(() => heading()).toBe('By key')
    await expect(notice()).toHaveCount(0)
    // Nothing changes: nothing is said.
    await inPage('window.kept = 5')
    await fs.utimes(abs(REPORT), new Date(), new Date())
    await stays(5)
    await expect(notice()).toHaveCount(0)
  })

  test('coming back to a page out of sight shows the notice, not the new page', async () => {
    await page.evaluate((p) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, 'welcome.md'), WS)
    const other = await newTab()
    await inPage('window.kept = 6')
    await css('rgb(0, 0, 200)')
    await fs.writeFile(abs(REPORT), report('While away'))
    await stays(6)
    await page.getByTestId(`tab-${tab}`).click()
    await expect(notice()).toBeVisible()
    await stays(6)
    await visible('editor-reload').click()
    await expect.poll(() => heading()).toBe('While away')
    await expect.poll(color).toBe('rgb(0, 0, 200)')
    await expect(notice()).toHaveCount(0)
    await closeTab(other)
  })

  test('a stylesheet saved in Pomade updates the page without a notice', async () => {
    await page.evaluate((p) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, 'reports/report.css'), WS)
    const other = await newTab()
    await visible('editor-pane').locator('.cm-content').click()
    await page.keyboard.press('Meta+a')
    await page.keyboard.insertText('h1 { color: rgb(7, 7, 7) }')
    await page.keyboard.press('Meta+s')
    await expect.poll(() => fs.readFile(abs('reports/report.css'), 'utf8')).toBe('h1 { color: rgb(7, 7, 7) }')
    await page.getByTestId(`tab-${tab}`).click()
    await expect.poll(color).toBe('rgb(7, 7, 7)')
    await expect(notice()).toHaveCount(0)
    await closeTab(other)
  })

  test('after Back from a website the page still follows its files', async () => {
    await inPage("document.getElementById('web').click()")
    await expect.poll(async () => (await tabOf())?.kind).toBe('browser')
    await visible('browser-back').click()
    await expect.poll(() => heading()).toBe('While away')
    await css('rgb(9, 9, 9)')
    await expect(notice()).toBeVisible()
    await visible('editor-reload').click()
    await expect.poll(color).toBe('rgb(9, 9, 9)')
  })

  test('with unsaved edits, links, Back and the address field open a new tab', async () => {
    await fs.writeFile(abs(REPORT), report('Rewritten'))
    await visible('browser-reload').click()
    await expect.poll(() => heading()).toBe('Rewritten')
    // Somewhere to go Back to.
    await inPage("document.getElementById('web').click()")
    await expect.poll(async () => (await tabOf())?.kind).toBe('browser')
    await goTo(page, abs(REPORT))
    await expect.poll(async () => (await tabOf())?.path).toBe(REPORT)
    await expect.poll(() => heading()).toBe('Rewritten')
    await editTitle('Kept')
    await expect.poll(() => heading()).toBe('Kept')

    const leads: [string, () => Promise<void>, Partial<TabSnap>][] = [
      ['a web link', () => inPage("document.getElementById('web').click()"), { kind: 'browser', url: web.url('/garden') }],
      ['a link to another page', () => inPage("document.getElementById('late').click()"), { kind: 'doc', path: LATE }],
      ['the page’s own way back', () => inPage('history.back()'), { kind: 'browser', url: web.url('/garden') }],
      ['Back', () => visible('browser-back').click(), { kind: 'browser', url: web.url('/garden') }],
      ['the address field', () => goTo(page, web.url('/beds')), { kind: 'browser', url: web.url('/beds') }]
    ]
    for (const [what, go, shows] of leads) {
      await go()
      const opened = await newTab()
      expect(await tabOf(opened), what).toMatchObject(shows)
      await keepsEdits('Kept')
      await closeTab(opened)
      await expect.poll(() => active()).toBe(tab)
    }

    await expect(page.getByText('spring-yield.html has unsaved edits, so this opens in a new tab.').first()).toBeVisible()
    await saveShot(SHOTS, page, '02-back-with-unsaved-edits')

    // A place in the file is not elsewhere.
    await inPage("document.getElementById('end-link').click()")
    await expect.poll(async () => (await tabOf())?.pageSuffix).toBe('#end')
    await visible('browser-back').click()
    await expect.poll(async () => (await tabOf())?.pageSuffix ?? '').toBe('')
    await keepsEdits('Kept')
    // Reload shows the edits again.
    await inPage('window.kept = 4')
    await visible('browser-reload').click()
    await expect.poll(() => inPage('window.kept ?? 0')).toBe(0)
    await expect.poll(() => heading()).toBe('Kept')
  })

  test('a page that goes elsewhere by itself stays on the unsaved edits and opens nothing', async () => {
    const count = (await tabsOf(page, WS)).length
    await visible('browser-reload').click()
    // As the page's own script: `inPage` would count as a click.
    const guest = await guestId(page, tab)
    await app.evaluate(
      async ({ webContents }, { guest, to }) => {
        const wc = webContents.fromId(guest)!
        while (wc.isLoading()) await new Promise((r) => setTimeout(r, 20))
        await wc.executeJavaScript(`void setTimeout(() => { location.href = ${JSON.stringify(to)} }, 0)`)
      },
      { guest, to: web.url('/garden') }
    )
    await expectQuiet(async () => {
      expect(await tabOf()).toMatchObject({ kind: 'doc', path: REPORT, dirty: true })
      expect(await tabsOf(page, WS)).toHaveLength(count)
    }, 1000)
    await keepsEdits('Kept')
  })

  test('a stylesheet rewritten under unsaved edits: Reload brings it and the edits stay', async () => {
    await inPage('window.kept = 7')
    await css('rgb(1, 2, 3)')
    await expect(notice()).toContainText('A file this page uses changed on disk outside Pomade.')
    await stays(7)
    await saveShot(SHOTS, page, '08-stylesheet-under-unsaved-edits')
    await visible('editor-reload').click()
    await expect.poll(color).toBe('rgb(1, 2, 3)')
    await keepsEdits('Kept')
    await expect(notice()).toHaveCount(0)
  })

  test('the file rewritten under unsaved edits: the page keeps them and says so', async () => {
    await fs.writeFile(abs(REPORT), report('Theirs'))
    await expect(visible('editor-changed-dirty')).toContainText('File changed since your edits.')
    await keepsEdits('Kept')
    const [bar, notice] = [await visible('browser-bar').boundingBox(), await visible('editor-changed-dirty').boundingBox()]
    expect(present(notice, 'the notice').y).toBe(present(bar, 'the bar').y + present(bar, 'the bar').height)
    await saveShot(SHOTS, page, '03-changed-under-unsaved-edits')
    // Save asks, over the page.
    await pressInPage(app, page, tab, 's', ['meta'])
    await expect(page.getByTestId('conflict-reload')).toBeVisible()
    await saveShot(SHOTS, page, '04-save-conflict')
    await page.getByTestId('conflict-reload').click()
    await expect.poll(() => heading()).toBe('Theirs')
    await expect.poll(async () => (await tabOf())?.dirty).toBe(false)
    await expect(page.getByTestId('editor-changed-dirty')).toHaveCount(0)
  })

  test('unsaved edits recovered after a crash show in the page', async () => {
    await editTitle('Before the crash')
    await expect.poll(() => heading()).toBe('Before the crash')
    await expect
      .poll(() => page.evaluate(([p, t]) => window.pomade.recovery.get(p, t).then((r) => r?.content ?? ''), [REPORT, tab]))
      .toContain('Before the crash')
    await page.reload()
    await expect.poll(() => heading()).toBe('Before the crash')
    await expect(visible('editor-recovered')).toBeVisible()
    await saveShot(SHOTS, page, '05-recovered')
    await page.getByTestId('editor-recovered-discard').click()
    await expect.poll(() => heading()).toBe('Theirs')
  })

  test('replacing the file with an earlier version from its tab updates the page without a notice', async () => {
    const shown = await heading()
    await mode().click()
    await visible('doc-history-toggle').click()
    const row = page.locator('[data-testid^="history-row-snapshot-"]').last()
    await expect(async () => {
      await row.click({ button: 'right', timeout: 2000 })
      await expect(page.getByTestId('history-menu-open-tab')).toBeVisible({ timeout: 2000 })
    }).toPass()
    await page.getByTestId('history-menu-open-tab').click()
    const version = await newTab()
    await visible('editor-pane').locator('.cm-content').click()
    await page.keyboard.press('Meta+s')
    await page.getByTestId('replace-version-ok').click()
    await expect.poll(() => fs.readFile(abs(REPORT), 'utf8')).not.toContain(`<h1>${shown}</h1>`)
    const title = present(/<h1>(.*)<\/h1>/.exec(await fs.readFile(abs(REPORT), 'utf8')), 'the heading')[1]
    await page.getByTestId(`tab-${tab}`).click()
    await visible('doc-history-toggle').click()
    await mode().click()
    await expect.poll(() => heading()).toBe(title)
    await expectQuiet(() => expect(notice()).toHaveCount(0), 1000)
    await closeTab(version)
  })

  test('a load of Pomade’s own never takes the page back from where the Owner sends it', async () => {
    const to = web.url('/held')
    web.extra['/held'] = {
      body: '<!doctype html><title>Held</title><h1>Held</h1>',
      headers: { 'cache-control': 'no-store' }
    }
    const path = 'reports/leaving.html'
    const file = `<!doctype html><title>Leaving</title><link rel="stylesheet" href="leaving.css"><h1>Leaving</h1><a id="held" href="${to}">Held</a>`
    await fs.writeFile(abs(path), file)
    await fs.writeFile(abs('reports/leaving.css'), 'h1 { top: 0 }')
    const toHeld = () => goTo(page, to)
    const toFile = () => goTo(page, abs(path))
    const back = () => visible('browser-back').click()
    let n = 0
    for (const [way, before, go] of [
      ['Back', [[toHeld, 'Held'], [toFile, 'Leaving']], back],
      ['Forward', [[toFile, 'Leaving'], [toHeld, 'Held'], [back, 'Leaving']], () => visible('browser-forward').click()],
      ['the address field', [[toFile, 'Leaving']], toHeld],
      ['a link', [[toFile, 'Leaving']], (own: string) => inPage("document.getElementById('held').click()", own)]
    ] as const) {
      const own = await newBrowserTab(page, WS)
      for (const [step, title] of before) {
        await step()
        await expect.poll(() => heading(own)).toBe(title)
      }
      let answer = (): void => {}
      web.waits['/held'] = new Promise((done) => (answer = done))
      const asked = web.arrived['/held']
      await go(own)
      await expect.poll(() => web.arrived['/held'], { message: way }).toBe(asked + 1)
      // Pomade's own save makes the page load again; so did the late text of an Editor.
      await page.evaluate((text) => window.pomade.fs.write('reports/leaving.css', text), `h1 { top: ${++n}px }`)
      // eslint-disable-next-line playwright/no-wait-for-timeout -- the save must have reached the page while it is on its way
      await page.waitForTimeout(700)
      web.waits['/held'] = undefined
      answer()
      await expect.poll(async () => (await tabOf(own))?.url, { message: way }).toBe(to)
      await expect.poll(() => heading(own), { message: way }).toBe('Held')
      await closeTab(own)
    }
    await page.getByTestId(`tab-${tab}`).click()
  })

  // The Editor asks for recovered edits last, after it found no file; held here, it is still opening.
  const holdEditor = (): Promise<void> =>
    app.evaluate(({ ipcMain }) => {
      const g = globalThis as unknown as { letOpen: () => void }
      ipcMain.removeHandler('recovery.get')
      const wait = new Promise<void>((done) => (g.letOpen = done))
      ipcMain.handle('recovery.get', () => wait.then(() => null))
    })
  const letEditorOpen = (): Promise<void> => app.evaluate(() => (globalThis as unknown as { letOpen: () => void }).letOpen())
  const nothing = (): Promise<void> => Promise.resolve()
  for (const [name, when, before, after] of [
    ['late-1', 'open', nothing, nothing],
    ['late-2', 'still opening', holdEditor, letEditorOpen]
  ] as const) {
    test(`a missing file that is there at Retry: the Editor, ${when} by then, holds it without a notice`, async () => {
      const path = `reports/${name}.html`
      await before()
      const own = await newBrowserTab(page, WS)
      await goTo(page, web.url('/garden'))
      await expect.poll(() => heading(own)).toBe('Garden Almanac')
      await goTo(page, abs(path))
      await expect(visible('browser-failure')).toContainText("Can't find")
      await expect.poll(async () => (await tabOf(own))?.path).toBe(path)
      await expectQuiet(() => expect(visible('browser-failure')).toBeVisible(), 300)
      await fs.writeFile(abs(path), '<h1>Here now</h1>')
      // Seen by every watcher, the page still says so until Retry.
      await expectQuiet(() => expect(visible('browser-failure')).toBeVisible(), 600)
      await visible('browser-retry').click()
      await expect.poll(() => heading(own)).toBe('Here now')
      await after()
      await inPage('window.kept = 1', own)
      await expectQuiet(async () => {
        await expect(notice()).toHaveCount(0)
        expect(await inPage('window.kept', own)).toBe(1)
      }, 1000)
      await mode().click()
      await expect(visible('editor-pane').locator('.cm-content')).toContainText('<h1>Here now</h1>')
      await expect(notice()).toHaveCount(0)
      expect((await tabOf(own))?.dirty).toBe(false)
      await mode().click()
      await visible('browser-back').click()
      await expect.poll(async () => (await tabOf(own))?.kind).toBe('browser')
      await closeTab(own)
    })
  }

  // What the Editor cannot hold as it is on disk is asked about too, and the page stays as it was.
  const encoded = (word: number[]): Buffer =>
    Buffer.concat([Buffer.from('<!doctype html><meta charset="windows-1251"><h1>'), Buffer.from(word), Buffer.from('</h1>')])
  const large = (title: string): string => `<!doctype html><h1>${title}</h1><!--${'x'.repeat(3_000_000)}-->`
  for (const [what, name, before, after, titles] of [
    ['a page in another encoding', 'cyrillic.html', encoded([0xc4, 0xe0]), encoded([0xcd, 0xe5, 0xf2]), ['Да', 'Нет']],
    ['a page too large for the Editor', 'large.html', large('Before'), large('After'), ['Before', 'After']]
  ] as const) {
    test(`${what} stays until Reload, also when it was out of sight`, async () => {
      const path = `reports/${name}`
      await fs.writeFile(abs(path), before)
      await page.evaluate(([p, f]) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, f), [WS, path])
      const own = await newTab()
      await expect.poll(() => heading(own)).toBe(titles[0])
      await inPage('window.kept = 1', own)
      await fs.writeFile(abs(path), after)
      await expect(notice()).toBeVisible()
      await page.getByTestId(`tab-${tab}`).click()
      await expect.poll(() => active()).toBe(tab)
      await page.getByTestId(`tab-${own}`).click()
      await expect(notice()).toBeVisible()
      await expectQuiet(async () => expect(await inPage('window.kept', own)).toBe(1), 1000)
      expect(await heading(own)).toBe(titles[0])
      await visible('editor-reload').click()
      await expect.poll(() => heading(own)).toBe(titles[1])
      await expect(notice()).toHaveCount(0)
      await closeTab(own)
    })
  }
})
