// modules: browser, editor, core
// T-391 e2e — comment mode on a page in a browser tab, without a session, on a local html file and on a page of a
// site on localhost: the page gets no click, key or hover meanwhile; a block and an area get a comment; what the
// area's picture shows, pixel by pixel; the ways out; a reload; and when the picture files go. Sending is
// browser-comments-send.spec.ts.
//
// State chains within the describe: append, never insert.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'

import type { Review } from '../src/shared/doc-comments'
import { launchAppPage, relaunchApp } from './fixtures/app'
import { clickInPage, goTo, guestId, newBrowserTab, pressInPage, runInPage } from './fixtures/browser-pages'
import { ownAgentStores } from './fixtures/comments'
import { boxInPage, commentInPage, dragInPage, hasOutlines, marksInPage, standInWebsites } from './fixtures/page-comments'
import { saveShot, shotsDir } from './fixtures/shots'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const ALPHA = 'proj-alpha'
const REPORT = 'Projects/alpha/reports/spring-yield.html'
const RENAMED = 'Projects/alpha/reports/yield.html'

/** Black beside white: the same in every color profile, and tinted by anything drawn over it. */
const HTML = `<!doctype html><html><head><title>Spring yield</title><style>
  body { margin: 0; font: 16px Georgia } header { padding: 16px 28px; background: #24573f; color: #fff } h1 { margin: 0; font-size: 22px }
  main { padding: 8px 28px } section { padding: 12px 16px; border: 1px solid #d8d2c4 } #chart { display: block } #count:hover { color: red } .gap { height: 1500px }
</style><script>
  window.got = []; window.pressed = 0
  for (const type of ['pointerdown', 'pointermove', 'mousedown', 'mousemove', 'mouseover', 'mouseup', 'click', 'keydown', 'keyup'])
    addEventListener(type, (e) => { if (e.target.localName !== 'pomade-comments') got.push(type) }, true)
</script></head><body>
<header id="head"><h1>Spring yield</h1></header>
<main>
<p id="intro">The beds did well this year.</p>
<svg id="chart" width="400" height="160" aria-label="Yield by month"><rect width="200" height="160" fill="#000"/><rect x="200" width="200" height="160" fill="#fff"/></svg>
<p><button id="count" onclick="pressed++">Press me</button></p>
<section id="costs"><h2>What it costs</h2><p>The parts cost about 1,400 euros.</p></section>
<div class="gap"></div>
</main></body></html>`

interface Picture {
  width: number
  height: number
  /** Of the row in the middle: black, white or anything else, with how many pixels each. */
  middle: [color: string, pixels: number][]
  /** Pixels of the whole picture that are neither. */
  other: number
}

test.describe('T-391 comment mode', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let tab: string
  let scale: number
  const web = new WebServer()

  const pane = (): Locator => page.getByTestId(`browser-pane-${tab}`)
  const modeButton = (): Locator => pane().getByTestId('browser-comment-mode')
  const strip = (): Locator => pane().getByTestId('comment-mode-strip')
  const panel = (): Locator => page.locator('[data-testid="comments-panel"]:visible')
  const card = (n: number): Locator => panel().getByTestId(`comment-card-${n}`)
  const box = (): Locator => page.getByTestId('comment-box')
  const inPage = <T,>(script: string): Promise<T> => runInPage<T>(app, page, tab, script)
  const outlines = (): Promise<boolean> => hasOutlines(app, page, tab)
  const place = (selector: string): ReturnType<typeof boxInPage> => boxInPage(app, page, tab, selector)
  const drag = (...points: { x: number; y: number }[]): Promise<void> => dragInPage(app, page, tab, points)
  /** Whether something is drawn over the black part of the chart, near its corner and outside the areas drawn on it. */
  const isTinted = async (): Promise<boolean> => {
    const { x, y } = await place('#chart')
    const rect = { x: Math.round(x) + 8, y: Math.round(y) + 8, width: 4, height: 4 }
    return app.evaluate(
      async ({ webContents }, { id, rect }) => {
        const pixels = (await webContents.fromId(id)!.capturePage(rect)).toBitmap()
        return [0, 1, 2].some((i) => pixels[i] > 10)
      },
      { id: await guestId(page, tab), rect }
    )
  }
  const enter = async (): Promise<void> => {
    await modeButton().click()
    await expect(modeButton()).toHaveAttribute('aria-pressed', 'true')
    await expect(strip()).toHaveText('Comment mode: click a block or drag an area.Leave (Esc)')
    await expect.poll(outlines).toBe(true)
  }
  const expectOff = async (): Promise<void> => {
    await expect(modeButton()).toHaveAttribute('aria-pressed', 'false')
    await expect(strip()).toHaveCount(0)
  }
  /** Draw an area over the chart, `inset` CSS pixels inside its edges. */
  const drawChart = async (inset = 20): Promise<void> => {
    const { x, y, width, height } = await place('#chart')
    const by = (inset * width) / 400
    await drag({ x: x + by, y: y + by }, { x: x + width / 2, y: y + height / 2 }, { x: x + width - by, y: y + height - by })
    await expect(box()).toBeVisible()
  }
  const write = async (text: string): Promise<void> => {
    await expect(page.getByTestId('comment-text')).toBeFocused()
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
    await expect(box()).toHaveCount(0)
  }
  const reviews = async (): Promise<Review[]> => {
    const dir = join(fixture.userDataDir, 'doc-reviews')
    // An atomic write's temp file (`<name>.json.<hex>.tmp`) may come and go between the listing and the read.
    const names = (await fs.readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json'))
    return Promise.all(names.map(async (f) => JSON.parse(await fs.readFile(join(dir, f), 'utf8'))))
  }
  /** The picture files, without the temp file of one being written (`<name>.png.<hex>.tmp`). */
  const pictures = async (): Promise<string[]> =>
    (await fs.readdir(join(fixture.userDataDir, 'doc-review-shots')).catch(() => [])).filter((f) => f.endsWith('.png')).sort()
  /** The picture files of all stored comments, as they are named on disk. */
  const named = async (): Promise<string[]> =>
    (await reviews()).flatMap((r) => r.comments.flatMap((c) => (c.picked?.kind === 'area' && c.picked.shot ? [`${c.picked.shot}.png`] : []))).sort()
  const read = (name: string): Promise<Picture> =>
    app.evaluate(({ nativeImage }, path) => {
      const image = nativeImage.createFromPath(path)
      const { width, height } = image.getSize()
      const pixels = image.toBitmap()
      const color = (x: number, y: number): string => {
        const at = [0, 1, 2].map((i) => pixels[(y * width + x) * 4 + i])
        return at.every((v) => v <= 3) ? 'black' : at.every((v) => v >= 252) ? 'white' : 'other'
      }
      const middle: [string, number][] = []
      let other = 0
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const c = color(x, y)
          if (c === 'other') other++
          if (y !== height >> 1) continue
          const last = middle.at(-1)
          if (last?.[0] === c) last[1]++
          else middle.push([c, 1])
        }
      }
      return { width, height, middle, other }
    }, join(fixture.userDataDir, 'doc-review-shots', name))
  /** The picture `name` is of the drawn part of the chart at `zoom`, and of nothing else. */
  const expectChart = async (name: string, zoom: number): Promise<void> => {
    const { width, height, middle, other } = await read(name)
    const px = zoom * scale
    expect(Math.abs(width - 360 * px)).toBeLessThanOrEqual(2 * px)
    expect(Math.abs(height - 120 * px)).toBeLessThanOrEqual(2 * px)
    const solid = middle.filter(([, n]) => n > 2 * px)
    expect(solid.map(([c]) => c)).toEqual(['black', 'white'])
    for (const [, n] of solid) expect(Math.abs(n - 180 * px)).toBeLessThanOrEqual(2 * px)
    // At most the column where black meets white.
    expect(other).toBeLessThanOrEqual(2 * height)
  }
  const openFile = async (path: string): Promise<void> => {
    await page.getByTestId(`project-${ALPHA}`).click()
    tab = await page.evaluate(
      ({ p, f }) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, f, { mode: 'rendered' }),
      { p: ALPHA, f: path }
    )
    await expect.poll(() => inPage("document.querySelector('h1')?.textContent + document.readyState")).toBe('Spring yieldcomplete')
  }
  const openSite = async (): Promise<void> => {
    tab = await newBrowserTab(page, ALPHA)
    await goTo(page, web.url('/yield'))
    await expect.poll(() => inPage("document.querySelector('h1')?.textContent + document.readyState")).toBe('Spring yieldcomplete')
  }

  test.beforeAll(async () => {
    await web.start()
    web.extra['/yield'] = { body: HTML }
    web.extra['http://almanac.example/'] = { body: '<!doctype html><title>Almanac</title><h1>Almanac</h1>' }
    fixture = await createFixtureWorkspace()
    await fs.mkdir(join(fixture.workspaceRoot, 'Projects/alpha/reports'), { recursive: true })
    await fs.writeFile(join(fixture.workspaceRoot, REPORT), HTML)
    ;({ app, page } = await launchAppPage(fixture, ownAgentStores(fixture)))
    await standInWebsites(app, web.port)
    scale = await app.evaluate(({ screen, BrowserWindow }) => screen.getDisplayMatching(BrowserWindow.getAllWindows()[0].getBounds()).scaleFactor)
  })

  test.afterAll(async () => {
    await app?.close().catch(() => {})
    await web.stop()
    await fixture?.cleanup()
  })

  for (const { name, open } of [
    { name: 'a local html file', open: () => openFile(REPORT) },
    { name: 'a page of a site on localhost', open: openSite }
  ]) {
    test(`${name}: in the mode the page gets no click, key or hover, and gets them again after it`, async () => {
      await open()
      await expectOff()
      await enter()
      await saveShot(SHOTS, page, `01-mode-${name.split(' ')[1]}`)
      await inPage('got.length = 0')
      const button = await place('#count')
      const middle = { x: button.x + button.width / 2, y: button.y + button.height / 2 }
      await drag(middle)
      await expect(box()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(box()).toHaveCount(0)
      // A key goes to what has the focus in the page: the mode's own element takes it back once the box is
      // gone, and right after a late focus of the page's own document.
      await expect.poll(() => inPage('document.activeElement?.localName')).toBe('pomade-comments')
      await pressInPage(app, page, tab, 'x', [])
      expect(await inPage("[pressed, document.querySelector('#count').matches(':hover'), got.join()]")).toEqual([0, false, ''])
      await expect(modeButton()).toHaveAttribute('aria-pressed', 'true')

      await strip().getByTestId('comment-mode-leave').click()
      await expectOff()
      await expect.poll(outlines).toBe(false)
      await clickInPage(app, page, tab, '#count')
      await pressInPage(app, page, tab, 'x', [])
      await expect.poll(() => inPage<number>('pressed')).toBe(1)
      await expect.poll(() => inPage<string[]>('got')).toEqual(expect.arrayContaining(['mousedown', 'click', 'keydown']))
      await expect.poll(() => inPage("document.querySelector('#count').matches(':hover')")).toBe(true)
    })

    test(`${name}: a block and an area get a comment; the picture shows the drawn part alone, at two zooms`, async () => {
      await enter()
      const head = await place('#costs')
      await drag({ x: head.x + head.width - 40, y: head.y + 5 })
      await expect(box()).toBeVisible()
      // Beside the block: from its left edge, right below it.
      const el = (await page.getByTestId(`browser-page-${tab}`).boundingBox())!
      const at = (await box().boundingBox())!
      expect(Math.abs(at.x - (el.x + head.x))).toBeLessThan(3)
      expect(Math.abs(at.y - (el.y + head.y + head.height + 6))).toBeLessThan(3)
      await saveShot(SHOTS, page, `02-block-box-${name.split(' ')[1]}`)
      await write('Put this first.')
      await expect(card(1).getByTestId('comment-picked-1')).toHaveText('▣ section "What it costs"')

      // Over the outline of a commented chart, which is no part of the picture.
      const chart = await place('#chart')
      expect(await isTinted()).toBe(false)
      await drag({ x: chart.x + 10, y: chart.y + 10 })
      await write('Which months?')
      const earlier = await pictures()
      await expect(card(2).getByTestId('comment-picked-2')).toContainText('"Yield by month"')
      await drawChart()
      // A screenshot of the window gives the page another width for a moment: the area's picture is taken first.
      await expect.poll(pictures).not.toEqual(earlier)
      // The commented chart has its outline again.
      await expect.poll(isTinted).toBe(true)
      await saveShot(SHOTS, page, `03-area-box-${name.split(' ')[1]}`)
      await write('Too much black.')
      await expect(card(3).getByTestId('comment-picked-3')).toHaveText('▭ Area with 1 block')
      await saveShot(SHOTS, page, `04-cards-${name.split(' ')[1]}`)
      const before = await pictures()
      await expect.poll(named).toEqual(before)

      const zoom = async (factor: number): Promise<void> => {
        const id = await guestId(page, tab)
        await app.evaluate(({ webContents }, { id, factor }) => webContents.fromId(id)!.setZoomFactor(factor), { id, factor })
        await expect.poll(async () => (await place('#chart')).width).toBeCloseTo(400 * factor, 0)
      }
      await zoom(1.25)
      await drawChart()
      await write('Closer.')
      await expect.poll(async () => (await pictures()).length).toBe(before.length + 1)
      await expect.poll(named).toEqual(await pictures())
      const shots = (await reviews()).find((r) => r.comments.length === 4)!.comments.flatMap((c) => (c.picked?.kind === 'area' ? [c.picked.shot] : []))
      await expectChart(`${shots[0]}.png`, 1)
      await expectChart(`${shots[1]}.png`, 1.25)
      await zoom(1)
    })

    test(`${name}: Esc leaves the mode, in Pomade and in the page; a cancelled area leaves no picture`, async () => {
      const kept = await pictures()
      await drawChart(30)
      await expect.poll(async () => (await pictures()).length).toBe(kept.length + 1)
      await page.keyboard.press('Escape')
      await expect(box()).toHaveCount(0)
      await expect.poll(pictures).toEqual(kept)
      await expect(modeButton()).toHaveAttribute('aria-pressed', 'true')

      await page.getByTestId(`browser-page-${tab}`).focus()
      await pressInPage(app, page, tab, 'Escape', [])
      await expectOff()

      await enter()
      await modeButton().focus()
      await page.keyboard.press('Escape')
      await expectOff()

      // A page that is busy gives one answer for several presses of the button.
      await inPage('setTimeout(() => { const end = performance.now() + 1000; while (performance.now() < end); window.rested = true }); true')
      for (let press = 0; press < 4; press++) await modeButton().click()
      await expect.poll(() => inPage('window.rested')).toBe(true)
      await expectOff()
      await enter()
      await expect.poll(outlines).toBe(true)
      await page.getByTestId(`browser-page-${tab}`).focus()
      await pressInPage(app, page, tab, 'Escape', [])
      await expectOff()

      // A menu takes the key first.
      await enter()
      await pane().getByTestId('browser-more').click()
      await expect(page.getByTestId('browser-more-menu')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('browser-more-menu')).toHaveCount(0)
      await expect(modeButton()).toHaveAttribute('aria-pressed', 'true')
      await modeButton().click()
      await expectOff()
    })

    test(`${name}: with the mode off a click on an outline leads to its card, and a card to its outline`, async () => {
      await card(4).click()
      const { x, y } = await place('#costs')
      await drag({ x: x + 20, y: y + 8 })
      await expect(card(1)).toHaveAttribute('data-active', 'true')
      await inPage('scrollTo(0, 1200)')
      await card(1).click()
      await expect.poll(() => inPage<number>('scrollY')).toBeLessThan(700)
      await inPage('scrollTo(0, 0)')
    })

    test(`${name}: after a reload the mode is still on, a block has its outline and an area has none`, async () => {
      await enter()
      await pane().getByTestId('browser-reload').click()
      await expect(card(3).getByTestId('comment-changed-3')).toHaveText('No outline: the page has loaded again since')
      await expect(card(1).getByTestId('comment-changed-1')).toHaveCount(0)
      await saveShot(SHOTS, page, `05-reloaded-${name.split(' ')[1]}`)
      await inPage('got.length = 0')
      await clickInPage(app, page, tab, '#count')
      await expect(box()).toBeVisible()
      await page.keyboard.press('Escape')
      expect(await inPage('got.join()')).toBe('')
      await modeButton().click()
      await expectOff()
      // The blocks' outlines alone keep the script's element there.
      expect(await outlines()).toBe(true)
      for (const n of [1, 2]) {
        await card(n).hover()
        await card(n).getByTestId(`comment-delete-${n}`).click()
      }
      await expect.poll(outlines).toBe(false)
    })

    test(`${name}: the picture goes with its comment`, async () => {
      const kept = await pictures()
      await card(3).hover()
      await card(3).getByTestId('comment-delete-3').click()
      await expect.poll(async () => (await pictures()).length).toBe(kept.length - 1)
      await expect.poll(named).toEqual(await pictures())
    })
  }

  test('a rename and a restart keep the picture; what no comment has is cleared at the start', async () => {
    await openFile(REPORT)
    const kept = await pictures()
    expect(kept).toHaveLength(2)
    await page.evaluate(({ from, to }) => window.pomade.fs.rename(from, to), { from: REPORT, to: RENAMED })
    await expect.poll(async () => (await reviews()).map((r) => (r.subject.kind === 'file' ? r.subject.path : ''))).toContain(RENAMED)
    const stray = '01234567-89ab-cdef-0123-456789abcdef'
    await fs.copyFile(join(fixture.userDataDir, 'doc-review-shots', kept[0]), join(fixture.userDataDir, 'doc-review-shots', `${stray}.png`))
    ;({ app, page } = await relaunchApp(app, fixture, ownAgentStores(fixture)))
    await standInWebsites(app, web.port)
    await expect.poll(pictures).toEqual(kept)
    expect(await named()).toEqual(kept)
    await openFile(RENAMED)
    await expect(pane().getByTestId('browser-comments')).toHaveText('Comments 1')
  })

  test('main finds and deletes only pictures by an id, and none that a comment has', async () => {
    const [kept] = await named()
    const id = kept.replace('.png', '')
    await fs.writeFile(join(fixture.userDataDir, 'other.png'), 'x')
    const paths = await page.evaluate(
      async (id) => {
        for (const wrong of ['../other', id, `${id}/../../other`]) await window.pomade.comments.dropShot(wrong)
        return window.pomade.comments.shotPaths(['../other', id, '01234567-89ab-cdef-0123-456789abcdef'])
      },
      id
    )
    expect(paths).toEqual({ [id]: join(fixture.userDataDir, 'doc-review-shots', kept) })
    expect(await pictures()).toContain(kept)
    expect(await fs.readFile(join(fixture.userDataDir, 'other.png'), 'utf8')).toBe('x')
  })

  test('Raw shows a comment on a block or an area without a mark and without a word about its text', async () => {
    await pane().getByTestId('browser-comments').click()
    await enter()
    const { x, y } = await place('#costs')
    await drag({ x: x + 200, y: y + 5 })
    await write('Shorter.')
    await page.getByTestId('mode-toggle').locator('visible=true').click()
    const raw = page.getByTestId('raw-editor').locator('visible=true')
    await expect(raw).toBeVisible()
    await expect(page.getByTestId('doc-comments-toggle').locator('visible=true')).toHaveText('Comments 2')
    await expect(card(4).getByTestId('comment-picked-4')).toHaveText('▭ Area with 1 block')
    await card(5).click()
    await raw.locator('.cm-content').focus()
    await page.keyboard.insertText('<!-- new -->')
    await expect.poll(() => page.evaluate((id) => window.__pomadeStores.useTabsStore.getState().tabsByProject['proj-alpha'].find((t) => t.id === id)?.dirty, tab)).toBe(true)
    await expect(panel().locator('[data-testid^="comment-changed-"]')).toHaveCount(0)
    await expect(raw.locator('[data-comment-id]')).toHaveCount(0)
    await saveShot(SHOTS, page, '06-raw')
    // The mode does not wait behind Raw.
    await page.getByTestId('mode-toggle').locator('visible=true').click()
    await expectOff()
  })

  test('text can still be commented on, and another website has no Comment mode', async () => {
    await openSite()
    await enter()
    await strip().getByTestId('comment-mode-leave').click()
    await expectOff()
    const words = modeButton().getByText('Comment mode')
    await expect(words).toBeVisible()
    // A narrow window leaves the address field room.
    const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 700))
    await expect(words).toBeHidden()
    await expect(modeButton()).toBeVisible()
    await expect.poll(async () => (await pane().getByTestId('browser-address').boundingBox())!.width).toBeGreaterThan(20)
    await saveShot(SHOTS, page, '07-narrow')
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), size)
    await expect(words).toBeVisible()
    await commentInPage(app, page, tab, 'did well', 'How well?')
    await expect.poll(() => marksInPage(app, page, tab)).toEqual(['did well'])
    await enter()
    await goTo(page, 'http://almanac.example/')
    await expect.poll(() => inPage('document.title')).toBe('Almanac')
    await expect(modeButton()).toHaveCount(0)
    await expect(strip()).toHaveCount(0)
    expect(await outlines()).toBe(false)
  })
})
