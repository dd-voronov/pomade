// T-375 — saving a page as a complete html: its name, where it lands (and what it never replaces), the
// swap of the file and its folder, a local page assembled under the reading rules, and the whole save
// from the Save window to the notice.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { parseLocalPageUrl } from '@shared/local-pages'
import type { DrainedNotice } from '@shared/types'
import { LocalPages } from './local-pages'
import {
  isSnapshot,
  pageFileName,
  pageTarget,
  reasonOf,
  placePage,
  rewriteCss,
  runPageSave,
  withoutKeys,
  writeLocalPage,
  type PageSaveEnv,
  type PageSnapshot
} from './page-save-core'

let base: string
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'pomade-page-save-')))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const put = (path: string, text = path): string => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}
const read = (path: string): string => readFileSync(path, 'utf8')
const listing = (dir: string): string[] => readdirSync(dir).sort()

describe('pageFileName', () => {
  it('is the title made safe, with .html', () => {
    expect(pageFileName('Garden Almanac', 'host')).toBe('Garden Almanac.html')
    expect(pageFileName('Beds / rows: May', 'host')).toBe('Beds _ rows: May.html')
    expect(pageFileName('  .hidden title  ', 'host')).toBe('hidden title.html')
    expect(pageFileName('report.html', 'host')).toBe('report.html')
  })
  it('falls back to the page address for a page with no title, and never to nothing', () => {
    expect(pageFileName('', 'localhost')).toBe('localhost.html')
    expect(pageFileName('   ', 'seeds')).toBe('seeds.html')
    expect(pageFileName('', '')).toBe('download.html')
    expect(pageFileName('x'.repeat(400), 'h').length).toBeLessThanOrEqual(155)
  })
})

describe('pageTarget', () => {
  it('is the chosen file and its folder when nothing is there', async () => {
    const t = await pageTarget(join(base, 'Garden.html'))
    expect(t).toEqual({ html: join(base, 'Garden.html'), folder: join(base, 'Garden_files'), replace: false })
  })
  it('replaces a file that is there (the Save window asked) with its folder', async () => {
    put(join(base, 'Garden.html'))
    expect(await pageTarget(join(base, 'Garden.html'))).toMatchObject({ html: join(base, 'Garden.html'), replace: true })
  })
  it('never replaces a folder it did not leave: the page takes the next name, folder too', async () => {
    put(join(base, 'Garden_files/notes.txt'))
    put(join(base, 'Garden (1)_files/notes.txt'))
    expect(await pageTarget(join(base, 'Garden.html'))).toEqual({
      html: join(base, 'Garden (2).html'),
      folder: join(base, 'Garden (2)_files'),
      replace: false
    })
  })
})

describe('placePage', () => {
  const staged = (html: string, files: Record<string, string>): { html: string; folder: string | null } => {
    const dir = join(base, `stage-${Math.random().toString(36).slice(2)}`)
    put(join(dir, 'p.html'), html)
    for (const [name, text] of Object.entries(files)) put(join(dir, 'p_files', name), text)
    return { html: join(dir, 'p.html'), folder: Object.keys(files).length ? join(dir, 'p_files') : null }
  }
  const to = (replace: boolean) => ({ html: join(base, 'out/p.html'), folder: join(base, 'out/p_files'), replace })
  beforeEach(() => mkdirSync(join(base, 'out')))

  it('puts the file and its folder in place and leaves nothing else', async () => {
    const from = staged('new', { 'a.css': 'a' })
    await placePage(from, to(false))
    expect(listing(join(base, 'out'))).toEqual(['p.html', 'p_files'])
    expect([read(join(base, 'out/p.html')), listing(join(base, 'out/p_files'))]).toEqual(['new', ['a.css']])
  })

  it('replaces an earlier save whole: the old folder goes with the old file', async () => {
    put(join(base, 'out/p.html'), 'old')
    put(join(base, 'out/p_files/old.png'))
    await placePage(staged('new', { 'a.css': 'a' }), to(true))
    expect(listing(join(base, 'out'))).toEqual(['p.html', 'p_files'])
    expect([read(join(base, 'out/p.html')), listing(join(base, 'out/p_files'))]).toEqual(['new', ['a.css']])
  })

  it('puts the earlier save back and leaves nothing of the new one when the swap fails', async () => {
    put(join(base, 'out/p.html'), 'old')
    put(join(base, 'out/p_files/old.png'), 'png')
    // The file's place is taken by a folder, so the last step fails.
    rmSync(join(base, 'out/p.html'))
    mkdirSync(join(base, 'out/p.html/inside'), { recursive: true })
    await expect(placePage(staged('new', { 'a.css': 'a' }), to(true))).rejects.toThrow()
    expect(listing(join(base, 'out'))).toEqual(['p.html', 'p_files'])
    expect(listing(join(base, 'out/p_files'))).toEqual(['old.png'])
  })

  it('does not replace a file that appeared meanwhile, and leaves no part of the page', async () => {
    put(join(base, 'out/p.html'), 'theirs')
    await expect(placePage(staged('new', { 'a.css': 'a' }), to(false))).rejects.toThrow(/appeared meanwhile/)
    expect(listing(join(base, 'out'))).toEqual(['p.html'])
    expect(read(join(base, 'out/p.html'))).toBe('theirs')
  })

  it('saves a page that has no files without touching a folder of that name', async () => {
    put(join(base, 'out/p.html'), 'old')
    put(join(base, 'out/p_files/keep.txt'))
    await placePage(staged('new', {}), to(true))
    expect([read(join(base, 'out/p.html')), listing(join(base, 'out/p_files'))]).toEqual(['new', ['keep.txt']])
  })
})

describe('rewriteCss', () => {
  const to = (written: string): string | null => (written.startsWith('http') || written.startsWith('data:') ? null : `n/${written}`)
  it('rewrites the files a stylesheet names, in every way of writing them', () => {
    const css = `@import "a.css"; @import url('b.css'); h1 { background: url(c.png) } p { background: url( "d e.png" ) } i { background: url(data:x) } b { background: url(http://x/y.png) }`
    expect(rewriteCss(css, to)).toBe(
      `@import "n/a.css"; @import url("n/b.css"); h1 { background: url("n/c.png") } p { background: url("n/d e.png") } i { background: url(data:x) } b { background: url(http://x/y.png) }`
    )
  })
})

describe('withoutKeys', () => {
  it('turns a page address into the file address it names', () => {
    const key = 'ab12'.repeat(12)
    expect(withoutKeys(`<a href="local-page://workspace/${key}/Users/me/a%20b.html#top">x</a> local-page://f-${key.slice(0, 8)}/${key}/tmp/x`)).toBe(
      '<a href="file:///Users/me/a%20b.html#top">x</a> file:///tmp/x'
    )
  })
})

describe('reasonOf', () => {
  const coded = (code: string): Error => Object.assign(new Error(`${code}: raw system text`), { code })
  it('names the folder for the cases it is to blame for and keeps any other text', () => {
    expect(reasonOf(coded('EACCES'), '~/Downloads')).toBe('Pomade cannot write to ~/Downloads.')
    expect(reasonOf(coded('ENOSPC'), '~/Downloads')).toBe('There is no room left in ~/Downloads.')
    expect(reasonOf(new Error('The page could not be saved.'), '~')).toBe('The page could not be saved.')
    expect(reasonOf('odd', '~')).toBe('odd.')
  })
})

describe('isSnapshot', () => {
  it('takes only the shape a snapshot has', () => {
    const ok: PageSnapshot = { title: 't', base: 'b', html: '<p>', refs: ['x'], css: [{ text: 'a', attribute: false }] }
    expect(isSnapshot(ok)).toBe(true)
    expect(isSnapshot({ ...ok, refs: [1] })).toBe(false)
    expect(isSnapshot({ ...ok, css: [{ text: 1 }] })).toBe(false)
    expect(isSnapshot(null)).toBe(false)
    expect(isSnapshot('<p>')).toBe(false)
  })
})

describe('a local page', () => {
  let ws: string
  let pages: LocalPages
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkMPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==', 'base64')
  beforeEach(() => {
    ws = join(base, 'ws')
    put(join(ws, 'reports/page.html'), '<p>x</p>')
    put(join(ws, 'reports/site.css'), `@import "fonts.css"; body { background: url(img/bg.png) } p { background: url(../shared/in-workspace.png) } a { background: url(.hidden/x.png) }`)
    put(join(ws, 'reports/fonts.css'), `@import "site.css"; h1 { font-family: x }`)
    put(join(ws, 'reports/img/bg.png'), 'BG')
    put(join(ws, 'reports/img/logo.png'), png.toString('latin1'))
    put(join(ws, 'reports/.hidden/x.png'), 'SECRET')
    put(join(ws, 'shared/in-workspace.png'), 'SHARED')
    put(join(ws, '.env'), 'SECRET=1')
    pages = new LocalPages(() => ws)
  })
  const serve = (request: Request): Promise<Response> => pages.serve(request)
  const urlOf = (path: string): string => pages.addressOf(join(ws, path))
  const page = (): string => urlOf('reports/page.html')
  const snapshot = (html: string, refs: string[], css: PageSnapshot['css'] = []): PageSnapshot => ({ title: 'T', base: page(), html, refs, css })
  const target = (): { html: string; folder: string } => ({ html: join(base, 'out/Page.html'), folder: join(base, 'out/Page_files') })

  it('saves what the page names and writes no address of the private scheme', async () => {
    const snap = snapshot(
      `<!DOCTYPE html><html><head><link rel="stylesheet" href="@@pomade-ref-0@@"><style>@@pomade-css-0@@</style></head><body style="@@pomade-css-1@@"><img src="@@pomade-ref-1@@#x"><a href="file:///Users/me/other.html">o</a><p>at ${urlOf('reports/page.html')}</p></body></html>`,
      [urlOf('reports/site.css'), urlOf('reports/img/logo.png')],
      [
        { text: `h1 { background: url(img/bg.png) }`, attribute: false },
        { text: `background: url("img/logo.png")`, attribute: true }
      ]
    )
    expect(await writeLocalPage(snap, page(), target(), serve)).toBe(true)
    const html = read(target().html)
    expect(html).not.toMatch(/local-page:/)
    expect(html).toContain('<link rel="stylesheet" href="Page_files/site.css">')
    expect(html).toContain('<img src="Page_files/logo.png#x">')
    expect(html).toContain('<style>h1 { background: url("Page_files/bg.png") }</style>')
    expect(html).toContain('style="background: url(&quot;Page_files/logo.png&quot;)"')
    expect(html).toContain(`at file://${join(ws, 'reports/page.html')}`)
    // The stylesheet's own files come with it, and its cycle (site ↔ fonts) ends.
    expect(listing(target().folder)).toEqual(['bg.png', 'fonts.css', 'in-workspace.png', 'logo.png', 'site.css'])
    expect(read(join(target().folder, 'bg.png'))).toBe('BG')
    const site = read(join(target().folder, 'site.css'))
    expect(site).not.toMatch(/local-page:/)
    expect(site).toContain('@import "fonts.css"')
    expect(site).toContain('url("bg.png")')
    expect(read(join(target().folder, 'fonts.css'))).toContain('@import "site.css"')
  })

  it('keeps to the reading rules: a refused file is not copied, its address becomes a file address', async () => {
    const snap = snapshot(`<img src="@@pomade-ref-0@@"><img src="@@pomade-ref-1@@"><img src="@@pomade-ref-2@@">`, [
      urlOf('.env'),
      urlOf('reports/.hidden/x.png'),
      urlOf('reports/img/missing.png')
    ])
    expect(await writeLocalPage(snap, page(), target(), serve)).toBe(false)
    expect(read(target().html)).toBe(
      `<img src="file://${join(ws, '.env')}"><img src="file://${join(ws, 'reports/.hidden/x.png')}"><img src="file://${join(ws, 'reports/img/missing.png')}">`
    )
    expect(listing(join(base, 'out'))).toEqual(['Page.html'])
  })

  it('does not read what the stylesheet names behind a hidden folder', async () => {
    const snap = snapshot(`<link href="@@pomade-ref-0@@">`, [urlOf('reports/site.css')])
    await writeLocalPage(snap, page(), target(), serve)
    expect(listing(target().folder)).not.toContain('x.png')
    expect(read(join(target().folder, 'site.css'))).toContain(`url("file://${join(ws, 'reports/.hidden/x.png')}")`)
    expect(listing(target().folder).map((f) => read(join(target().folder, f))).join('')).not.toContain('SECRET')
  })

  it('reads only the page\'s own area: another area\'s address, even a real one, is not saved', async () => {
    put(join(base, 'elsewhere/own.txt'), 'ELSE')
    const other = pages.addressOf(join(base, 'elsewhere/own.txt'))
    expect(parseLocalPageUrl(other)!.area).not.toBe(parseLocalPageUrl(page())!.area)
    expect(await writeLocalPage(snapshot(`<img src="@@pomade-ref-0@@">`, [other]), page(), target(), serve)).toBe(false)
    expect(read(target().html)).toBe(`<img src="file://${join(base, 'elsewhere/own.txt')}">`)
  })

  it('two files of one name are saved under two names, the case of a volume that ignores it too', async () => {
    put(join(ws, 'reports/a/Logo.png'), 'A')
    put(join(ws, 'reports/b/logo.png'), 'B')
    const snap = snapshot(`<img src="@@pomade-ref-0@@"><img src="@@pomade-ref-1@@">`, [urlOf('reports/a/Logo.png'), urlOf('reports/b/logo.png')])
    await writeLocalPage(snap, page(), target(), serve)
    expect(listing(target().folder)).toHaveLength(2)
    expect(read(target().html)).toBe('<img src="Page_files/Logo.png"><img src="Page_files/logo-2.png">')
  })

  it('writes a link name that survives a space and brackets', async () => {
    put(join(ws, 'reports/my pic (1).png'), 'P')
    const snap = snapshot(`<img src="@@pomade-ref-0@@">`, [urlOf('reports/my pic (1).png')])
    await writeLocalPage(snap, page(), target(), serve)
    expect(read(target().html)).toBe('<img src="Page_files/my_pic__1_.png">')
  })
})

describe('runPageSave', () => {
  let asked: string[]
  let notices: Pick<DrainedNotice, 'title' | 'body' | 'action'>[]
  let answer: string | null
  const env = (write: PageSaveEnv['write']): PageSaveEnv => ({
    name: () => Promise.resolve('Garden.html'),
    ask: (name) => {
      asked.push(name)
      return Promise.resolve(answer)
    },
    home: '/Users/me',
    announce: (n) => notices.push(n),
    stagedPath: (name) => join(base, 'staging', 'one', name),
    write
  })
  const chunk: PageSaveEnv['write'] = (html, folderName) => {
    put(html, '<html>')
    put(join(dirname(html), folderName, 'a.css'), 'a')
    return Promise.resolve()
  }
  beforeEach(() => {
    asked = []
    notices = []
    mkdirSync(join(base, 'dest'))
    answer = join(base, 'dest/Garden.html')
  })

  it('saves the file and its folder where the window says and says so', async () => {
    await runPageSave(env(chunk))
    expect(asked).toEqual(['Garden.html'])
    expect(listing(join(base, 'dest'))).toEqual(['Garden.html', 'Garden_files'])
    expect(notices).toEqual([
      { title: 'Saved Garden.html', body: `Saved to ${join(base, 'dest')}`, action: { kind: 'revealInFinder', path: join(base, 'dest/Garden.html') } }
    ])
    expect(listing(join(base, 'staging'))).toEqual([])
  })

  it('says nothing and saves nothing on Cancel', async () => {
    answer = null
    let wrote = false
    await runPageSave(env(() => ((wrote = true), Promise.resolve())))
    expect([wrote, notices, listing(join(base, 'dest'))]).toEqual([false, [], []])
  })

  it('tells a failure in plain words and leaves nothing: no file, no folder, no staged page', async () => {
    await runPageSave(
      env(async (html, folderName) => {
        await chunk(html, folderName)
        throw new Error('The page could not be saved.')
      })
    )
    expect(notices).toEqual([{ title: 'Could not save Garden.html', body: 'The page could not be saved. Nothing was saved.' }])
    expect(listing(join(base, 'dest'))).toEqual([])
    expect(listing(join(base, 'staging'))).toEqual([])
  })

  it('says in words that a folder cannot be written, with the folder as a notice shows it', async () => {
    rmSync(join(base, 'dest'), { recursive: true })
    await runPageSave({ ...env(chunk), home: base })
    expect(notices).toEqual([{ title: 'Could not save Garden.html', body: '~/dest is not there any more. Nothing was saved.' }])
    expect(listing(join(base, 'staging'))).toEqual([])
  })

  it('overwrites an earlier save of the page, folder and all, and keeps a folder it did not leave', async () => {
    put(join(base, 'dest/Garden.html'), 'old')
    put(join(base, 'dest/Garden_files/gone.png'))
    await runPageSave(env(chunk))
    expect([read(join(base, 'dest/Garden.html')), listing(join(base, 'dest/Garden_files'))]).toEqual(['<html>', ['a.css']])

    rmSync(join(base, 'dest/Garden.html'))
    put(join(base, 'dest/Garden_files/notes.txt'))
    await runPageSave(env(chunk))
    expect(listing(join(base, 'dest'))).toEqual(['Garden (1).html', 'Garden (1)_files', 'Garden_files'])
    expect(notices.at(-1)).toMatchObject({ title: 'Saved Garden (1).html', body: `Saved to ${join(base, 'dest')}, since Garden_files is already there` })
    expect(listing(join(base, 'dest/Garden_files'))).toEqual(['a.css', 'notes.txt'])
  })
})
