// modules: browser, editor, core
// T-390 e2e — comments on a page in a browser tab, without a session: a local html file and pages of a site
// on localhost. Writing one (the button beside a selection, the right-click menu, Cmd+Shift+M), on a
// scrolled and a zoomed page; the marks in Rendered and Raw, after a reload, a change of route and a restart;
// the page's own buttons and links; and that another website gets no button and no script. The websites are
// stand-ins on a loopback server. Sending is browser-comments-send.spec.ts.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import { launchAppPage, relaunchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { clickInPage, closePageMenu, goTo, guestId, newBrowserTab, pressInPage, rightClickInPage, runInPage } from './fixtures/browser-pages'
import { comment, markText, ownAgentStores, selectWords } from './fixtures/comments'
import {
  clickWordsInPage,
  commentInPage,
  hasCommentScript,
  marksInPage,
  placeInPage,
  selectInPage,
  selectionInPage,
  standInWebsites
} from './fixtures/page-comments'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf } from './fixtures/stores'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const ALPHA = 'proj-alpha'
const REPORT = 'Projects/alpha/reports/spring-yield.html'

const LATE = 'Beds 3 and 7 gave a third less than planned.'
const report = (late = LATE): string => `<!doctype html>
<html><head><title>Spring yield</title>
<style>body { font: 16px Georgia; margin: 24px } .gap { height: 1600px }</style></head>
<body>
<h1>Spring yield</h1>
<p id="intro">The beds <b>did well</b> this year &amp; the last.</p>
<h2>Beds that fell behind</h2>
<p id="late">${late}</p>
<p><button id="count" onclick="this.textContent = 'Pressed ' + (window.pressed = (window.pressed ?? 0) + 1)">Press me</button>
<a id="down" href="#costs">See the costs</a></p>
<p id="written"></p>
<div class="gap"></div>
<h2 id="costs">Costs</h2>
<p id="cost">The parts cost about 1,400 euros.</p>
<div class="gap"></div>
<script>document.getElementById('written').textContent = 'Written by the script of the page.'</script>
</body></html>
`

/** A site that changes its page without a load, and draws a page's text a moment after its address. */
const GARDEN_SITE = `<!doctype html><title>Garden</title><style>body { font: 16px Georgia; margin: 24px }</style>
<nav><a id="to-beds" href="/beds">All beds</a> <a id="to-seeds" href="/seeds">All seeds</a></nav><main></main><script>
  const pages = {
    '/beds': '<h1>Beds</h1><p>Every bed gets its own valve.</p>',
    '/seeds': '<h1>Seeds</h1><p>Sow the corn in the last week of May.</p>'
  }
  const show = () => { document.querySelector('main').innerHTML = ''; setTimeout(() => { document.querySelector('main').innerHTML = pages[location.pathname] }, 50) }
  addEventListener('popstate', show)
  for (const a of document.querySelectorAll('a')) a.onclick = (e) => { e.preventDefault(); history.pushState(null, '', a.href); show() }
  show()
</script>`

test.describe('T-390 comments on a page', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let tab: string
  const web = new WebServer()

  const pane = (): Locator => page.getByTestId(`browser-pane-${tab}`)
  const toggle = (): Locator => pane().getByTestId('browser-comments')
  const panel = (): Locator => page.locator('[data-testid="comments-panel"]:visible')
  const card = (n: number): Locator => panel().getByTestId(`comment-card-${n}`)
  const button = (): Locator => page.getByTestId('comment-selection')
  const mode = (): Locator => page.getByTestId('mode-toggle').locator('visible=true')
  const raw = (): Locator => page.getByTestId('raw-editor').locator('visible=true')
  const inPage = <T,>(script: string): Promise<T> => runInPage<T>(app, page, tab, script)
  const select = (words: string): Promise<void> => selectInPage(app, page, tab, words)
  const marks = (look?: 'any' | 'active' | 'draft'): Promise<string[]> => marksInPage(app, page, tab, look)
  const scrolled = (): Promise<number> => inPage<number>('Math.round(scrollY)')
  const stored = async (): Promise<{ subject: { kind: string; path?: string; address?: string }; comments: unknown[] }[]> => {
    const dir = join(fixture.userDataDir, 'doc-reviews')
    // An atomic write's temp file (`<name>.json.<hex>.tmp`) may come and go between the listing and the read.
    const names = (await fs.readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json'))
    return Promise.all(names.map(async (f) => JSON.parse(await fs.readFile(join(dir, f), 'utf8'))))
  }
  /** The end of `words` on screen, and the button that stands beside it. */
  const windowZoom = (): Promise<number> => page.evaluate(() => window.pomade.browser.windowZoom())
  const expectBeside = async (words: string): Promise<void> => {
    await expect(button()).toBeVisible()
    const el = present(await page.getByTestId(`browser-page-${tab}`).boundingBox(), 'the page')
    await expect(async () => {
      const at = await placeInPage(app, page, tab, words)
      const box = present(await button().boundingBox(), 'the button')
      // The window's own zoom scales Pomade's pixels, not the page's.
      const zoom = at.zoom / (await windowZoom())
      expect(Math.abs(box.x - (el.x + at.right * zoom))).toBeLessThan(3)
      expect(Math.abs(box.y - (el.y + at.bottom * zoom + 6))).toBeLessThan(3)
    }).toPass()
  }
  const openReport = async (): Promise<void> => {
    await page.getByTestId(`project-${ALPHA}`).click()
    tab = await page.evaluate(
      ({ p, f }) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, f, { mode: 'rendered' }),
      { p: ALPHA, f: REPORT }
    )
    await expect.poll(() => inPage("document.querySelector('h1')?.textContent")).toBe('Spring yield')
  }
  const theme = (value: 'light' | 'dark'): Promise<void> =>
    app.evaluate((_e, t) => {
      globalThis.__pomadeTheme?.set(t)
    }, value)

  test.beforeAll(async () => {
    await web.start()
    for (const path of ['/beds', '/seeds']) web.extra[path] = { body: GARDEN_SITE }
    for (const host of ['almanac.example', 'localhost.evil.example']) {
      web.extra[`http://${host}/`] = {
        body: `<!doctype html><title>Almanac</title><h1>Almanac</h1><p id="words">Plant the beans late.</p><script>
          window.gotKeys = []; addEventListener('keydown', (e) => gotKeys.push(e.code), true)</script>`
      }
    }
    fixture = await createFixtureWorkspace()
    await fs.mkdir(join(fixture.workspaceRoot, 'Projects/alpha/reports'), { recursive: true })
    await fs.writeFile(join(fixture.workspaceRoot, REPORT), report())
    ;({ app, page } = await launchAppPage(fixture, ownAgentStores(fixture)))
    await standInWebsites(app, web.port)
    await openReport()
  })

  test.afterAll(async () => {
    await app?.close().catch(() => {})
    await web.stop()
    await fixture?.cleanup()
  })

  test('the button beside a selection opens the box in front of the page; Enter adds the comment and its mark', async () => {
    await expect(toggle()).toHaveText('Comments')
    await select('gave a third less')
    await expectBeside('gave a third less')
    await saveShot(SHOTS, page, '01-button')
    await button().click()
    await expect(page.getByTestId('comment-text')).toBeFocused()
    await expect.poll(() => marks('draft')).toEqual(['gave a third less'])
    await page.keyboard.type('Which month?')
    await saveShot(SHOTS, page, '02-box')
    await page.keyboard.press('Enter')
    await expect(card(1)).toContainText('gave a third less')
    await expect(card(1)).toContainText('Which month?')
    await expect(toggle()).toHaveText('Comments 1')
    await expect.poll(() => marks('active')).toEqual(['gave a third less'])
    expect(await marks('draft')).toEqual([])
    await expect.poll(() => selectionInPage(app, page, tab)).toBe('')
    await expect(button()).toHaveCount(0)
    await saveShot(SHOTS, page, '03-comment')
    await theme('dark')
    await saveShot(SHOTS, page, '04-dark')
    await theme('light')
    expect(await fs.readFile(join(fixture.workspaceRoot, REPORT), 'utf8')).toBe(report())
    expect(await stored()).toMatchObject([
      { subject: { kind: 'file', path: REPORT }, comments: [{ quote: 'gave a third less', section: 'Beds that fell behind' }] }
    ])
  })

  test('the right-click menu comments on the selection, and offers nothing without one', async () => {
    await select('Written by the script')
    await expect(button()).toBeVisible()
    expect(await rightClickInPage(app, page, tab, '#written')).toEqual(['Copy', 'Comment', 'Copy for agent', 'New agent chat', 'View page source', 'Inspect'])
    await expect(button()).toHaveCount(0)
    await page.getByTestId('page-menu-comment').click()
    await page.getByTestId('comment-text').fill('Which script?')
    await page.getByTestId('comment-add').click()
    await expect.poll(() => marks()).toEqual(['gave a third less', 'Written by the script'])
    // macOS selects the word under the pointer as the menu opens: nobody's selection.
    expect(await rightClickInPage(app, page, tab, '#intro')).not.toContain('Comment')
    const opened = await inPage<number>('performance.now()')
    await closePageMenu(page)
    // The script takes what is selected within half a second of a right-click for that word.
    await expect.poll(() => inPage<number>('performance.now()')).toBeGreaterThan(opened + 500)
  })

  test('Cmd+Shift+M in the page comments on the selection; without one it opens and closes the panel', async () => {
    await inPage('getSelection().empty()')
    await page.getByTestId(`browser-page-${tab}`).focus()
    await expect(panel()).toBeVisible()
    await pressInPage(app, page, tab, 'm', ['meta', 'shift'])
    await expect(panel()).toHaveCount(0)
    await select('this year')
    await expect(button()).toBeVisible()
    await pressInPage(app, page, tab, 'm', ['meta', 'shift'])
    await expect(page.getByTestId('comment-text')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('comment-box')).toHaveCount(0)
    await expect.poll(() => marks('draft')).toEqual([])
    await expect(toggle()).toHaveText('Comments 2')
    await toggle().click()
    await expect(panel()).toBeVisible()
  })

  test('a click on a mark leads to its card, a click on a card to its mark; the page’s own button and link work', async () => {
    await clickInPage(app, page, tab, '#count')
    await expect.poll(() => inPage('window.pressed')).toBe(1)
    await clickInPage(app, page, tab, '#down')
    await expect.poll(scrolled).toBeGreaterThan(500)
    await card(1).click()
    await expect.poll(scrolled).toBeLessThan(500)
    await expect.poll(() => marks('active')).toEqual(['gave a third less'])
    await clickWordsInPage(app, page, tab, 'Written by the script')
    await expect(card(2)).toHaveAttribute('data-active', 'true')
    await expect(card(1)).not.toHaveAttribute('data-active', 'true')
  })

  test('on a scrolled page the button stands beside the selection, follows it and goes out of sight with it', async () => {
    await inPage("document.getElementById('cost').scrollIntoView({ block: 'center' })")
    await select('about 1,400 euros')
    await expectBeside('about 1,400 euros')
    await inPage('scrollBy(0, 60)')
    await expectBeside('about 1,400 euros')
    await inPage('scrollBy(0, 1500)')
    await expect(button()).toHaveCount(0)
    await inPage('scrollBy(0, -1500)')
    await expectBeside('about 1,400 euros')
    await button().click()
    await page.getByTestId('comment-text').fill('Where from?')
    await page.getByTestId('comment-text').press('Enter')
    await expect(card(3)).toContainText('about 1,400 euros')
    await inPage('scrollTo(0, 0)')
  })

  test('on a zoomed page, and in a zoomed window, the button stands beside the selection', async () => {
    const zoomPage = async (factor: number): Promise<void> => {
      const id = await guestId(page, tab)
      await app.evaluate(({ webContents }, { id, factor }) => webContents.fromId(id)!.setZoomFactor(factor), { id, factor })
    }
    await zoomPage(1.5)
    await expect.poll(async () => (await placeInPage(app, page, tab, 'did well')).zoom).toBeCloseTo(1.5)
    await select('did well')
    await expectBeside('did well')
    await saveShot(SHOTS, page, '05-zoomed')
    await button().click()
    const box = present(await page.getByTestId('comment-box').boundingBox(), 'the box')
    const at = await placeInPage(app, page, tab, 'did well')
    const el = present(await page.getByTestId(`browser-page-${tab}`).boundingBox(), 'the page')
    expect(box.y).toBeGreaterThan(el.y + at.bottom * at.zoom)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('comment-box')).toHaveCount(0)
    await zoomPage(0.8)
    await expect.poll(async () => (await placeInPage(app, page, tab, 'this year')).zoom).toBeCloseTo(0.8)
    await select('this year')
    await expectBeside('this year')
    // The window's own zoom, on top of the page's.
    const zoomWindow = (factor: number): Promise<void> =>
      app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(f), factor)
    await zoomWindow(1.1)
    await expect.poll(windowZoom).toBeCloseTo(1.1)
    await select('did well')
    await expectBeside('did well')
    await zoomWindow(1)
    await expect.poll(windowZoom).toBe(1)
    await zoomPage(1)
    await expect.poll(async () => (await placeInPage(app, page, tab, 'this year')).zoom).toBeCloseTo(1)
    await inPage('getSelection().empty()')
    await expect(button()).toHaveCount(0)
  })

  test('Raw shows the comments of the page where its source has the words, and Rendered those made in Raw', async () => {
    await mode().click()
    await expect(raw()).toBeVisible()
    const rawToggle = page.getByTestId('doc-comments-toggle').locator('visible=true')
    await expect(rawToggle).toHaveText('Comments 3')
    await expect.poll(() => markText(raw(), 1)).toBe('gave a third less')
    // The text of comment 2 is in a string of the script, which is no text of the page.
    await expect.poll(() => markText(raw(), 2)).toBe('')
    await expect(card(2)).not.toContainText('changed')
    await selectWords(page, raw(), 'did well')
    for (const _ of '</b> this year &amp; the last') await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('ControlOrMeta+Shift+m')
    await page.getByTestId('comment-text').fill('Better than what?')
    await page.getByTestId('comment-text').press('Enter')
    await expect.poll(() => markText(raw(), 4)).toBe('did well</b> this year &amp; the last')
    await comment(page, raw(), '"late"', 'A better name, please.')
    await saveShot(SHOTS, page, '06-raw')
    // An edit in Raw: the comment made on the page follows it, in the page's words.
    await selectWords(page, raw(), 'third')
    await page.keyboard.insertText('quarter')
    await expect.poll(() => markText(raw(), 1)).toBe('gave a quarter less')
    await expect(card(1)).toContainText('gave a quarter less')

    await mode().click()
    await expect.poll(() => marks()).toEqual(['did well this year & the last', 'gave a quarter less', 'Written by the script', 'about 1,400 euros'])
    await expect(toggle()).toHaveText('Comments 5')
    await expect(card(5)).toContainText('"late"')
    await expect(panel().locator('[data-testid^="comment-changed-"]')).toHaveCount(0)
    await pressInPage(app, page, tab, 's', ['meta'])
    await expect.poll(() => fs.readFile(join(fixture.workspaceRoot, REPORT), 'utf8')).toContain('gave a quarter less')
  })

  test('after a change on disk and Reload the mark of unchanged text is back, the other comment stays in the panel', async () => {
    const before = await fs.readFile(join(fixture.workspaceRoot, REPORT), 'utf8')
    await fs.writeFile(join(fixture.workspaceRoot, REPORT), before.replace('gave a quarter less than planned', 'gave 14 kg').replace('<h1>', '<p>New: a map of the beds.</p>\n<h1>'))
    await pane().getByTestId('editor-reload').click()
    await expect.poll(() => inPage<string>("document.getElementById('late').textContent")).toContain('14 kg')
    await expect.poll(() => marks()).toEqual(['did well this year & the last', 'Written by the script', 'about 1,400 euros'])
    await expect(card(1)).toContainText('gave a quarter less')
    await saveShot(SHOTS, page, '07-changed')
    await fs.writeFile(join(fixture.workspaceRoot, REPORT), before)
    await pane().getByTestId('editor-reload').click()
    await expect.poll(() => marks()).toHaveLength(4)
  })

  test('a site on this Mac: each page has its comments, also when the site changes it without a load', async () => {
    tab = await newBrowserTab(page, ALPHA)
    await expect(toggle()).toHaveCount(0)
    await goTo(page, `${web.url('/beds')}?view=all#top`)
    await expect(toggle()).toHaveText('Comments')
    await commentInPage(app, page, tab, 'its own valve', 'Which one?')
    await expect(toggle()).toHaveText('Comments 1')
    await expect.poll(() => marks()).toEqual(['its own valve'])
    await saveShot(SHOTS, page, '08-site')

    await clickInPage(app, page, tab, '#to-seeds')
    await expect(toggle()).toHaveText('Comments')
    await expect(panel().getByTestId('comments-empty')).toHaveText('Turn on Comment mode, or select text on the page.')
    await commentInPage(app, page, tab, 'the last week of May', 'Too late.')
    await expect.poll(() => marks()).toEqual(['the last week of May'])
    await pane().getByTestId('browser-back').click()
    await expect(card(1)).toContainText('its own valve')
    await expect.poll(() => marks()).toEqual(['its own valve'])
    await expect(panel().locator('[data-testid^="comment-changed-"]')).toHaveCount(0)

    // Loaded anew, with another query.
    await goTo(page, `${web.url('/seeds')}?year=2026`)
    await expect(card(1)).toContainText('the last week of May')
    await expect.poll(() => marks()).toEqual(['the last week of May'])
    expect((await stored()).map((r) => r.subject.address ?? r.subject.path).sort()).toEqual([REPORT, web.url('/beds'), web.url('/seeds')].sort())
  })

  test('another website has no Comments button and no script, and keeps Cmd+Shift+M; back on this Mac both are there', async () => {
    expect(await hasCommentScript(app, page, tab)).toBe(true)
    for (const host of ['almanac.example', 'localhost.evil.example']) {
      await goTo(page, `http://${host}/`)
      await expect.poll(() => inPage('location.host')).toBe(host)
      await expect(toggle()).toHaveCount(0)
      await expect(panel()).toHaveCount(0)
      await select('Plant the beans')
      expect(await rightClickInPage(app, page, tab, '#words')).toEqual(['Copy', 'Copy for agent', 'New agent chat', 'View page source', 'Inspect'])
      await closePageMenu(page)
      await expect(button()).toHaveCount(0)
      expect(await hasCommentScript(app, page, tab)).toBe(false)
      await page.getByTestId(`browser-page-${tab}`).focus()
      // Once the page has it: a focus that arrives late takes it from the address field the next round types into.
      await expect.poll(() => inPage('document.hasFocus()')).toBe(true)
      await pressInPage(app, page, tab, 'm', ['meta', 'shift'])
      await expect.poll(() => inPage<string[]>('gotKeys')).toContain('KeyM')
      await expect(page.getByTestId('comment-box')).toHaveCount(0)
    }
    await saveShot(SHOTS, page, '09-website')
    await goTo(page, web.url('/seeds'))
    await expect(toggle()).toHaveText('Comments 1')
    await expect.poll(() => marks()).toEqual(['the last week of May'])
  })

  test('a site left while it still loads hands no script to the website after it', async () => {
    await goTo(page, web.url('/slow'))
    await expect(toggle()).toHaveText('Comments')
    await goTo(page, 'http://almanac.example/')
    await expect.poll(() => inPage('document.title + document.readyState')).toBe('Almanaccomplete')
    // Whatever waited for the load has run by the time the page answers this.
    await inPage('new Promise((done) => setTimeout(done, 0))')
    expect(await hasCommentScript(app, page, tab)).toBe(false)
    await expect(toggle()).toHaveCount(0)
  })

  test('after a restart the comments and their marks are there', async () => {
    await goTo(page, web.url('/beds'))
    await expect(toggle()).toHaveText('Comments 1')
    ;({ app, page } = await relaunchApp(app, fixture, ownAgentStores(fixture)))
    await page.getByTestId(`project-${ALPHA}`).click()
    tab = present(await activeIdOf(page, ALPHA), 'the tab')
    await expect(toggle()).toHaveText('Comments 1')
    await expect.poll(() => marks()).toEqual(['its own valve'])
    await openReport()
    await expect(toggle()).toHaveText('Comments 5')
    await expect.poll(() => marks()).toHaveLength(4)
    await toggle().click()
    await expect(card(3)).toContainText('Where from?')
  })

  test('the page’s words are cleaned when the comment is made', async () => {
    await inPage("document.getElementById('written').innerHTML = 'Sow\\u00a0the \\u200bcorn\\u202e in May.'")
    await inPage("scrollTo(0, 0); getSelection().selectAllChildren(document.getElementById('written'))")
    await button().click()
    await page.getByTestId('comment-text').fill('Early?')
    await page.getByTestId('comment-text').press('Enter')
    await expect(card(6)).toContainText('Early?')
    const quotes = async (): Promise<string[]> =>
      (await stored()).flatMap((r) => (r.comments as { n: number; quote: string }[]).filter((c) => c.n === 6).map((c) => c.quote))
    await expect.poll(quotes).toEqual(['Sow the corn in May.'])
  })

  test('the comments and the panel stay when the page fails to load', async () => {
    tab = await newBrowserTab(page, ALPHA)
    await goTo(page, web.url('/beds'))
    await toggle().click()
    await expect(card(1)).toContainText('its own valve')
    await web.stop()
    await pane().getByTestId('browser-reload').click()
    await expect(pane().getByTestId('browser-failure')).toBeVisible()
    await expect(toggle()).toHaveText('Comments 1')
    await expect(card(1)).toContainText('its own valve')
    await web.start()
    await pane().getByTestId('browser-retry').click()
    await expect.poll(() => marks()).toEqual(['its own valve'])
  })
})
