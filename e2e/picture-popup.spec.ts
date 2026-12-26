// modules: editor, browser, tabs
// Pomade E-055 / T-378 e2e — a picture opens in a popup over what is being read: from its chip in Live and
// Rendered, back to the same place in the document, neither view changing a byte; a list of pictures; and
// the keyboard over a picture tab and over a web page. Screenshots: POMADE_TEST_SHOTS=<folder>.

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { launchAppPage } from './fixtures/app'
import { present } from './fixtures/assert'
import { goTo, newBrowserTab, runInPage } from './fixtures/browser-pages'
import { HEIC, LOGO_SVG, PICTURES, chart } from './fixtures/pictures'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, resetTabs, setEditorMode, tabsOf, waitCaretRegistered, waitEditorModeSettled, type TabSnap } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const DIR = 'Projects/alpha'
const CHART = `${DIR}/shots/chart.png`

const filler = (from: number): string =>
  Array.from({ length: 40 }, (_, i) => `Paragraph ${from + i} of the season notes.\n`).join('\n')
const NOTES = `# Season notes\n\n${filler(1)}\nMay beat April. The chart from the last run: ![yield chart](shots/chart.png) shows it.\n\n${filler(41)}`

let fixture: Fixture
let app: ElectronApplication
let page: Page
let alpha: string
const web = new WebServer()

const abs = (rel: string): string => join(fixture.workspaceRoot, DIR, rel)
const vis = (testId: string): Locator => page.locator(`[data-testid="${testId}"]:visible`)
const popup = (): Locator => page.getByTestId('picture-popup')
const inPopup = (testId: string): Locator => popup().getByTestId(testId)
const name = (): Locator => inPopup('picture-popup-name')
const chip = (label: string): Locator => vis('image-chip').filter({ hasText: label })
const editable = (): Locator => page.locator('[data-testid="editor-pane"]:visible [contenteditable="true"]').first()

const active = async (): Promise<TabSnap> => {
  const id = await activeIdOf(page, alpha)
  return present((await tabsOf(page, alpha)).find((t) => t.id === id), 'the active tab')
}
const openDoc = async (rel: string, mode?: 'raw' | 'live' | 'rendered'): Promise<void> => {
  await page.getByTestId(`tree-node-${DIR}/${rel}`).click()
  await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', `${DIR}/${rel}`)
  if (!mode) return
  await setEditorMode(page, mode)
  await waitEditorModeSettled(page)
}
/** Scroll the document to its chip: Live draws only the lines near the view. */
const scrollToChip = async (): Promise<void> => {
  await expect(async () => {
    await vis('editor-pane').locator('[data-testid="live-scroll"], [data-testid="md-scroll"]').evaluate((el) => {
      const chip = el.querySelector('[data-testid="image-chip"]')
      if (chip) chip.scrollIntoView({ block: 'center' })
      else el.scrollTop += el.clientHeight
    })
    // A view that has just been switched to puts its own reading position back a moment later.
    // eslint-disable-next-line playwright/no-wait-for-timeout -- the wait for that moment; the check after it decides
    await page.waitForTimeout(150)
    await expect(chip('chart.png')).toBeInViewport({ timeout: 100 })
  }).toPass()
}
const showList = (names: string[], start = 0): Promise<void> =>
  page.evaluate(
    ({ paths, start }) => window.__pomadeStores.showPictures(paths.map((path) => ({ path })), { start }),
    { paths: names.map((n) => `${DIR}/${n}`), start }
  )
const menuClick = (id: string): Promise<void> =>
  app.evaluate(({ Menu }, id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.click(), id)
const copied = (): Promise<[number, number] | null> =>
  app.evaluate(({ nativeImage }) => {
    const png = globalThis.__pomadeCopiedPicture
    globalThis.__pomadeCopiedPicture = undefined
    const size = png && nativeImage.createFromBuffer(Buffer.from(png)).getSize()
    return size ? [size.width, size.height] : null
  })
const focusIn = (testId: string): Promise<boolean> =>
  page.evaluate(
    (id) => !!document.activeElement?.closest(`[data-testid="${id}"]`),
    testId
  )

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  alpha = fixture.projects.alpha
  await web.start()
  await fs.mkdir(abs('shots'))
  await fs.writeFile(abs('shots/chart-old.png'), chart([140, 240, 330, 200, 280]))
  await fs.writeFile(abs('shots/chart.png'), chart([220, 380, 300, 470, 390, 560]))
  await fs.writeFile(abs('shots/logo.svg'), LOGO_SVG)
  await fs.writeFile(abs('shots/two words.png'), PICTURES.png.bytes)
  await fs.writeFile(abs('shots/photo.heic'), HEIC)
  await fs.writeFile(abs('shots/broken.png'), 'not a picture at all')
  await fs.writeFile(abs('notes.md'), NOTES)
  await fs.writeFile(
    abs('chips.md'),
    [
      '# Chips',
      'A ![gone](shots/not-there.png) one.',
      `From the web: ![icon](${web.url('/icon.png')}).`,
      'A phone photo: ![photo](shots/photo.heic).',
      ''
    ].join('\n\n')
  )
  ;({ app, page } = await launchAppPage(fixture))
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${alpha}`).click()
  await page.getByTestId(`tree-node-${DIR}/shots`).click()
  await expect(page.getByTestId(`tree-node-${CHART}`)).toBeVisible()
})

test.beforeEach(async () => {
  await resetTabs(page, alpha)
})

test.afterAll(async () => {
  await app?.close()
  await web.stop()
  await fixture?.cleanup()
})

for (const mode of ['live', 'rendered'] as const) {
  test(`${mode}: a click on a chip opens the popup, and closing it goes back to the same place`, async () => {
    await openDoc('notes.md', mode)
    await scrollToChip()
    // The caret after "May", and the chip on screen.
    const line = editable().getByText('May beat April')
    await line.click({ position: { x: 4, y: 8 } })
    await waitCaretRegistered(page)
    await page.keyboard.press('Meta+ArrowLeft')
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
    const scroller = vis(mode === 'live' ? 'live-scroll' : 'md-scroll')
    const scrolled = await scroller.evaluate((el) => el.scrollTop)
    expect(scrolled).toBeGreaterThan(200)
    await saveShot(SHOTS, page, `01-chip-${mode}`)

    const closings: [string, () => Promise<void>][] = [
      ['Esc', () => page.keyboard.press('Escape')],
      ['a click beside it', () => page.mouse.click(20, 300)],
      ['Close', () => inPopup('picture-popup-close').click()]
    ]
    for (const [i, [how, close]] of closings.entries()) {
      await chip('chart.png').click()
      await expect(name()).toHaveText('chart.png')
      await expect(inPopup('picture-facts')).toContainText('1600 × 900 · ')
      await expect(inPopup('picture-zoom')).toHaveText('Fit')
      // One picture has nothing to step to.
      await expect(inPopup('picture-previous')).toHaveCount(0)
      await expect(inPopup('picture-next')).toHaveCount(0)
      await saveShot(SHOTS, page, `02-popup-${mode}`)
      await close()
      await expect(popup(), how).toHaveCount(0)
      await expect.poll(() => focusIn(mode === 'live' ? 'live-editor' : 'rendered-editor'), { message: how }).toBe(true)
      expect(await scroller.evaluate((el) => el.scrollTop), how).toBe(scrolled)
      await page.keyboard.type(String(i))
    }
    await expect(editable()).toContainText('May012 beat April')
    expect(await tabsOf(page, alpha)).toHaveLength(1)
    for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace')
    await page.keyboard.press('Meta+s')
    await expect(editable()).toContainText('May beat April')

    // Cmd+click, the button and the menu open the tab.
    for (const open of [
      () => chip('chart.png').click({ modifiers: ['Meta'] }),
      async () => {
        await chip('chart.png').click()
        await inPopup('picture-popup-open').click()
      },
      async () => {
        await chip('chart.png').click()
        await inPopup('picture').click({ button: 'right' })
        await expect(page.getByTestId('picture-menu').getByRole('menuitem')).toHaveText([
          'Open in a new tab',
          /^Copy image/,
          'Copy path',
          'Reveal in Finder'
        ])
        await saveShot(SHOTS, page, `03-menu-${mode}`)
        await page.getByTestId('picture-open-tab').click()
      }
    ]) {
      await open()
      await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', CHART)
      await expect(popup()).toHaveCount(0)
      // The keyboard is the tab's.
      await expect.poll(() => focusIn('editor-pane')).toBe(true)
      await page.evaluate(
        ({ p, id }) => window.__pomadeStores.useTabsStore.getState().closeTab(p, id),
        { p: alpha, id: (await active()).id }
      )
      await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', `${DIR}/notes.md`)
    }
  })

  test(`${mode}: neither the chip nor the popup changes a byte of the document`, async () => {
    const text = [
      '# Pictures',
      'Plain ![chart](shots/chart.png), titled ![old](shots/chart-old.png "Last year"), no alt ![](shots/logo.svg).',
      'Spaces ![two](<shots/two words.png>) and ![two](shots/two%20words.png).',
      '![alone](shots/chart.png)',
      '- In a list: ![logo](shots/logo.svg)',
      'The end.\n'
    ].join('\n\n')
    const file = `bytes-${mode}.md`
    await fs.writeFile(abs(file), text)
    await expect(page.getByTestId(`tree-node-${DIR}/${file}`)).toBeVisible()
    await openDoc(file, mode)
    await expect(vis('image-chip')).toHaveText([
      '🖼chart.png',
      '🖼chart-old.png',
      '🖼logo.svg',
      '🖼two words.png',
      '🖼two%20words.png'
    ])
    // Those that end their line are shown in place.
    await expect(vis('asset-picture')).toHaveCount(2)
    // The icon is inside its chip.
    const inside = await vis('image-chip').evaluateAll((chips) =>
      chips.map((c) => c.firstElementChild!.getBoundingClientRect().left >= c.getBoundingClientRect().left && getComputedStyle(c).textIndent === '0px')
    )
    expect(inside).not.toContain(false)
    await saveShot(SHOTS, page, `04-chips-${mode}`)
    for (const [i, size] of ['1600 × 900', '1600 × 900', '320 × 320', '8 × 6', '8 × 6'].entries()) {
      await vis('image-chip').nth(i).click()
      await expect(inPopup('picture-facts')).toContainText(size)
      await page.keyboard.press('Escape')
      await expect(popup()).toHaveCount(0)
    }
    for (const [i, size] of ['1600 × 900', '320 × 320'].entries()) {
      await vis('asset-picture').nth(i).click()
      await expect(inPopup('picture-facts')).toContainText(size)
      await page.keyboard.press('Escape')
      await expect(popup()).toHaveCount(0)
    }
    await expectQuiet(async () => expect(await active()).toMatchObject({ dirty: false }), 500)
    await page.keyboard.press('Meta+s')
    await expect.poll(() => fs.readFile(abs(file), 'utf8')).toBe(text)
    // An edit beside them leaves them as they are.
    await editable().getByText('The end.').click()
    await page.keyboard.press('Meta+ArrowRight')
    await page.keyboard.type(' Again.')
    await expect.poll(async () => (await active()).dirty).toBe(true)
    await page.keyboard.press('Meta+s')
    await expect.poll(() => fs.readFile(abs(file), 'utf8')).toBe(text.replace('The end.', 'The end. Again.'))
  })

  test(`${mode}: a missing file says so, a web address opens where web links do, a file no view shows says so`, async () => {
    await openDoc('chips.md', mode)
    await expect(vis('asset-note')).toHaveText('Not found')
    await chip('not-there.png').click()
    await expect(page.getByTestId('link-popover-url')).toHaveValue('shots/not-there.png')
    await saveShot(SHOTS, page, `05-missing-${mode}`)
    expect(await tabsOf(page, alpha)).toHaveLength(1)

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('link-popover')).toHaveCount(0)
    await chip('photo.heic').click()
    await expect(page.getByTestId('asset-file-note')).toContainText('Pomade can’t show HEIC files yet.')
    await expect(popup()).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('asset-file-note')).toHaveCount(0)

    await chip('icon.png').click()
    await expect.poll(async () => (await active()).url).toBe(web.url('/icon.png'))
    await expect(popup()).toHaveCount(0)
  })
}

test('Raw shows only the text of an image', async () => {
  await openDoc('notes.md', 'raw')
  await expect(vis('image-chip')).toHaveCount(0)
})

test('a list steps with the arrows and the buttons, and around; a gone and a damaged file say so', async () => {
  await openDoc('notes.md', 'live')
  await showList(['shots/chart.png', 'shots/logo.svg', 'shots/gone.png', 'shots/broken.png'], 1)
  await expect(name()).toHaveText('logo.svg')
  await expect(inPopup('picture-place')).toHaveText('2 of 4')
  await expect(inPopup('picture-facts')).toContainText('320 × 320')
  await inPopup('picture-zoom').click()
  await expect(inPopup('picture-zoom')).toHaveText('100%')
  await saveShot(SHOTS, page, '06-list')
  await page.keyboard.press('ArrowLeft')
  await expect(name()).toHaveText('chart.png')
  await expect(inPopup('picture-facts')).toContainText('1600 × 900')
  await expect(inPopup('picture-zoom')).toHaveText('Fit')
  await page.keyboard.press('ArrowLeft')
  await expect(name()).toHaveText('broken.png')
  await expect(inPopup('picture-failed')).toContainText('The file is damaged')
  await expect(inPopup('refusal-reveal')).toBeVisible()
  await inPopup('picture-previous').click()
  await expect(inPopup('picture-failed')).toContainText('No file at Projects/alpha/shots/gone.png')
  await expect(inPopup('refusal-reveal')).toHaveCount(0)
  await saveShot(SHOTS, page, '07-gone')
  await inPopup('picture-next').click()
  await inPopup('picture-next').click()
  await expect(name()).toHaveText('chart.png')
  await expect(inPopup('picture')).toBeVisible()
  // Esc closes the menu, then the popup.
  await inPopup('picture').click({ button: 'right' })
  await expect(page.getByTestId('picture-menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('picture-menu')).toHaveCount(0)
  await expect(popup()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(popup()).toHaveCount(0)
})

test('over a picture tab the popup has the arrows, Cmd+C and the zoom, and gives them back', async () => {
  await page.getByTestId(`tree-node-${CHART}`).click()
  const tabFacts = vis('editor-pane').getByTestId('picture-facts')
  const tabZoom = vis('editor-pane').getByTestId('picture-zoom')
  await expect(tabFacts).toContainText('1600 × 900')
  await showList(['shots/logo.svg', 'shots/two words.png'])
  await expect(inPopup('picture-facts')).toContainText('320 × 320')
  await page.keyboard.press('Meta+c')
  await expect.poll(copied).toEqual([320, 320])
  await expect(async () => {
    await menuClick('menu-zoom-in')
    await expect(inPopup('picture-zoom')).toHaveText(/%/, { timeout: 500 })
  }).toPass()
  await page.keyboard.press('ArrowRight')
  await expect(name()).toHaveText('two words.png')
  await expect(tabZoom).toHaveText('Fit')
  await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', CHART)

  await page.keyboard.press('Escape')
  await expect(popup()).toHaveCount(0)
  await expect.poll(() => focusIn('picture-body')).toBe(true)
  await page.keyboard.press('Meta+c')
  await expect.poll(copied).toEqual([1600, 900])
  await expect(async () => {
    await menuClick('menu-zoom-in')
    await expect(tabZoom).toHaveText(/%/, { timeout: 500 })
  }).toPass()
  await page.keyboard.press('ArrowRight')
  await expect(tabFacts).toContainText('320 × 320')
})

test('Cmd+C copies the picture though text is selected in the document beneath', async () => {
  await openDoc('notes.md', 'live')
  await editable().getByText('Season notes', { exact: true }).dblclick()
  await showList(['shots/logo.svg'])
  await expect(inPopup('picture-facts')).toContainText('320 × 320')
  expect(await page.evaluate(() => document.getSelection()?.toString())).toMatch(/\w/)
  await page.keyboard.press('Meta+c')
  await expect.poll(copied).toEqual([320, 320])
  await page.keyboard.press('Escape')
})

test('it draws over a web page and holds the keyboard, which the page gets back', async () => {
  const id = await newBrowserTab(page, alpha)
  await goTo(page, web.url('/greedy'))
  await expect.poll(async () => (await active()).url).toBe(web.url('/greedy'))
  await expect.poll(() => focusIn(`browser-page-${id}`)).toBe(true)
  const keysOfPage = (): Promise<string[]> => runInPage(app, page, id, 'gotKeys.splice(0)')
  await expect.poll(() => runInPage(app, page, id, 'document.readyState')).toBe('complete')

  // What the keyboard sends reaches the page now.
  await page.keyboard.press('a')
  await expect.poll(keysOfPage).toContain('KeyA')
  await showList(['shots/chart.png', 'shots/logo.svg'])
  await expect(inPopup('picture-facts')).toContainText('1600 × 900')
  await expect.poll(() => focusIn('picture-popup')).toBe(true)
  await saveShot(SHOTS, page, '08-over-a-page')
  // On top at its middle, where the page is beneath.
  expect(
    await popup().evaluate((el) => {
      const box = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
    })
  ).toBe(true)

  // The tab asks for the keyboard, and so does the page itself.
  await page.evaluate((id) => (document.querySelector(`[data-testid="browser-page-${id}"]`) as HTMLElement).focus(), id)
  await expect.poll(() => focusIn('picture-popup')).toBe(true)
  await runInPage(app, page, id, "window.focus(); document.getElementById('note').focus()")
  await expect.poll(() => focusIn('picture-popup')).toBe(true)
  await page.keyboard.press('ArrowRight')
  await expect(name()).toHaveText('logo.svg')
  await page.keyboard.press('Escape')
  await expect(popup()).toHaveCount(0)
  expect(await keysOfPage()).toEqual([])
  await expect.poll(() => focusIn(`browser-page-${id}`)).toBe(true)
  await page.keyboard.press('b')
  await expect.poll(keysOfPage).toContain('KeyB')
})

test('another tab that comes on screen under the popup takes the keyboard when it closes', async () => {
  const id = await newBrowserTab(page, alpha)
  await goTo(page, web.url('/beds'))
  await expect.poll(async () => (await active()).url).toBe(web.url('/beds'))
  await openDoc('notes.md', 'live')
  await scrollToChip()
  await chip('chart.png').click()
  await expect(name()).toHaveText('chart.png')
  await page.evaluate(({ p, id }) => window.__pomadeStores.useTabsStore.getState().setActive(p, id), { p: alpha, id })
  await expect(vis(`browser-pane-${id}`)).toBeVisible()
  await expect(popup()).toBeVisible()
  // The page that comes on screen has the keyboard for an instant, and a key sent in it is the page's.
  await expect(async () => {
    await page.keyboard.press('Escape')
    await expect(popup()).toHaveCount(0, { timeout: 500 })
  }).toPass()
  await expect.poll(() => focusIn(`browser-page-${id}`)).toBe(true)
})
