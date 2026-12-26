// modules: editor, tabs, filetree, core
// Pomade E-055 / T-376 e2e — a picture opens in a tab, as a picture: every type from the file tree, one of
// each opener, fit and zoom, Left and Right through the folder, an SVG and its Raw, copying, a damaged
// file, and a file that changes while its tab is open. Screenshots: POMADE_TEST_SHOTS=<folder>.

import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { launchAppPage } from './fixtures/app'
import { present } from './fixtures/assert'
import { HEIC, LOGO_SVG, PICTURES, chart, png } from './fixtures/pictures'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, resetTabs, tabsOf, type TabSnap } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const DIR = 'Projects/alpha'

let fixture: Fixture
let app: ElectronApplication
let page: Page
let alpha: string
let outside: string
const web = new WebServer()

const abs = (rel: string): string => join(fixture.workspaceRoot, DIR, rel)
const vis = (testId: string): Locator => page.locator(`[data-testid="${testId}"]:visible`)
const pane = (): Locator => vis('editor-pane')
const picture = (): Locator => vis('picture')
const facts = (): Locator => vis('picture-facts')
const zoom = (): Locator => vis('picture-zoom')
const treeNode = (rel: string): Locator => page.getByTestId(`tree-node-${DIR}/${rel}`)

const active = async (): Promise<TabSnap> => {
  const id = await activeIdOf(page, alpha)
  return present((await tabsOf(page, alpha)).find((t) => t.id === id), 'the active tab')
}
const shows = async (path: string, size: string): Promise<void> => {
  await expect(pane()).toHaveAttribute('data-doc-path', path)
  await expect(facts()).toContainText(size)
  await expect(picture()).toBeVisible()
}
const open = async (rel: string, size: string): Promise<void> => {
  await treeNode(rel).click()
  await shows(`${DIR}/${rel}`, size)
}
const width = async (): Promise<number> => present(await picture().boundingBox(), 'the picture').width
const menuClick = (id: string): Promise<void> =>
  app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.click(), id)
/** The colour of the picture's own pixel at (x, y), read from what is drawn. */
const pixel = (x: number, y: number): Promise<number[]> =>
  picture().evaluate(
    (img, at) => {
      const canvas = document.createElement('canvas')
      canvas.width = (img as HTMLImageElement).naturalWidth
      canvas.height = (img as HTMLImageElement).naturalHeight
      const context = canvas.getContext('2d')!
      context.drawImage(img as HTMLImageElement, 0, 0)
      return [...context.getImageData(at.x, at.y, 1, 1).data].slice(0, 3)
    },
    { x, y }
  )

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  alpha = fixture.projects.alpha
  outside = await tempDir('pomade-t376-outside-')
  await web.start()
  await fs.mkdir(abs('types'))
  for (const [ext, { bytes }] of Object.entries(PICTURES)) await fs.writeFile(abs(`types/one.${ext}`), bytes)
  await fs.writeFile(abs('types/photo.heic'), HEIC)
  await fs.mkdir(abs('shots'))
  await fs.writeFile(abs('shots/chart-old.png'), chart([140, 240, 330, 200, 280]))
  await fs.writeFile(abs('shots/chart.png'), chart([220, 380, 300, 470, 390, 560]))
  await fs.writeFile(abs('shots/logo.svg'), LOGO_SVG)
  await fs.writeFile(abs('shots/notes.txt'), 'between pictures\n')
  await fs.mkdir(abs('odd'))
  await fs.writeFile(abs('odd/broken.png'), 'not a picture at all')
  await fs.writeFile(abs('odd/broken.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><path')
  await fs.writeFile(
    abs('odd/active.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" onload="document.title='ran'">` +
      `<script>fetch('${web.url('/svg-script')}')</script><rect width="100" height="100" fill="#24573f"/>` +
      `<image href="${web.url('/icon.png')}" width="50" height="50"/></svg>`
  )
  await fs.writeFile(abs('links.md'), '# Pictures\n\n[The chart](shots/chart.png) and [the logo](shots/logo.svg)\n')
  await fs.writeFile(join(outside, 'far.png'), PICTURES.png.bytes)
  await fs.writeFile(join(outside, 'near.gif'), PICTURES.gif.bytes)
  ;({ app, page } = await launchAppPage(fixture))
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${alpha}`).click()
  for (const folder of ['types', 'shots', 'odd']) await treeNode(folder).click()
  await expect(treeNode('odd/broken.svg')).toBeVisible()
})

test.beforeEach(async () => {
  await resetTabs(page, alpha)
})

test.afterAll(async () => {
  await app?.close()
  await web.stop()
  await fixture?.cleanup()
  if (outside) await fs.rm(outside, { recursive: true, force: true })
})

test('every type of picture opens as one from the file tree; a HEIC keeps the panel', async () => {
  for (const [ext, { size }] of Object.entries(PICTURES)) {
    await open(`types/one.${ext}`, size)
    // Never enlarged, whatever the room.
    await expect(zoom()).toHaveText('Fit')
    await expect.poll(width, { message: ext }).toBe(Number(size.split(' ')[0]))
  }
  await treeNode('types/photo.heic').click()
  await expect(vis('editor-refusal')).toBeVisible()
  await expect(vis('refusal-reveal')).toBeVisible()
  await expect(picture()).toHaveCount(0)
})

// Terminal links: terminal-links.spec.ts and outside-unsupported-in-tab.spec.ts.
test('a document link and Go to path open the same picture tab', async () => {
  const path = `${DIR}/shots/chart.png`
  const opensBy = async (act: () => Promise<void>): Promise<void> => {
    await act()
    await shows(path, '1600 × 900')
    expect(await active()).toMatchObject({ kind: 'doc', path, mode: 'rendered' })
    await resetTabs(page, alpha)
  }
  await opensBy(async () => {
    await treeNode('links.md').click()
    await pane().getByText('The chart').click({ modifiers: ['Meta'] })
  })
  await opensBy(async () => {
    await page.getByTestId('tree-goto').fill('shots/chart.png')
    await page.getByTestId('tree-goto').press('Enter')
  })
  // Outside the workspace as well; the keyboard is the picture's at once.
  await page.getByTestId('tree-goto').fill(join(outside, 'far.png'))
  await page.getByTestId('tree-goto').press('Enter')
  await expect(facts()).toContainText('8 × 6')
  expect(present((await active()).path, 'its path')).toMatch(/^\/.*\/far\.png$/)
  await page.keyboard.press('ArrowRight')
  await expect(facts()).toContainText('1 × 1')
})

test('it opens fitted; the button, a double click, the menu and the keys zoom; a large one scrolls', async () => {
  await open('shots/chart.png', '1600 × 900')
  const bytes = (await fs.stat(abs('shots/chart.png'))).size
  await expect(facts()).toHaveText(`1600 × 900 · ${Math.round(bytes / 1024)} KB`)
  const view = vis('picture-view')
  const scrolls = (): Promise<boolean> => view.evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight)
  const fitted = await width()
  expect(fitted).toBeLessThan(1600)
  expect(await scrolls()).toBe(false)
  await saveShot(SHOTS, page, '01-fit')

  await zoom().click()
  await expect(zoom()).toHaveText('100%')
  expect(await width()).toBe(1600)
  expect(await scrolls()).toBe(true)
  await saveShot(SHOTS, page, '02-full-size')
  await picture().dblclick()
  await expect(zoom()).toHaveText('Fit')
  expect(await width()).toBe(fitted)

  // Cmd+Plus, Cmd+Minus and Cmd+0 are items of the application menu; the window's own zoom stays.
  const windowZoom = await page.evaluate(() => window.pomade.browser.windowZoom())
  await expect(async () => {
    await menuClick('menu-zoom-in')
    await expect(zoom()).toHaveText(/%/, { timeout: 500 })
  }).toPass()
  expect(await width()).toBeGreaterThan(fitted)
  await menuClick('menu-zoom-out')
  await menuClick('menu-zoom-out')
  await expect.poll(width).toBeLessThan(fitted)
  await menuClick('menu-zoom-reset')
  await expect(zoom()).toHaveText('Fit')
  expect(await page.evaluate(() => window.pomade.browser.windowZoom())).toBe(windowZoom)

  // A pinch reaches the page as a wheel with Ctrl; the point under the pointer stays there.
  const at = present(await picture().boundingBox(), 'the picture')
  const point = { x: at.x + at.width * 0.25, y: at.y + at.height * 0.5 }
  await view.dispatchEvent('wheel', { deltaY: -100, ctrlKey: true, clientX: point.x, clientY: point.y, bubbles: true, cancelable: true })
  await expect(zoom()).toHaveText(/%/)
  const now = present(await picture().boundingBox(), 'the picture')
  expect(now.width).toBeGreaterThan(1600)
  expect(Math.abs((point.x - now.x) / now.width - 0.25)).toBeLessThan(0.01)

  await vis('doc-actions').click()
  await saveShot(SHOTS, page, '03-more-menu')
  await page.getByTestId('picture-full-size').click()
  await expect(zoom()).toHaveText('100%')
})

test('Left and Right go through the pictures of the folder in the same tab, and around', async () => {
  await open('shots/chart-old.png', '1600 × 900')
  const { id } = await active()
  for (const [key, name] of [
    ['ArrowRight', 'chart.png'],
    ['ArrowRight', 'logo.svg'],
    ['ArrowRight', 'chart-old.png'],
    ['ArrowLeft', 'logo.svg'],
    ['ArrowLeft', 'chart.png']
  ]) {
    await page.keyboard.press(key)
    await shows(`${DIR}/shots/${name}`, name === 'logo.svg' ? '320 × 320' : '1600 × 900')
  }
  expect(await active()).toMatchObject({ id, title: 'chart.png' })
  expect(await tabsOf(page, alpha)).toHaveLength(1)

  // While something else has the keyboard, the keys are its own.
  await page.getByTestId('tree-goto').fill('abc')
  await page.keyboard.press('ArrowLeft')
  await expectQuiet(async () => {
    expect((await active()).path).toBe(`${DIR}/shots/chart.png`)
  }, 300)
  await page.getByTestId('tree-goto').fill('')
})

test('an SVG opens as a picture with a Raw; unsaved edits show in it and keep their tab', async () => {
  await open('shots/logo.svg', '320 × 320')
  await expect(vis('mode-toggle')).toHaveText('Rendered')
  await expect(vis('doc-history-toggle')).toBeVisible()
  await expect(vis('doc-save')).toHaveCount(0)
  await saveShot(SHOTS, page, '04-svg')
  expect(await pixel(60, 200)).toEqual([36, 87, 63])

  await vis('mode-toggle').click()
  await expect(pane().locator('.cm-content')).toContainText('<svg')
  await expect(picture()).toHaveCount(0)
  await saveShot(SHOTS, page, '05-svg-raw')
  await pane().locator('.cm-content').click()
  await page.keyboard.press('Meta+a')
  await page.keyboard.insertText('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#d9822b"/></svg>')
  await vis('mode-toggle').click()
  await expect(facts()).toContainText('200 × 100')
  expect(await pixel(10, 10)).toEqual([217, 130, 43])
  await expect(vis('doc-save')).toBeEnabled()
  expect(await fs.readFile(abs('shots/logo.svg'), 'utf8')).toBe(LOGO_SVG)

  const { id } = await active()
  await vis('picture-view').click()
  await page.keyboard.press('ArrowRight')
  await shows(`${DIR}/shots/chart-old.png`, '1600 × 900')
  expect((await active()).id).not.toBe(id)
  expect((await tabsOf(page, alpha)).find((t) => t.id === id)).toMatchObject({ path: `${DIR}/shots/logo.svg`, dirty: true })
  await page.evaluate(({ p, id }) => window.__pomadeStores.useTabsStore.getState().setActive(p, id), { p: alpha, id })
  await vis('picture-view').click()
  await page.keyboard.press('Meta+s')
  await expect.poll(() => fs.readFile(abs('shots/logo.svg'), 'utf8')).toContain('#d9822b')

  // A version restored while the picture shows goes into the text, as an unsaved edit.
  await vis('mode-toggle').click()
  await pane().locator('.cm-content').click()
  await page.keyboard.press('Meta+a')
  await page.keyboard.insertText(LOGO_SVG)
  await page.keyboard.press('Meta+s')
  await expect.poll(() => fs.readFile(abs('shots/logo.svg'), 'utf8')).toBe(LOGO_SVG)
  await vis('mode-toggle').click()
  await expect(facts()).toContainText('320 × 320')
  await vis('doc-history-toggle').click()
  await saveShot(SHOTS, page, '09-svg-history')
  await expect(async () => {
    await page.locator('[data-testid^="history-row-"]').last().hover()
    await page.locator('[data-testid^="history-restore-"]').last().click({ timeout: 2000 })
  }).toPass()
  await expect(pane().locator('.cm-content')).toContainText('#d9822b')
  expect(await active()).toMatchObject({ mode: 'raw', dirty: true })
  await vis('doc-history-toggle').click()
})

test('an SVG runs no script and loads nothing', async () => {
  await open('odd/active.svg', '100 × 100')
  expect(await pixel(80, 80)).toEqual([36, 87, 63])
  await expectQuiet(async () => {
    expect(web.loads).toEqual({})
    expect(await page.title()).not.toBe('ran')
  }, 500)
})

test('copying: the image as PNG, the path, and Reveal in Finder', async () => {
  await open('shots/logo.svg', '320 × 320')
  await picture().click({ button: 'right' })
  await expect(page.getByTestId('picture-menu').getByRole('menuitem')).toHaveText([/^Copy image/, 'Copy path', 'Reveal in Finder'])
  await saveShot(SHOTS, page, '06-context-menu')
  const copied = (): Promise<[number, number] | null> =>
    app.evaluate(({ nativeImage }) => {
      const png = globalThis.__pomadeCopiedPicture
      globalThis.__pomadeCopiedPicture = undefined
      const size = png && nativeImage.createFromBuffer(Buffer.from(png)).getSize()
      return size ? [size.width, size.height] : null
    })
  await page.getByTestId('picture-copy').click()
  await expect.poll(copied).toEqual([320, 320])
  await vis('picture-view').click()
  await page.keyboard.press('Meta+c')
  await expect.poll(copied).toEqual([320, 320])
  await picture().click({ button: 'right' })
  await page.getByTestId('picture-reveal').click()
  await expect
    .poll(() => app.evaluate(() => globalThis.__pomadeRevealedPaths?.at(-1) ?? ''))
    .toMatch(/\/shots\/logo\.svg$/)
})

test('a damaged file says so; Cmd+S leaves a picture as it was', async () => {
  await treeNode('odd/broken.png').click()
  await expect(vis('picture-failed')).toContainText('This picture can’t be shown')
  await expect(zoom()).toBeDisabled()
  await saveShot(SHOTS, page, '07-damaged')
  await vis('picture-failed').click()
  await page.keyboard.press('Meta+s')
  await expectQuiet(async () => {
    expect(await fs.readFile(abs('odd/broken.png'), 'utf8')).toBe('not a picture at all')
  }, 600)
  await treeNode('odd/broken.svg').click()
  await expect(vis('picture-failed')).toContainText('Raw shows the text')
  await vis('mode-toggle').click()
  await expect(pane().locator('.cm-content')).toContainText('<path')
})

test('a picture that changes on disk stays until Reload; one that is deleted says so', async () => {
  const file = abs('shots/zz-live.png')
  await fs.writeFile(file, png(300, 200, () => [36, 87, 63, 255]))
  await expect(treeNode('shots/zz-live.png')).toBeVisible()
  await open('shots/zz-live.png', '300 × 200')
  await zoom().click()
  await fs.writeFile(file, png(200, 300, () => [217, 130, 43, 255]))
  await expect(vis('editor-changed-outside')).toBeVisible()
  await expect(facts()).toContainText('300 × 200')
  expect(await pixel(5, 5)).toEqual([36, 87, 63])
  await saveShot(SHOTS, page, '08-changed')
  await vis('editor-reload').click()
  await expect(facts()).toContainText('200 × 300')
  expect(await pixel(5, 5)).toEqual([217, 130, 43])
  await expect(zoom()).toHaveText('100%')
  await expect(vis('editor-changed-outside')).toHaveCount(0)
  await fs.rm(file)
  await expect(pane().getByText('This file no longer exists on disk')).toBeVisible()
  await expect(pane()).not.toContainText('Saving will recreate it')
  await expect(picture()).toBeVisible()
})

test('a changed picture: Reload keeps the place, Dismiss lasts until the next change, out of sight it waits', async () => {
  const file = abs('shots/zz-tall.png')
  const paint = (r: number): Promise<void> => fs.writeFile(file, png(1200, 3000, () => [r, 0, 0, 255]))
  const notice = (): Locator => vis('editor-changed-outside')
  const top = (): Promise<number> => vis('picture-view').evaluate((el) => el.scrollTop)
  await paint(10)
  await expect(treeNode('shots/zz-tall.png')).toBeVisible()
  await open('shots/zz-tall.png', '1200 × 3000')
  await zoom().click()
  await expect(zoom()).toHaveText('100%')
  await vis('picture-view').evaluate((el) => (el.scrollTop = 700))
  expect(await top()).toBe(700)

  await paint(20)
  await expect(notice()).toBeVisible()
  await vis('editor-reload').click()
  await expect.poll(async () => (await pixel(5, 5))[0]).toBe(20)
  await expect(notice()).toHaveCount(0)
  expect(await top()).toBe(700)

  await paint(30)
  await vis('editor-dismiss-change').click()
  await fs.writeFile(abs('shots/zz-beside.txt'), 'x')
  await expectQuiet(async () => {
    await expect(notice()).toHaveCount(0)
    expect((await pixel(5, 5))[0]).toBe(20)
  }, 1000)
  await paint(40)
  await expect(notice()).toBeVisible()
  await vis('editor-dismiss-change').click()

  const { id } = await active()
  await page.evaluate((p) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, 'welcome.md'), alpha)
  await expect.poll(async () => (await active()).id).not.toBe(id)
  await paint(50)
  await page.evaluate(({ p, id }) => window.__pomadeStores.useTabsStore.getState().setActive(p, id), { p: alpha, id })
  await expect(notice()).toBeVisible()
  expect((await pixel(5, 5))[0]).toBe(20)
  expect(await top()).toBe(700)
  await vis('editor-reload').click()
  await expect.poll(async () => (await pixel(5, 5))[0]).toBe(50)
  expect(await top()).toBe(700)
})

test('a picture of 20 megapixels opens and zooms without freezing the window', async () => {
  // Noise compresses badly: a file of tens of megabytes.
  let seed = 1
  const noise = (): number => (seed = (seed * 48271) % 2147483647) & 255
  await fs.mkdir(abs('large'))
  await fs.writeFile(abs('large/photo.png'), png(5472, 3648, () => [noise(), noise(), noise(), 255]))
  expect((await fs.stat(abs('large/photo.png'))).size).toBeGreaterThan(10_000_000)
  await treeNode('large').click()
  await page.evaluate(() => {
    let last = performance.now()
    window.__longestFrame = 0
    const frame = (): void => {
      const now = performance.now()
      window.__longestFrame = Math.max(window.__longestFrame, now - last)
      last = now
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  await treeNode('large/photo.png').click()
  await expect(facts()).toContainText('5472 × 3648', { timeout: 20_000 })
  await zoom().click()
  await expect(zoom()).toHaveText('100%')
  await vis('picture-view').evaluate((el) => el.scrollBy(500, 500))
  await zoom().click()
  await expect(zoom()).toHaveText('Fit')
  const longest = await page.evaluate(() => window.__longestFrame)
  console.log(`20 megapixels: longest frame ${Math.round(longest)} ms`)
  expect(longest).toBeLessThan(1000)
})
