// modules: browser, editor, tabs, core
// T-367 e2e — an html file edited and seen: the Editor's unsaved text in Rendered, the dot and Cmd+S
// there, whatever leaves the file opening in a new tab while it has unsaved edits, and the page loading
// again by itself, where it was scrolled to, when its file or a file it loaded changes on disk.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { addressField, goTo, guestId, pressInPage, runInPage } from './fixtures/browser-pages'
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

  test('a rewrite of the file or of its stylesheet shows without a click and keeps the scroll', async () => {
    await inPage('scrollTo(0, 500)')
    await fs.writeFile(abs('reports/report.css'), 'h1 { color: rgb(200, 0, 0) }')
    await expect.poll(() => inPage("getComputedStyle(document.querySelector('h1')).color")).toBe('rgb(200, 0, 0)')
    await expect.poll(() => inPage('scrollY')).toBe(500)
    // Replaced by rename, as agents write.
    await fs.writeFile(abs('reports/.new'), report('Rewritten'))
    await fs.rename(abs('reports/.new'), abs(REPORT))
    await expect.poll(() => heading()).toBe('Rewritten')
    await expect.poll(() => inPage('scrollY')).toBe(500)
    // Raw holds the new text, with nothing to reload.
    await mode().click()
    await expect(visible('editor-pane').locator('.cm-content')).toContainText('Rewritten')
    await expect(page.getByTestId('editor-changed-outside')).toHaveCount(0)
    await mode().click()
    // Nothing changes: nothing loads again.
    await inPage('window.kept = 2')
    await fs.utimes(abs(REPORT), new Date(), new Date())
    await expectQuiet(async () => expect(await inPage('window.kept')).toBe(2), 1200)
  })

  test('a page out of sight is up to date when it shows', async () => {
    await page.evaluate((p) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, 'welcome.md'), WS)
    const other = await newTab()
    await inPage('window.kept = 3')
    await fs.writeFile(abs('reports/report.css'), 'h1 { color: rgb(0, 0, 200) }')
    await expectQuiet(async () => expect(await inPage('window.kept')).toBe(3), 1200)
    await page.getByTestId(`tab-${tab}`).click()
    await expect.poll(() => inPage("getComputedStyle(document.querySelector('h1')).color")).toBe('rgb(0, 0, 200)')
    await closeTab(other)
  })

  test('after Back from a website the page still follows its files', async () => {
    await fs.writeFile(abs(REPORT), report('Rewritten'))
    await visible('browser-reload').click()
    await expect.poll(() => heading()).toBe('Rewritten')
    await inPage("document.getElementById('web').click()")
    await expect.poll(async () => (await tabOf())?.kind).toBe('browser')
    await visible('browser-back').click()
    await expect.poll(() => heading()).toBe('Rewritten')
    await fs.writeFile(abs('reports/report.css'), 'h1 { color: rgb(9, 9, 9) }')
    await expect.poll(() => inPage("getComputedStyle(document.querySelector('h1')).color")).toBe('rgb(9, 9, 9)')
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
})
