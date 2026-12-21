// T-367, T-377 — what a tab's local page was made from: the Editor's text it is served, whose page gets
// it, and what the tab is told when one of its files changes on disk.

import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PageChange } from '@shared/local-pages'
import { LocalPages } from './local-pages'
import { notePomadeWrite } from './page-files'

const TAB = 7
const OTHER = 8
let ws: string
let pages: LocalPages
let changed: [number, PageChange][]
let page: string
let css: string

type Kind = Parameters<LocalPages['markRequest']>[0]['resourceType']

/** Ask for `path` as the page of the tab with web contents `id` (null: a worker, whose requests are not marked). */
async function ask(id: number | null, path: string, resourceType: Kind = 'stylesheet', extra = {}): Promise<Response> {
  const url = pages.addressOf(page).replace(encodeURI(page), encodeURI(path))
  const headers = id === null ? extra : pages.markRequest({ url, resourceType, webContentsId: id, requestHeaders: extra })
  return pages.serve(new Request(url, { headers }))
}
const text = async (id: number | null, path: string, extra = {}): Promise<string> => (await ask(id, path, 'xhr', extra)).text()

/** Load the page in a tab, with its stylesheet. */
async function load(id = TAB): Promise<void> {
  await ask(id, page, 'mainFrame')
  pages.page(id).shows(pages.addressOf(page))
  await ask(id, css)
  await settled()
  changed = []
}
const settled = (ms = 500): Promise<void> => new Promise((r) => setTimeout(r, ms))
const tells = (...changes: PageChange[]): Promise<void> =>
  vi.waitFor(() => expect(changed.map(([, change]) => change).sort()).toEqual(changes), { timeout: 5000 })

beforeEach(() => {
  ws = realpathSync(mkdtempSync(join(tmpdir(), 'pomade-page-files-')))
  page = join(ws, 'report.html')
  css = join(ws, 'styles/report.css')
  mkdirSync(join(ws, 'styles'))
  writeFileSync(page, '<h1>Saved</h1>')
  writeFileSync(css, 'h1 {}')
  writeFileSync(join(ws, '.env'), 'TOKEN=1')
  changed = []
  pages = new LocalPages(
    () => ws,
    (id, change) => changed.push([id, change])
  )
})
afterEach(() => {
  for (const id of [TAB, OTHER]) pages.closePage(id)
  rmSync(ws, { recursive: true, force: true })
})

describe('unsaved text', () => {
  const unsaved = (path: string, value: string | null, id = TAB): Promise<boolean> => 
    pages.page(id).setEditorText(path, path, value === null ? null : { text: value, unsaved: true })

  it('is served to the tab’s own page for that one file, and to no other', async () => {
    await load()
    expect(await unsaved(page, '<h1>Unsaved</h1>')).toBe(true)
    expect(await text(TAB, page)).toBe('<h1>Unsaved</h1>')
    expect(await text(TAB, css)).toBe('h1 {}')
    expect(await text(OTHER, page)).toBe('<h1>Saved</h1>')
    // A worker, even one that sends the header itself.
    expect(await text(null, page, { 'x-pomade-page': String(TAB) })).toBe('<h1>Saved</h1>')
    expect(await text(OTHER, page, { 'x-pomade-page': 'made up' })).toBe('<h1>Saved</h1>')
  })

  it('never passes the reading rules', async () => {
    await load()
    await unsaved(join(ws, '.env'), 'TOKEN=2')
    expect((await ask(TAB, join(ws, '.env'), 'xhr')).status).toBe(403)
  })

  it('asks for a new load only when the page shows something else', async () => {
    await load()
    expect(await unsaved(page, null)).toBe(false)
    expect(await unsaved(page, '<h1>Saved</h1>')).toBe(false)
    expect(await unsaved(page, '<h1>Two</h1>')).toBe(true)
    await load()
    // Saved: the disk holds what the page shows.
    writeFileSync(page, '<h1>Two</h1>')
    expect(await unsaved(page, null)).toBe(false)
    // Discarded: it does not.
    writeFileSync(page, '<h1>Saved</h1>')
    expect(await unsaved(page, null)).toBe(true)
  })

  it('that comes while the saved file is being read makes the page load again', async () => {
    const reading = ask(TAB, page, 'mainFrame')
    expect(await unsaved(page, 'mine')).toBe(false)
    expect(await (await reading).text()).toBe('<h1>Saved</h1>')
    expect(changed).toEqual([[TAB, 'stale']])
    expect(await text(TAB, page)).toBe('mine')
    expect(changed).toEqual([[TAB, 'stale']])
  })

  it('from before another writer’s change is served too, and keeps nobody on the file', async () => {
    await load()
    writeFileSync(page, '<h1>Theirs</h1>')
    const held = { text: '<h1>Saved</h1>', unsaved: false }
    expect(await pages.page(TAB).setEditorText(page, page, held)).toBe(false)
    expect(await text(TAB, page)).toBe('<h1>Saved</h1>')
    expect(pages.page(TAB).leavesUnsaved('https://example.com/')).toBe(false)
    expect(await unsaved(page, null)).toBe(true)
    expect(await text(TAB, page)).toBe('<h1>Theirs</h1>')
  })

  it('is not asked for again when the missing file of the page is there', async () => {
    page = join(ws, 'later.html')
    await load()
    writeFileSync(page, 'here')
    expect(await unsaved(page, null)).toBe(false)
    expect(await unsaved(page, 'typed')).toBe(true)
  })

  it('is served for a file that is gone', async () => {
    await load()
    rmSync(page)
    await unsaved(page, 'kept')
    expect(await text(TAB, page)).toBe('kept')
  })

  it('knows which addresses leave the file', async () => {
    await load()
    const at = pages.addressOf(page)
    expect(pages.page(TAB).leavesUnsaved('https://example.com/')).toBe(false)
    await unsaved(page, 'x')
    expect(pages.page(TAB).leavesUnsaved('https://example.com/')).toBe(true)
    expect(pages.page(TAB).leavesUnsaved(pages.addressOf(css))).toBe(true)
    expect(pages.page(TAB).leavesUnsaved(`${at}?beds=2#end`)).toBe(false)
    // The page went elsewhere (under Raw): nothing is left.
    pages.page(TAB).shows('https://example.com/')
    expect(pages.page(TAB).leavesUnsaved('https://example.com/2')).toBe(false)
  })
})

describe('a change on disk', () => {
  it('of the page’s file or one it loaded says so once per burst', async () => {
    await load()
    for (let i = 0; i < 5; i++) {
      writeFileSync(css, `h1 { top: ${i}px }`)
      writeFileSync(page, `<h1>${i}</h1>`)
      await settled(40)
    }
    await tells('files', 'page')
    await settled()
    expect(changed).toHaveLength(2)
  })

  it('says nothing for the same content, another file, or a file that is gone until it is back', async () => {
    await load()
    writeFileSync(css, 'h1 {}')
    utimesSync(page, new Date(), new Date())
    writeFileSync(join(ws, 'styles/other.css'), 'x')
    rmSync(css)
    await settled(700)
    expect(changed).toEqual([])
    writeFileSync(css, 'h1 { top: 0 }')
    await tells('files')
  })

  it('is seen when a build deletes the folder and makes it again', async () => {
    await load()
    rmSync(join(ws, 'styles'), { recursive: true })
    await settled(700)
    mkdirSync(join(ws, 'styles'))
    await settled()
    expect(changed).toEqual([])
    writeFileSync(css, 'h1 { top: 0 }')
    await tells('files')
  })

  it('is seen for a file the page did not find, and for one behind a link outside the workspace', async () => {
    const out = realpathSync(mkdtempSync(join(tmpdir(), 'pomade-page-out-')))
    try {
      page = join(out, 'page.html')
      css = join(out, 'later.css')
      writeFileSync(page, 'x')
      writeFileSync(join(out, 'v1.json'), '1')
      symlinkSync(join(out, 'v1.json'), join(out, 'data.json'))
      await load()
      await text(TAB, join(out, 'data.json'))
      await settled()
      writeFileSync(css, 'h1 {}')
      await tells('files')
      await load()
      await text(TAB, join(out, 'data.json'))
      await settled()
      writeFileSync(join(out, 'v1.json'), '2')
      await tells('files')
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  })

  it('is told once, and again when the file changes further', async () => {
    await load()
    writeFileSync(css, 'h1 { top: 1px }')
    await tells('files')
    utimesSync(css, new Date(), new Date())
    await settled(700)
    expect(changed).toHaveLength(1)
    writeFileSync(css, 'h1 { top: 2px }')
    await tells('files', 'files')
  })

  it('that Pomade saved itself makes the page load again; another writer’s after it does not', async () => {
    await load()
    writeFileSync(css, 'h1 { top: 1px }')
    await notePomadeWrite(css, 'h1 { top: 1px }')
    await tells('stale')
    await load()
    writeFileSync(css, 'h1 { top: 2px }')
    await tells('files')
  })

  it('follows a renamed file', async () => {
    await load()
    const moved = join(ws, 'may.html')
    renameSync(page, moved)
    pages.page(TAB).movedTo(moved, moved)
    await settled(700)
    expect(changed).toEqual([])
    writeFileSync(moved, 'new')
    await tells('page')
  })

  it('is watched for no longer than the page is shown', async () => {
    await load()
    expect(pages.page(TAB).watched).toBe(2)
    pages.page(TAB).shows('https://example.com/')
    expect(pages.page(TAB).watched).toBe(0)
    await load()
    const files = pages.page(TAB)
    pages.closePage(TAB)
    expect(files.watched).toBe(0)
  })
})
