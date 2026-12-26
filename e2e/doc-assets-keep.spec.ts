// modules: editor, filetree, tabs
// Pomade E-060 e2e — a markdown document and its assets stay together: Move, Copy and Update link on the note
// of a moved asset; a document moved, renamed into another folder or copied in Pomade, open or not; the delete
// dialog. Which files are a document's own, and what happens to each, is unit-tested (`doc-moves.unit.test.ts`).
// Screenshots: POMADE_TEST_SHOTS=<folder>.

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { existsSync, promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { launchAppPage } from './fixtures/app'
import { present } from './fixtures/assert'
import { png } from './fixtures/pictures'
import { saveShot, shotsDir } from './fixtures/shots'
import { resetTabs, setEditorMode, tabsOf, waitCaretRegistered, waitEditorModeSettled } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const DIR = 'Projects/alpha/docs'
const MODES = ['live', 'rendered'] as const
/** Live is made anew for a new path, without its undo steps: only what is typed after the move is taken back. */
const AFTER_MOVE = { live: { typed: '!', undone: 'Title typed' }, rendered: { typed: '', undone: 'Title' } }
const PIC = png(300, 150, (x) => (x % 40 < 20 ? [36, 87, 63, 255] : [217, 130, 43, 255]))
/** Names in the Trash of the machine that runs this must not meet those of another run. A real time of a day:
 *  Pomade takes no other name for one of its own. */
const RUN = new Date((Date.now() % 86_400) * 1000).toISOString().slice(11, 19).replaceAll(':', '')

let fixture: Fixture
let app: ElectronApplication
let page: Page
let alpha: string

/** The name Pomade gives an asset. */
const named = (own: string, ext = 'png'): string => `${own}-2026-12-24-${RUN}.${ext}`
const abs = (rel: string): string => join(fixture.workspaceRoot, DIR, rel)
const there = (rel: string): boolean => existsSync(abs(rel))
const read = (rel: string): Promise<string> => fs.readFile(abs(rel), 'utf8')
const put = async (rel: string, data: string | Buffer): Promise<void> => {
  await fs.mkdir(dirname(abs(rel)), { recursive: true })
  await fs.writeFile(abs(rel), data)
}
const vis = (testId: string): Locator => page.locator(`[data-testid="${testId}"]:visible`)
const node = (rel: string): Locator => page.getByTestId(`tree-node-${DIR}/${rel}`)
const editable = (): Locator => page.locator('[data-testid="editor-pane"]:visible [contenteditable="true"]').first()
const save = (): Promise<void> => page.keyboard.press('Meta+s')
const dirtyPaths = async (): Promise<string[]> =>
  (await tabsOf(page, alpha)).filter((t) => t.dirty).map((t) => String(t.path).slice(DIR.length + 1))

/** Folders of a test's own, open in the tree. */
const folders = async (...names: string[]): Promise<void> => {
  for (const name of names) {
    await fs.mkdir(abs(name), { recursive: true })
    await node(name).click()
    for (const child of await fs.readdir(abs(name))) await expect(node(`${name}/${child}`)).toBeVisible()
  }
}
const open = async (rel: string, mode: 'raw' | 'live' | 'rendered'): Promise<void> => {
  await node(rel).click()
  await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', `${DIR}/${rel}`)
  await setEditorMode(page, mode)
  await waitEditorModeSettled(page)
}
const typeAtEnd = async (line: string, text: string): Promise<void> => {
  await editable().getByText(line).first().click()
  await page.keyboard.press('End')
  await waitCaretRegistered(page)
  await page.keyboard.type(text)
}
const drag = async (rel: string, onto: string): Promise<void> => {
  const data = await page.evaluateHandle(() => new DataTransfer())
  const box = present(await node(onto).boundingBox(), 'the folder to drop on')
  const at = { dataTransfer: data, clientX: Math.round(box.x + box.width / 2), clientY: Math.round(box.y + box.height / 2) }
  await node(rel).dispatchEvent('dragstart', { dataTransfer: data })
  await node(onto).dispatchEvent('dragover', at)
  await node(onto).dispatchEvent('drop', at)
}
const menu = async (rel: string, item: string): Promise<void> => {
  await node(rel).click({ button: 'right' })
  await page.getByTestId(item).click()
}
const expectNoNotices = async (): Promise<void> => {
  // eslint-disable-next-line playwright/no-wait-for-timeout -- asserting an ABSENCE needs a settle window: the document and tree watchers fire within 200 ms
  await page.waitForTimeout(800)
  for (const id of ['editor-changed-outside', 'editor-changed-dirty', 'editor-missing']) await expect(vis(id)).toHaveCount(0)
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  alpha = fixture.projects.alpha
  await fs.mkdir(abs(''), { recursive: true })
  ;({ app, page } = await launchAppPage(fixture))
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${alpha}`).click()
  await page.getByTestId(`tree-node-${DIR}`).click()
})

test.beforeEach(async () => {
  await resetTabs(page, alpha)
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
  const trash = join(homedir(), '.Trash')
  const mine = (await fs.readdir(trash).catch(() => [])).filter((name) => name.includes(RUN))
  await Promise.all(mine.map((name) => fs.rm(join(trash, name), { force: true, recursive: true })))
})

for (const mode of MODES) {
  test(`${mode}: Move brings the file to the link’s own path, for every document that shows it`, async () => {
    const [a, b, pic] = [`mv-${mode}`, `mv-old-${mode}`, named(`mv-${mode}`)]
    await put(`${a}/note.md`, `Note\n\n![p](${pic})\n`)
    await put(`${b}/other.md`, `Other\n\n![p](${pic})\n`)
    await put(`${b}/${pic}`, PIC)
    await folders(a, b)
    await open(`${b}/other.md`, mode)
    await expect(vis('asset-picture')).toHaveCount(1)
    await open(`${a}/note.md`, mode)
    await expect(vis('asset-note')).toHaveText(new RegExp(`^Moved: found in docs/${b}/·Move·Copy·↗$`))
    await saveShot(SHOTS, page, `01-note-${mode}`)
    await vis('asset-fix-move').click()
    await expect(vis('asset-picture')).toHaveCount(1)
    expect([there(`${a}/${pic}`), there(`${b}/${pic}`)]).toEqual([true, false])
    expect(await read(`${a}/note.md`)).toBe(`Note\n\n![p](${pic})\n`)
    expect(await read(`${b}/other.md`)).toBe(`Other\n\n![p](../${a}/${pic})\n`)
    expect(await dirtyPaths()).toEqual([])
    await open(`${b}/other.md`, mode)
    await expect(vis('asset-picture')).toHaveCount(1)
    await expectNoNotices()
  })

  test(`${mode}: Copy beside the document writes the link anew, as one undo step`, async () => {
    const [a, b, pic] = [`cp-${mode}`, `cp-old-${mode}`, named(`cp-${mode}`)]
    await put(`${a}/note.md`, `Note\n\n![p](../gone/${pic})\n`)
    await put(`${b}/${pic}`, PIC)
    await folders(a, b)
    await open(`${a}/note.md`, mode)
    await typeAtEnd('Note', ' one')
    await vis('asset-fix-copy').click()
    await expect(vis('asset-picture')).toHaveCount(1)
    expect([there(`${a}/${pic}`), there(`${b}/${pic}`)]).toEqual([true, true])
    await expect(async () => {
      await save()
      expect(await read(`${a}/note.md`)).toBe(`Note one\n\n![p](${pic})\n`)
    }).toPass()
    await editable().click()
    await page.keyboard.press('Meta+z')
    await expect(async () => {
      await save()
      expect(await read(`${a}/note.md`)).toBe(`Note one\n\n![p](../gone/${pic})\n`)
    }).toPass()
  })

  test(`${mode}: a dragged document with unsaved edits brings its assets along and keeps its edits and undo`, async () => {
    const [a, b, own, shared] = [`drag-${mode}`, `drag-to-${mode}`, named(`own-${mode}`), named(`shared-${mode}`)]
    const text = `Title\n\n![o](${own})\n\n![s](${shared})\n`
    await put(`${a}/note.md`, text)
    await put(`${a}/other.md`, `![s](${shared})\n`)
    await put(`${a}/${own}`, PIC)
    await put(`${a}/${shared}`, PIC)
    await folders(a, b)
    await open(`${a}/note.md`, mode)
    await typeAtEnd('Title', ' typed')
    await expect.poll(dirtyPaths).toEqual([`${a}/note.md`])
    await drag(`${a}/note.md`, b)
    await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', `${DIR}/${b}/note.md`)
    const moved = text.replace(`(${shared})`, `(../${a}/${shared})`)
    await expect.poll(() => read(`${b}/note.md`).catch(() => '')).toBe(moved)
    expect([there(`${b}/${own}`), there(`${a}/${own}`), there(`${a}/${shared}`)]).toEqual([true, false, true])
    await expect(vis('asset-picture')).toHaveCount(2)
    await expectNoNotices()
    expect(await dirtyPaths()).toEqual([`${b}/note.md`])
    await saveShot(SHOTS, page, `02-dragged-${mode}`)

    await editable().getByText('Title typed').click()
    await expect(async () => {
      await save()
      expect(await read(`${b}/note.md`)).toBe(moved.replace('Title', 'Title typed'))
    }).toPass()
    // Undo never takes back the links Pomade wrote.
    await typeAtEnd('Title typed', AFTER_MOVE[mode].typed)
    const undone = moved.replace('Title', AFTER_MOVE[mode].undone)
    await expect(async () => {
      await page.keyboard.press('Meta+z')
      await save()
      expect(await read(`${b}/note.md`)).toBe(undone)
    }).toPass()
    await page.keyboard.press('Meta+z')
    await expect(vis('asset-picture')).toHaveCount(2)
    await expect(vis('asset-note')).toHaveCount(0)
    expect(there(`${a}/note.md`)).toBe(false)
  })
}

test('one folder for assets: Update link leads to the file, which stays', async () => {
  const pic = named('one')
  await put('one/note.md', `![p](${pic})\n`)
  await put(`one-pics/${pic}`, PIC)
  await folders('one')
  await open('one/note.md', 'live')
  await expect(vis('asset-note')).toHaveText(/·Move·Copy·↗$/)
  await page.evaluate(
    (folder) => window.__pomadeStores.useAppSettingsStore.getState().setAssets({ assetsPlace: 'folder', assetsFolder: folder }),
    `${DIR}/one-pics`
  )
  try {
    await expect(vis('asset-note')).toHaveText(/^Moved: found in docs\/one-pics\/·Update link·↗$/)
    await vis('asset-fix-link').click()
    await expect(vis('asset-picture')).toHaveCount(1)
    await expect(async () => {
      await save()
      expect(await read('one/note.md')).toBe(`![p](../one-pics/${pic})\n`)
    }).toPass()
    expect(there(`one-pics/${pic}`)).toBe(true)
  } finally {
    await page.evaluate(() => window.__pomadeStores.useAppSettingsStore.getState().setAssets({ assetsPlace: 'document', assetsFolder: '' }))
  }
})

test('Cut and Paste, a tab renamed into a folder, and a moved folder keep documents and assets together', async () => {
  const [p1, p2] = [named('p1'), named('p2')]
  await put('ways/one.md', `One\n\n![p](assets/${p1})\n`)
  await put('ways/sub/two.md', `Two\n\n![p](${p2}) ![c](../chart.png)\n`)
  await put(`ways/assets/${p1}`, PIC)
  await put(`ways/sub/${p2}`, PIC)
  await put('ways/chart.png', PIC)
  await folders('ways', 'ways-to')
  await menu('ways/one.md', 'menu-cut')
  await menu('ways-to', 'menu-paste')
  await expect.poll(() => there(`ways-to/assets/${p1}`)).toBe(true)
  await expect.poll(() => there('ways-to/one.md')).toBe(true)
  expect(await read('ways-to/one.md')).toBe(`One\n\n![p](assets/${p1})\n`)

  await open('ways-to/one.md', 'live')
  const tab = present((await tabsOf(page, alpha)).find((t) => t.path === `${DIR}/ways-to/one.md`), 'its tab')
  await page.getByTestId(`tab-${tab.id}`).click({ button: 'right' })
  await page.getByTestId('menu-tab-rename-doc').click()
  const input = page.getByTestId(`tab-rename-input-${tab.id}`)
  await input.fill('deep/uno.md')
  await input.press('Enter')
  await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', `${DIR}/ways-to/deep/uno.md`)
  await expect.poll(() => there(`ways-to/deep/assets/${p1}`)).toBe(true)
  await expect(vis('asset-picture')).toHaveCount(1)
  await expectNoNotices()

  await drag('ways/sub', 'ways-to')
  await expect.poll(() => read('ways-to/sub/two.md').catch(() => '')).toBe(`Two\n\n![p](${p2}) ![c](../../ways/chart.png)\n`)
  expect(there(`ways-to/sub/${p2}`)).toBe(true)
})

test('a copy in another folder shows the original’s files', async () => {
  const pic = named('orig')
  await put('orig/note.md', `![p](${pic})\n`)
  await put(`orig/${pic}`, PIC)
  await folders('orig', 'orig-to')
  await menu('orig/note.md', 'menu-copy')
  await menu('orig-to', 'menu-paste')
  await expect.poll(() => read('orig-to/note.md').catch(() => '')).toBe(`![p](../orig/${pic})\n`)
  expect(there(`orig/${pic}`)).toBe(true)
  expect(await read('orig/note.md')).toBe(`![p](${pic})\n`)
})

test('deleting a document asks about the assets only it uses; the ticked ones go with it', async () => {
  const [p1, p2, shared, pdf] = [named('d1'), named('d2'), named('d3'), named('d4', 'pdf')]
  const doc = `gone-${RUN}.md`
  await put(`del/${doc}`, `![1](${p1})\n![2](${p2})\n![3](${shared})\n![4](${pdf})\n`)
  await put('del/other.md', `[3](${shared})\n`)
  for (const name of [p1, p2, shared, pdf]) await put(`del/${name}`, PIC)
  await folders('del')
  const dialog = page.getByTestId('tree-delete-confirm')
  await menu(`del/${doc}`, 'menu-delete')
  await expect(dialog).toContainText(`Delete “${doc}”?`)
  await expect(dialog).toContainText('It goes to the Trash.')
  await expect(page.getByTestId('delete-assets')).toHaveText('Also delete its assetsPictures: 2Other files: 1')
  await expect(page.getByTestId('delete-assets-picture')).toBeChecked()
  await expect(page.getByTestId('delete-assets-file')).toBeChecked()
  await saveShot(SHOTS, page, '03-delete')
  await page.getByTestId('delete-confirm-cancel').click()
  expect(there(`del/${doc}`)).toBe(true)

  await menu(`del/${doc}`, 'menu-delete')
  await page.getByTestId('delete-assets-file').uncheck()
  await page.getByTestId('delete-confirm-ok').click()
  await expect.poll(() => [doc, p1, p2, shared, pdf].map((name) => there(`del/${name}`))).toEqual([false, false, false, true, true])
  await expect(node(`del/${p1}`)).toHaveCount(0)
})

test('a document without assets of its own goes at once; several ask once for all', async () => {
  const [plain, a, b, pa, pb] = [`plain-${RUN}.md`, `many-a-${RUN}.md`, `many-b-${RUN}.md`, named('ma'), named('mb')]
  await put(`many/${plain}`, 'No assets\n')
  await put(`many/${a}`, `![a](${pa})\n![b](${pb})\n`)
  await put(`many/${b}`, `![b](${pb})\n`)
  await put(`many/${pa}`, PIC)
  await put(`many/${pb}`, PIC)
  await folders('many')
  await menu(`many/${plain}`, 'menu-delete')
  await expect.poll(() => there(`many/${plain}`)).toBe(false)
  await expect(page.getByTestId('tree-delete-confirm')).toHaveCount(0)

  await node(`many/${a}`).click()
  await node(`many/${b}`).click({ modifiers: ['Meta'] })
  await menu(`many/${b}`, 'menu-delete')
  await expect(page.getByTestId('tree-delete-confirm')).toContainText('Delete 2 items?')
  await expect(page.getByTestId('delete-assets')).toHaveText('Also delete their assetsPictures: 2')
  await page.getByTestId('delete-confirm-ok').click()
  await expect.poll(() => [a, b, pa, pb].map((name) => there(`many/${name}`))).toEqual([false, false, false, false])
})
