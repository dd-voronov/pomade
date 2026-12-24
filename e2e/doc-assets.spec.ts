// modules: editor, tabs, filetree
// Pomade E-060 e2e — the pictures and files a markdown document names, in Live and Rendered: a working link
// shows its picture or the block of its file, a broken one stays a chip with a note and is corrected in
// place, and both follow the files on disk. Screenshots: POMADE_TEST_SHOTS=<folder>.

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { launchAppPage } from './fixtures/app'
import { present } from './fixtures/assert'
import { PICTURES, png } from './fixtures/pictures'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, resetTabs, setEditorMode, tabsOf, waitCaretRegistered, waitEditorModeSettled } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const DIR = 'Projects/alpha/docs'
const MODES = ['live', 'rendered'] as const
/** ArrowLeft presses from a paragraph's start to the end of the one before: Live has the empty line too. */
const STEPS_BACK = { live: 2, rendered: 1 }

const plain = (width: number, height: number): Buffer => png(width, height, (x) => (x % 40 < 20 ? [36, 87, 63, 255] : [217, 130, 43, 255]))

let fixture: Fixture
let app: ElectronApplication
let page: Page
let alpha: string

const abs = (rel: string): string => join(fixture.workspaceRoot, DIR, rel)
const vis = (testId: string): Locator => page.locator(`[data-testid="${testId}"]:visible`)
const pictures = (): Locator => vis('asset-picture')
const note = (): Locator => vis('asset-note')
const box = async (at: Locator): Promise<{ x: number; y: number; width: number; height: number }> =>
  present(await at.boundingBox(), 'its box')
const editable = (): Locator => page.locator('[data-testid="editor-pane"]:visible [contenteditable="true"]').first()
const activePath = async (): Promise<string | undefined> => {
  const id = await activeIdOf(page, alpha)
  return (await tabsOf(page, alpha)).find((t) => t.id === id)?.path
}

/** Write a document and open it. */
const open = async (name: string, text: string, mode: 'raw' | 'live' | 'rendered'): Promise<void> => {
  await fs.writeFile(abs(name), text)
  await page.getByTestId(`tree-node-${DIR}/${name}`).click()
  await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', `${DIR}/${name}`)
  await setEditorMode(page, mode)
  await waitEditorModeSettled(page)
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  alpha = fixture.projects.alpha
  await fs.mkdir(abs('img'), { recursive: true })
  await fs.mkdir(join(fixture.workspaceRoot, 'Projects/alpha/shared'))
  await fs.mkdir(join(fixture.workspaceRoot, 'Projects/beta/old'))
  await fs.writeFile(abs('img/wide.png'), plain(1600, 900))
  await fs.writeFile(abs('img/small.png'), plain(200, 100))
  await fs.writeFile(abs('img/tall.png'), plain(400, 2000))
  await fs.writeFile(abs('img/damaged.png'), 'not a picture at all')
  await fs.writeFile(abs('img/plan.pdf'), Buffer.alloc(2500 * 1024))
  await fs.writeFile(abs('img/steps.md'), '# Steps\n')
  await fs.writeFile(join(fixture.workspaceRoot, 'Projects/alpha/shared/logo.svg'), PICTURES.svg.bytes)
  await fs.writeFile(join(fixture.workspaceRoot, 'Projects/alpha/shared/moved.png'), plain(300, 150))
  await fs.writeFile(join(fixture.workspaceRoot, 'Projects/alpha/shared/twice.png'), plain(30, 15))
  await fs.writeFile(join(fixture.workspaceRoot, 'Projects/beta/old/twice.png'), plain(30, 15))
  ;({ app, page } = await launchAppPage(fixture))
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${alpha}`).click()
  await page.getByTestId(`tree-node-${DIR}`).click()
  await expect(page.getByTestId(`tree-node-${DIR}/img`)).toBeVisible()
})

test.beforeEach(async () => {
  await resetTabs(page, alpha)
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
})

for (const mode of MODES) {
  test(`${mode}: a picture is as wide as the text, at its own size at most and 500 px tall at most, and follows the width`, async () => {
    await open(`sizes-${mode}.md`, '# Sizes\n\nWide:\n\n![w](img/wide.png)\n\nSmall:\n\n![s](img/small.png)\n\nTall:\n\n![t](img/tall.png)\n\nFrom the root: ![l](shared/logo.svg)\n', mode)
    await expect(pictures()).toHaveCount(4)
    const [wide, small, tall, logo] = await Promise.all([0, 1, 2, 3].map((i) => box(pictures().nth(i))))
    expect(wide.width / wide.height).toBeCloseTo(16 / 9, 1)
    expect(wide.height).toBeLessThanOrEqual(500.5)
    expect([small.width, small.height]).toEqual([200, 100])
    expect(tall.height).toBeCloseTo(500, 0)
    expect(tall.width).toBeCloseTo(100, 0)
    expect(logo.width).toBeCloseTo(320, 0)
    expect(new Set([wide.x, small.x, tall.x, logo.x].map(Math.round)).size).toBe(1)
    await saveShot(SHOTS, page, `01-sizes-${mode}`)

    const size = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })))
    await app.evaluate(({ BrowserWindow }, { width, height }) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), { width: 900, height: size.height })
    await expect.poll(async () => (await box(pictures().first())).width).toBeLessThan(wide.width - 50)
    const narrow = await box(pictures().first())
    expect(narrow.width / narrow.height).toBeCloseTo(16 / 9, 1)
    expect((await box(pictures().nth(1))).width).toBe(200)
    await saveShot(SHOTS, page, `02-narrow-${mode}`)
    await app.evaluate(({ BrowserWindow }, { width, height }) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), size)
  })

  test(`${mode}: another file is a grey block; one Pomade cannot show says so, a text opens`, async () => {
    await open(`files-${mode}.md`, 'Files\n\n![plan](img/plan.pdf)\n\n![steps](img/steps.md)\n\n![damaged](img/damaged.png)\n', mode)
    const block = (name: string): Locator => vis('asset-file').filter({ hasText: name })
    await expect(block('plan.pdf').getByTestId('asset-facts')).toHaveText('PDF · 2.4 MB')
    await expect(block('steps.md').getByTestId('asset-facts')).toHaveText('MD · 8 bytes')
    await expect(block('damaged.png').getByTestId('asset-facts')).toHaveText('Can’t be shown')
    await block('plan.pdf').click()
    await expect(page.getByTestId('asset-file-note')).toContainText('Pomade can’t show PDF files yet.')
    await saveShot(SHOTS, page, `03-files-${mode}`)
    await page.getByTestId('asset-reveal').click()
    await expect(page.getByTestId('asset-file-note')).toHaveCount(0)
    await expect
      .poll(() => app.evaluate(() => (globalThis.__pomadeRevealedPaths ?? []).at(-1) as string | undefined))
      .toMatch(/\/docs\/img\/plan\.pdf$/)

    await block('damaged.png').click()
    await expect(page.getByTestId('picture-popup').getByTestId('picture-failed')).toContainText('The file is damaged')
    await page.keyboard.press('Escape')
    await block('steps.md').click()
    await expect.poll(activePath).toBe(`${DIR}/img/steps.md`)
  })

  test(`${mode}: a moved file shows no picture, says where it is and opens in a tab; several offer a choice`, async () => {
    await open(`moved-${mode}.md`, 'Moved\n\n![m](img/moved.png)\n\n![t](img/twice.png)\n', mode)
    await expect(note()).toHaveText([/^Moved: found in shared\/·Update link·↗$/, /^Moved: several files have this name·↗$/])
    await expect(pictures()).toHaveCount(0)
    await saveShot(SHOTS, page, `04-moved-${mode}`)
    await note().nth(1).getByTestId('asset-open').click()
    await expect(page.getByTestId('editor-link-picker')).toBeVisible()
    await page.keyboard.press('Escape')
    await note().first().getByTestId('asset-open').click()
    await expect.poll(activePath).toBe('Projects/alpha/shared/moved.png')
  })

  test(`${mode}: a link that finds nothing is corrected in its box, as one undo step; alt and title stay`, async () => {
    const file = `fix-${mode}.md`
    const text = '# Fix\n\n![A chart](img/nowhere.png "Last year")\n\nThe end.\n'
    await open(file, text, mode)
    await expect(note()).toHaveText('Not found')
    const input = page.getByTestId('link-popover-url')
    await vis('image-chip').click()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('img/nowhere.png')
    await saveShot(SHOTS, page, `05-fix-${mode}`)
    await input.fill('img/else.png')
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
    await expect(note()).toHaveText('Not found')

    await vis('image-chip').click()
    await input.fill('img/small.png')
    await page.keyboard.press('Enter')
    await expect(input).toHaveCount(0)
    await expect(pictures()).toHaveCount(1)
    await expect(note()).toHaveCount(0)
    await page.keyboard.press('Meta+s')
    await expect.poll(() => fs.readFile(abs(file), 'utf8')).toBe(text.replace('nowhere', 'small'))
    await page.keyboard.press('Meta+z')
    await expect(note()).toHaveText('Not found')
    await page.keyboard.press('Meta+s')
    await expect.poll(() => fs.readFile(abs(file), 'utf8')).toBe(text)
  })

  test(`${mode}: the picture follows its file: it appears, changes, moves away and comes back`, async () => {
    const shot = `late-${mode}.png`
    await open(`late-${mode}.md`, `Late\n\n![late](img/${shot})\n`, mode)
    await expect(note()).toHaveText('Not found')
    await fs.writeFile(abs(`img/${shot}`), plain(120, 60))
    await expect(pictures()).toHaveCount(1)
    expect((await box(pictures())).width).toBe(120)
    await fs.writeFile(abs(`img/${shot}`), plain(240, 60))
    await expect.poll(async () => (await box(pictures())).width).toBe(240)
    await fs.rename(abs(`img/${shot}`), abs(shot))
    await expect(note()).toHaveText(/^Moved: found in docs\//)
    await fs.rename(abs(shot), abs(`img/${shot}`))
    await expect(pictures()).toHaveCount(1)
    await fs.rm(abs(`img/${shot}`))
    await expect(note()).toHaveText('Not found')
  })

  test(`${mode}: in a line of text an image is a chip, and typing after a picture makes it one`, async () => {
    await open(`inline-${mode}.md`, 'The ![s](img/small.png) is small.\n\nIt reads well: ![s](img/small.png)\n\nThe end.\n', mode)
    await expect(vis('image-chip')).toHaveCount(1)
    await expect(pictures()).toHaveCount(1)
    await saveShot(SHOTS, page, `06-inline-${mode}`)
    // From the start of "The end." back to the end of the picture's line.
    await editable().getByText('The end.').click({ position: { x: 1, y: 8 } })
    await waitCaretRegistered(page)
    await page.keyboard.press('Meta+ArrowLeft')
    for (let i = 0; i < STEPS_BACK[mode]; i++) await page.keyboard.press('ArrowLeft')
    await page.keyboard.type(' yes')
    await expect(pictures()).toHaveCount(0)
    await expect(vis('image-chip')).toHaveCount(2)
  })

  test(`${mode}: clicks below pictures put the caret on the line that was clicked`, async () => {
    const lines = Array.from({ length: 12 }, (_, i) => `![w](img/wide.png)\n\nLine number ${i}.`)
    const file = `clicks-${mode}.md`
    const text = `${lines.join('\n\n')}\n`
    await open(file, text, mode)
    const line = editable().getByText('Line number 7.')
    await expect(async () => {
      await vis(mode === 'live' ? 'live-scroll' : 'md-scroll').evaluate((el) => (el.scrollTop += 600))
      await expect(line).toBeInViewport({ timeout: 100 })
    }).toPass()
    await line.click()
    await waitCaretRegistered(page)
    await page.keyboard.press('Meta+ArrowRight')
    await page.keyboard.type(' Here.')
    await page.keyboard.press('Meta+s')
    await expect.poll(() => fs.readFile(abs(file), 'utf8')).toBe(text.replace('Line number 7.', 'Line number 7. Here.'))
  })
}

for (const mode of MODES) {
  test(`${mode}: Show as block turns a link into the file’s block, on its own line, and Show as link turns it back`, async () => {
    const file = `block-${mode}.md`
    const text = '# Blocks\n\nSee [the plan](img/plan.pdf) for more\n\nimg/small.png\n'
    await open(file, text, mode)
    const saved = async (expected: string): Promise<void> => {
      await page.keyboard.press('Meta+s')
      await expect.poll(() => fs.readFile(abs(file), 'utf8')).toBe(expected)
    }
    await editable().getByText('the plan').click()
    await expect(page.getByTestId('link-popover-block')).toBeVisible()
    await saveShot(SHOTS, page, `07-link-box-${mode}`)
    await page.getByTestId('link-popover-block').click()
    await expect(vis('asset-file').filter({ hasText: 'plan.pdf' })).toBeVisible()
    await saveShot(SHOTS, page, `08-block-${mode}`)
    const blocked = text.replace('See [the plan](img/plan.pdf) for', 'See\n![the plan](img/plan.pdf)\nfor')
    await saved(blocked)
    await page.keyboard.press('Meta+z')
    await saved(text)

    // A bare path.
    await editable().getByText('img/small.png').click()
    await page.getByTestId('link-popover-block').click()
    await expect(pictures()).toHaveCount(1)
    await saved(text.replace('\nimg/small.png', '\n![small.png](img/small.png)'))
    await pictures().click({ button: 'right' })
    await expect(page.getByTestId('menu-show-as-link')).toBeVisible()
    await saveShot(SHOTS, page, `09-menu-${mode}`)
    await page.getByTestId('menu-show-as-link').click()
    await expect(pictures()).toHaveCount(0)
    await saved(text.replace('\nimg/small.png', '\n[small.png](img/small.png)'))
    await page.keyboard.press('Meta+z')
    await expect(pictures()).toHaveCount(1)
  })

  test(`${mode}: the box of a file’s block has Show as link; an ordinary place has no such item`, async () => {
    const file = `unblock-${mode}.md`
    await open(file, 'Files here\n\n![](img/plan.pdf)\n', mode)
    await vis('asset-file').click()
    await saveShot(SHOTS, page, `10-file-box-${mode}`)
    await page.getByTestId('asset-to-link').click()
    await expect(vis('asset-file')).toHaveCount(0)
    await page.keyboard.press('Meta+s')
    await expect.poll(() => fs.readFile(abs(file), 'utf8')).toBe('Files here\n\n[plan.pdf](img/plan.pdf)\n')
    await editable().getByText('Files here').click({ button: 'right' })
    await expect(page.getByTestId('editor-context-menu')).toBeVisible()
    await expect(page.getByTestId('menu-show-as-link')).toHaveCount(0)
    await page.keyboard.press('Escape')
  })

  test(`${mode}: Show as block is not offered for a web address, a folder, a missing file, a wikilink or in a heading`, async () => {
    await open(
      `no-block-${mode}.md`,
      '# Head [one](img/small.png)\n\n[two](https://example.com/a.png)\n\n[three](img)\n\n[four](img/gone.png)\n\n[[steps]]\n\n[six](img/small.png)\n',
      mode
    )
    for (const text of ['one', 'two', 'three', 'four', 'steps']) {
      await editable().getByText(text).first().click()
      await expect(page.getByTestId('link-popover')).toBeVisible()
      await expectQuiet(() => expect(page.getByTestId('link-popover-block')).toHaveCount(0), 300)
      await page.keyboard.press('Escape')
    }
    await editable().getByText('six').click()
    await expect(page.getByTestId('link-popover-block')).toBeVisible()
  })
}

test('Rendered: an image in a table cell is a chip', async () => {
  await open('table.md', '| a |\n| --- |\n| ![s](img/small.png) |\n', 'rendered')
  await expect(vis('image-chip')).toHaveCount(1)
  await expect(pictures()).toHaveCount(0)
})

test('Raw shows the text', async () => {
  await open('raw.md', '![s](img/small.png)\n', 'raw')
  await expect(vis('asset')).toHaveCount(0)
  await expect(editable()).toContainText('![s](img/small.png)')
})
