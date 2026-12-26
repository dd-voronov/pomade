// modules: editor, filetree, core
// E-060 e2e — files pasted and dropped into a markdown document: saved beside it (or where the setting says),
// linked at the caret or the drop point in Raw, Live and Rendered, one undo step; what stays text; the refusals.
// The paste and drop events are made in the page, with files that have no path (a screenshot) or a real one (a
// file input's). What Finder and other apps really put on the clipboard is not covered here.
// Screenshots: POMADE_TEST_SHOTS=<folder>.

import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { launchAppPage } from './fixtures/app'
import { present } from './fixtures/assert'
import { chart } from './fixtures/pictures'
import { readSettingsJson } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { resetTabs, setEditorMode, waitCaretRegistered, waitEditorModeSettled } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { expectQuiet } from './fixtures/timing'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const DIR = 'Projects/alpha'
const STAMP = String.raw`\d{4}-\d{2}-\d{2}-\d{6}`
const MODES = ['raw', 'live', 'rendered'] as const
/** Raw shows the link's text. */
const SHOWN = { raw: 0, live: 1, rendered: 1 }

/** What a made paste or drop carries. */
interface Bring {
  /** A PNG with no path, as a screenshot is. */
  picture?: boolean
  text?: string
  html?: string
  /** Files on disk. */
  paths?: string[]
}

let fixture: Fixture
let app: ElectronApplication
let page: Page
let away: string

const vis = (testId: string): Locator => page.locator(`[data-testid="${testId}"]:visible`)
const editable = (): Locator => page.locator('[data-testid="editor-pane"]:visible [contenteditable="true"]').first()
const abs = (rel: string): string => join(fixture.workspaceRoot, DIR, rel)
const read = (rel: string): Promise<string> => fs.readFile(abs(rel), 'utf8')
const listed = async (dir: string): Promise<string[]> => (await fs.readdir(dir)).sort()

const openDoc = async (name: string, text: string, mode: (typeof MODES)[number]): Promise<void> => {
  await fs.writeFile(abs(name), text)
  await page.getByTestId(`tree-node-${DIR}/${name}`).click()
  await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', `${DIR}/${name}`)
  await setEditorMode(page, mode)
  await waitEditorModeSettled(page)
}
const save = (): Promise<void> => page.keyboard.press('Meta+s')
/** Click at the end of the line that holds `text`. */
const caretAfter = async (text: string): Promise<void> => {
  await editable().getByText(text).first().click()
  await waitCaretRegistered(page)
  await page.keyboard.press('Meta+ArrowRight')
}

/** The menu has Paste only on selected text. */
const menuOnSelected = async (word: string): Promise<void> => {
  await editable().getByText(word).first().dblclick({ position: { x: 16, y: 10 } })
  await editable().getByText(word).first().click({ button: 'right', position: { x: 16, y: 10 } })
}

/** Give the focused editor a paste event, or drop at a point. */
const bring = async (what: Bring, dropAt?: { x: number; y: number }): Promise<void> => {
  await page.evaluate(() => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, id: 'e2e-files' })
    input.style.display = 'none'
    document.body.append(input)
  })
  if (what.paths) await page.locator('#e2e-files').setInputFiles(what.paths)
  await page.evaluate(
    ({ what, png, at }) => {
      const input = document.querySelector<HTMLInputElement>('#e2e-files')
      const data = new DataTransfer()
      if (what.text !== undefined) data.setData('text/plain', what.text)
      if (what.html !== undefined) data.setData('text/html', what.html)
      if (what.picture) data.items.add(new File([new Uint8Array(png)], 'image.png', { type: 'image/png' }))
      for (const file of input?.files ?? []) data.items.add(file)
      input?.remove()
      if (!at) {
        document.activeElement?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
        return
      }
      const target = document.elementFromPoint(at.x, at.y)
      const init = { dataTransfer: data, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }
      target?.dispatchEvent(new DragEvent('dragover', init))
      target?.dispatchEvent(new DragEvent('drop', init))
    },
    { what, png: [...chart([140, 240, 330])], at: dropAt }
  )
}

test.beforeAll(async () => {
  fixture = await createFixtureWorkspace()
  away = await tempDir('pomade-away-')
  await fs.writeFile(join(away, 'price list (1).pdf'), 'pdf')
  await fs.writeFile(join(away, 'plan.txt'), 'plan')
  ;({ app, page } = await launchAppPage({ workspaceRoot: fixture.workspaceRoot, userDataDir: fixture.userDataDir }))
  await page.getByTestId('project-proj-alpha').click()
})

test.beforeEach(async () => {
  await page.evaluate(() => window.pomade.app.setSettings({ assetsPlace: 'document', assetsFolder: '' }))
  await resetTabs(page, fixture.projects.alpha)
})

test.afterAll(async () => {
  await app?.close()
  await fixture?.cleanup()
  await fs.rm(away, { recursive: true, force: true })
})

for (const mode of MODES) {
  test(`${mode}: a pasted picture is saved beside the document, named after its id, and linked at the caret; one undo takes the link out`, async () => {
    const name = `paste-${mode}.md`
    const before = `---\nid: T-9${mode.length}\n---\n\nFirst line\n\nLast line\n`
    await openDoc(name, before, mode)
    await caretAfter('First line')
    await page.keyboard.type(' ok')
    await bring({ picture: true })
    const link = new RegExp(String.raw`First line ok!\[(T-9${mode.length}-${STAMP}\.png)\]\(\1\)\n`)
    await expect(async () => {
      await save()
      expect(await read(name)).toMatch(link)
    }).toPass()
    const saved = link.exec(await read(name))?.[1] ?? ''
    expect(await fs.readFile(abs(saved))).toEqual(chart([140, 240, 330]))
    await expect(page.getByTestId(`tree-node-${DIR}/${saved}`)).toBeVisible()
    await saveShot(SHOTS, page, `pasted-${mode}`)

    await page.keyboard.press('Meta+z')
    await expect(async () => {
      await save()
      expect(await read(name)).toBe(before.replace('First line', 'First line ok'))
    }).toPass()
  })

  test(`${mode}: files dropped at a point are linked there, one to a line; one already in the workspace is not copied`, async () => {
    const name = `drop-${mode}.md`
    await openDoc(name, 'Alpha\n\nOmega\n', mode)
    await caretAfter('Alpha')
    await fs.writeFile(abs('in place.png'), chart([1, 2]))
    const box = present(await editable().getByText('Omega').first().boundingBox(), 'the line to drop on')
    await bring({ paths: [join(away, 'price list (1).pdf'), abs('in place.png')] }, { x: box.x + 1, y: box.y + box.height / 2 })
    const links = new RegExp(
      String.raw`^Alpha\n\n!\[(price-list-1-${STAMP}\.pdf)\]\(\1\)\n!\[in place\.png\]\(in%20place\.png\)\nOmega\n$`
    )
    await expect(async () => {
      await save()
      expect(await read(name)).toMatch(links)
    }).toPass()
    expect((await listed(abs(''))).filter((n) => /^in.place/.test(n))).toEqual(['in place.png'])
    await expect(vis('asset-drop-caret')).toHaveCount(0)
  })

  test(`${mode}: a picture pasted into a sentence of a list gets a line of its own, in one undo step`, async () => {
    const name = `sentence-${mode}.md`
    const before = '- one two\n- three\n'
    await openDoc(name, before, mode)
    await caretAfter('one two')
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft')
    await bring({ picture: true })
    await expect(async () => {
      await save()
      expect(await read(name)).toMatch(new RegExp(String.raw`^- one\n  !\[(sentence-${mode}-${STAMP}\.png)\]\(\1\)\n  two\n- three\n$`))
    }).toPass()
    await expect(vis('asset-picture')).toHaveCount(SHOWN[mode])
    await saveShot(SHOTS, page, `keep-sentence-${mode}`)
    await page.keyboard.press('Meta+z')
    await expect(async () => {
      await save()
      expect(await read(name)).toBe(before)
    }).toPass()
  })

  test(`${mode}: text that brings a picture along pastes as text`, async () => {
    const name = `text-${mode}.md`
    await openDoc(name, 'First line\n', mode)
    await caretAfter('First line')
    const files = await listed(abs(''))
    await bring({ picture: true, text: ' 12', html: '<b> 12</b>' })
    await expect(async () => {
      await save()
      expect(await read(name)).toContain('12')
    }).toPass()
    expect(await read(name)).not.toContain('![')
    expect(await listed(abs(''))).toEqual(files)
  })
}

test('a file dragged over the document shows where its link would go', async () => {
  await openDoc('hover.md', 'Alpha\n\nOmega\n', 'live')
  const box = present(await editable().getByText('Omega').first().boundingBox(), 'the line to drag over')
  await page.evaluate(
    (at) => {
      const data = new DataTransfer()
      data.items.add(new File(['x'], 'x.pdf'))
      const init = { dataTransfer: data, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }
      document.elementFromPoint(at.x, at.y)?.dispatchEvent(new DragEvent('dragover', init))
    },
    { x: box.x + 1, y: box.y + box.height / 2 }
  )
  await expect(vis('asset-drop-caret')).toBeVisible()
  const caret = await vis('asset-drop-caret').boundingBox()
  // The line's box starts with its 6 px of padding.
  expect(Math.abs((caret?.x ?? 0) - box.x)).toBeLessThan(8)
  await saveShot(SHOTS, page, 'drop-caret')
  await page.evaluate(() => {
    document.querySelector('[data-testid="live-editor"]')?.dispatchEvent(new DragEvent('dragleave', { bubbles: true }))
  })
  await expect(vis('asset-drop-caret')).toHaveCount(0)
})

for (const mode of MODES) {
  test(`${mode}: a file copied in the file tree is pasted as a link to where it is; a later copy of text wins`, async () => {
    const name = `tree-copy-${mode}.md`
    await openDoc(name, 'First line\n\nLast line\n', mode)
    const files = await listed(abs(''))
    await copyInTree('notes.txt')
    const text = await clipboardText()
    expect(text).toBe(abs('notes.txt'))
    await caretAfter('First line')
    await page.keyboard.type(' ')
    await bring({ text })
    await expect(async () => {
      await save()
      expect(await read(name)).toBe('First line ![notes.txt](notes.txt)\n\nLast line\n')
    }).toPass()
    expect(await listed(abs(''))).toEqual(files)
    await page.keyboard.press('Meta+z')
    await expect(async () => {
      await save()
      expect(await read(name)).not.toContain('![')
    }).toPass()

    // The very same words, copied as text after the file.
    await page.evaluate((words) => window.pomade.app.clipboardWrite(words), text)
    await caretAfter('Last line')
    await page.keyboard.type(' ')
    await bring({ text })
    await expect(async () => {
      await save()
      expect(await read(name)).toContain(`Last line ${text}`)
    }).toPass()
    expect(await read(name)).not.toContain('![')
  })

  test(`${mode}: a file dragged from the file tree is linked at the drop point, and stays where it is`, async () => {
    const name = `tree-drag-${mode}.md`
    await openDoc(name, 'Alpha\n\nOmega\n', mode)
    const files = await listed(abs(''))
    const line = editable().getByText('Omega').first()
    const box = present(await line.boundingBox(), 'the line to drop on')
    await page.getByTestId(`tree-node-${DIR}/notes.txt`).hover()
    await page.mouse.down()
    await page.mouse.move(box.x + 20, box.y + box.height / 2, { steps: 5 })
    await page.mouse.move(box.x + 1, box.y + box.height / 2, { steps: 3 })
    await expect(vis('asset-drop-caret')).toBeVisible()
    await saveShot(SHOTS, page, `tree-drag-${mode}`)
    await page.mouse.up()
    await expect(vis('asset-drop-caret')).toHaveCount(0)
    await expect(async () => {
      await save()
      expect(await read(name)).toContain('![notes.txt](notes.txt)')
    }).toPass()
    expect(await read(name)).toMatch(/^Alpha\n\n!\[notes\.txt\]\(notes\.txt\)\s*Omega\n$/)
    expect(await listed(abs(''))).toEqual(files)
  })
}

test('the menu’s Paste adds a file copied in the file tree; a copied folder is refused; Cut adds nothing', async () => {
  await openDoc('tree-menu.md', 'Alpha\n\nOmega\n', 'live')
  await copyInTree('notes.txt')
  await menuOnSelected('Alpha')
  await page.getByTestId('menu-paste').click()
  await expect(async () => {
    await save()
    expect(await read('tree-menu.md')).toContain('![notes.txt](notes.txt)')
  }).toPass()
  const added = await read('tree-menu.md')

  await fs.mkdir(abs('a folder'), { recursive: true })
  await copyInTree('a folder')
  await caretAfter('Omega')
  await bring({ text: await clipboardText() })
  await expect(page.getByTestId('toast').filter({ hasText: 'a folder is a folder. Only files can be added' })).toBeVisible()

  await page.evaluate(() => window.pomade.app.clipboardWrite('kept'))
  await page.getByTestId(`tree-node-${DIR}/notes.txt`).click({ button: 'right' })
  await page.getByTestId('menu-cut').click()
  await expectQuiet(async () => expect(await clipboardText()).toBe('kept'), 300)
  expect(await read('tree-menu.md')).toBe(added)
})

const clipboardText = (): Promise<string> => page.evaluate(() => window.pomade.app.clipboardRead())
const copyInTree = async (name: string): Promise<void> => {
  await page.getByTestId(`tree-node-${DIR}/${name}`).click({ button: 'right' })
  await page.getByTestId('menu-copy').click()
  await expect.poll(clipboardText).toBe(abs(name))
}

test('an unsaved document takes no files and says so', async () => {
  await page.getByTestId('tab-add').click()
  await page.getByTestId('tab-add-doc').click()
  await expect(vis('editor-pane')).toHaveAttribute('data-doc-path', '')
  await editable().click()
  await bring({ picture: true })
  await expect(page.getByTestId('toast').filter({ hasText: 'Save the document first' })).toBeVisible()
})

test('Settings: an assets folder next to the document; one folder, picked, and its trouble', async () => {
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-general').click()
  const place = page.getByTestId('setting-assets-place')
  await expect(place).toHaveValue('document')
  await place.selectOption('subfolder')
  await expect.poll(async () => (await readSettingsJson(fixture.workspaceRoot)).assetsPlace).toBe('subfolder')
  await page.getByTestId('modal-close').click()

  await openDoc('places.md', 'Alpha\n', 'live')
  await caretAfter('Alpha')
  await bring({ picture: true })
  await expect.poll(async () => (await listed(abs('assets')).catch(() => [])).length).toBe(1)

  // A cancelled picker keeps the setting.
  await page.getByTestId('projects-panel-settings').click()
  await page.getByTestId('settings-nav-general').click()
  await place.selectOption('folder')
  await expect(place).toHaveValue('subfolder')
  await app.evaluate((_electron, folder) => {
    globalThis.__pomadePick = { answers: [folder], requests: [] }
  }, away)
  await place.selectOption('folder')
  await expect(page.getByTestId('setting-assets-folder')).toHaveText(away)
  await saveShot(SHOTS, page.getByTestId('settings-modal'), 'settings-one-folder')
  await page.getByTestId('modal-close').click()

  await bringIntoPlaces()
  await expect.poll(async () => (await listed(away)).filter((n) => n.startsWith('places-')).length).toBe(1)

  await page.evaluate((folder) => window.pomade.app.setSettings({ assetsFolder: `${folder}/gone` }), away)
  await bringIntoPlaces()
  await expect(page.getByTestId('toast').filter({ hasText: 'The folder for assets is missing' })).toBeVisible()
  await save()
  await expect.poll(async () => (await read('places.md')).match(/!\[/g)?.length).toBe(2)
})

const bringIntoPlaces = async (): Promise<void> => {
  // On the text: a click on a picture opens it.
  await editable().getByText('Alpha').first().click({ position: { x: 12, y: 8 } })
  await waitCaretRegistered(page)
  await bring({ picture: true })
}

test('the menu’s Paste sends a paste event when the clipboard holds a picture, and adds it at the menu’s place', async () => {
  await openDoc('menu.md', 'Alpha\n', 'live')
  await app.evaluate(() => {
    globalThis.__pomadeCopiedPicture = new Uint8Array(1)
    globalThis.__pomadeNativePastes = 0
  })
  try {
    await menuOnSelected('Alpha')
    await page.getByTestId('menu-paste').click()
    await expect.poll(() => app.evaluate(() => globalThis.__pomadeNativePastes)).toBe(1)
    await bring({ picture: true })
    await expect(async () => {
      await save()
      expect(await read('menu.md')).toMatch(new RegExp(String.raw`!\[menu-${STAMP}\.png\]`))
    }).toPass()
  } finally {
    await app.evaluate(() => {
      globalThis.__pomadeCopiedPicture = undefined
    })
  }
})
