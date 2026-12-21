// T-366 — the reading rules of local pages, on a real folder tree: what each page is served, and every
// way around the rules that must be refused.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { parseLocalPageUrl } from '@shared/local-pages'
import { byteRange, htmlType, LocalPages } from './local-pages'

let base: string
let ws: string
let out: string
let root: string | null
let pages: LocalPages

function put(path: string, text = path): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'pomade-local-pages-')))
  ws = join(base, 'ws')
  out = join(base, 'out')
  put(join(ws, 'index.html'))
  put(join(ws, 'reports/may.html'), '<title>May</title>')
  put(join(ws, 'reports/data.json'), '{"beds":6}')
  put(join(ws, 'shared/report.css'))
  put(join(ws, '.env'), 'SECRET=1')
  put(join(ws, '.git/config'))
  put(join(ws, 'reports/.cache/x.json'))
  put(join(ws, '.agent/run/page.html'))
  put(join(ws, '.agent/run/data.json'), '{"run":1}')
  put(join(ws, '.agent/run/.keys'))
  put(join(ws, '.agent/other.json'))
  put(join(out, 'site/index.html'))
  put(join(out, 'site/img/a.svg'), '<svg/>')
  put(join(out, 'secret.txt'))
  put(join(base, 'ws-other/a.txt'))
  symlinkSync(join(out, 'secret.txt'), join(ws, 'reports/leak.txt'))
  symlinkSync(out, join(ws, 'reports/outside'))
  symlinkSync(join(ws, '.env'), join(ws, 'reports/env.txt'))
  symlinkSync(join(ws, 'reports/data.json'), join(out, 'site/ws-data.json'))
  symlinkSync(join(out, 'site/index.html'), join(ws, 'linked.html'))
  root = ws
  pages = new LocalPages(() => root)
})

afterAll(() => rmSync(base, { recursive: true, force: true }))

/** Ask as the page at `page` for `path`: raw, as it would stand in the address. */
async function ask(page: string, path: string, init?: RequestInit): Promise<number> {
  const { area, key } = parseLocalPageUrl(pages.addressOf(page))!
  const res = await pages.serve(new Request(`local-page://${area}/${key}${path}`, init))
  const text = await res.text()
  // Whatever is refused says nothing of the file.
  if (res.status !== 200) expect(text).not.toMatch(/SECRET|secret\.txt/)
  return res.status
}

describe('a page in the workspace', () => {
  const page = (): string => join(ws, 'reports/may.html')

  it('reads any file in the workspace', async () => {
    expect(await ask(page(), join(ws, 'reports/data.json'))).toBe(200)
    expect(await ask(page(), join(ws, 'shared/report.css'))).toBe(200)
    expect(await ask(page(), `${ws}/reports/../shared/report.css`)).toBe(200)
    const res = await pages.serve(new Request(pages.addressOf(page())))
    expect([res.headers.get('content-type'), await res.text()]).toEqual(['text/html; charset=utf-8', '<title>May</title>'])
  })

  it.each([
    ['a hidden file', (): string => join(ws, '.env')],
    ['a file in a hidden folder', () => join(ws, '.git/config')],
    ['a hidden folder below its own', () => join(ws, 'reports/.cache/x.json')],
    ['a hidden name written with escapes', () => `${ws}/%2eenv`],
    ['a file outside the workspace', () => join(out, 'secret.txt')],
    ['a folder whose name only starts like the workspace', () => join(base, 'ws-other/a.txt')],
    ['.. out of the workspace', () => `${ws}/reports/../../out/secret.txt`],
    ['.. written with escapes', () => `${ws}/reports/%2e%2e/%2e%2e/out/secret.txt`],
    ['.. behind an escaped slash', () => `${ws}/reports/..%2f..%2fout%2fsecret.txt`],
    ['a link to a file outside', () => join(ws, 'reports/leak.txt')],
    ['a file through a linked folder', () => join(ws, 'reports/outside/secret.txt')],
    ['a link to a hidden file', () => join(ws, 'reports/env.txt')],
    ['a zero byte', () => `${ws}/reports/data.json%00.html`]
  ])('is refused %s', async (_what, path) => {
    expect(await ask(page(), path())).toBe(403)
  })

  it('learns that a file is missing only where it may read', async () => {
    expect(await ask(page(), join(ws, 'reports/none.json'))).toBe(404)
    expect(await ask(page(), join(out, 'none.txt'))).toBe(403)
    expect(await ask(page(), join(ws, '.none'))).toBe(403)
    expect(await ask(page(), join(ws, 'reports'))).toBe(404)
  })

  it('at the workspace root is refused the hidden files beside it too', async () => {
    expect(await ask(join(ws, 'index.html'), join(ws, '.env'))).toBe(403)
    expect(await ask(join(ws, 'index.html'), join(ws, '.git/config'))).toBe(403)
  })

  it('inside a hidden folder reads that folder, not what is hidden in it or beside it', async () => {
    const hidden = join(ws, '.agent/run/page.html')
    expect(await ask(hidden, join(ws, '.agent/run/data.json'))).toBe(200)
    expect(await ask(hidden, join(ws, 'shared/report.css'))).toBe(200)
    expect(await ask(hidden, join(ws, '.agent/run/.keys'))).toBe(403)
    expect(await ask(hidden, join(ws, '.agent/other.json'))).toBe(403)
    expect(await ask(hidden, join(ws, '.env'))).toBe(403)
  })
})

describe('a page outside the workspace', () => {
  const page = (): string => join(out, 'site/index.html')

  it('reads its own folder and subfolders, and nothing else', async () => {
    expect(await ask(page(), join(out, 'site/img/a.svg'))).toBe(200)
    expect(await ask(page(), join(out, 'secret.txt'))).toBe(403)
    expect(await ask(page(), join(ws, 'reports/data.json'))).toBe(403)
    expect(await ask(page(), join(out, 'site/ws-data.json'))).toBe(403)
  })

  it('has them when a link in the workspace leads to it', async () => {
    const linked = join(ws, 'linked.html')
    expect(await ask(linked, linked)).toBe(200)
    expect(await ask(linked, join(ws, 'reports/data.json'))).toBe(403)
  })
})

describe('areas', () => {
  const at = (path: string): ReturnType<typeof parseLocalPageUrl> => parseLocalPageUrl(pages.addressOf(path))

  it('pages with the same rights share one, any other page is another origin with another key', () => {
    const plain = at(join(ws, 'index.html'))!
    expect(at(join(ws, 'reports/may.html'))).toMatchObject({ area: plain.area, key: plain.key })
    const others = [at(join(ws, '.agent/run/page.html'))!, at(join(out, 'site/index.html'))!]
    expect(new Set([plain, ...others].map((a) => a.area)).size).toBe(3)
    expect(new Set([plain, ...others].map((a) => a.key)).size).toBe(3)
  })

  it('a key opens only its own area', async () => {
    const plain = at(join(ws, 'index.html'))!
    const hidden = at(join(ws, '.agent/run/page.html'))!
    for (const url of [
      `local-page://${hidden.area}/${plain.key}${ws}/.agent/run/data.json`,
      `local-page://${plain.area}/guess${ws}/reports/data.json`,
      `local-page://${plain.area}${ws}/reports/data.json`,
      `local-page://f-0/${plain.key}${ws}/reports/data.json`
    ]) {
      expect((await pages.serve(new Request(url))).status, url).toBe(403)
      expect(pages.isIssued(url)).toBe(false)
    }
  })

  it('no longer opens once another workspace is open', async () => {
    const url = pages.addressOf(join(ws, 'reports/may.html'))
    root = out
    expect((await pages.serve(new Request(url))).status).toBe(403)
    root = ws
    expect((await pages.serve(new Request(url))).status).toBe(403)
  })
})

describe('who asks', () => {
  type Asked = Parameters<LocalPages['allowRequest']>[0]
  const asked = (url: string, resourceType: string, origin: string | null, parent?: string): boolean =>
    pages.allowRequest({
      url,
      resourceType,
      frame: origin === null ? null : { origin, parent: parent === undefined ? null : { origin: parent } }
    } as unknown as Asked)

  it('only a frame of the same area loads from it', () => {
    const url = pages.addressOf(join(ws, 'reports/may.html'))
    const other = pages.addressOf(join(out, 'site/index.html'))
    const own = 'local-page://workspace'
    for (const type of ['image', 'script', 'stylesheet', 'xhr', 'media', 'font', 'other']) {
      expect(asked(url, type, own)).toBe(true)
      expect(asked(url, type, 'https://example.com')).toBe(false)
      expect(asked(other, type, own)).toBe(false)
      expect(asked(url, type, 'null')).toBe(false)
      expect(asked(url, type, null)).toBe(false)
    }
  })

  it('a frame inside a page belongs to the page around it', () => {
    const url = pages.addressOf(join(ws, 'reports/may.html'))
    expect(asked(url, 'subFrame', own, own)).toBe(true)
    expect(asked(url, 'subFrame', 'https://example.com', own)).toBe(true)
    expect(asked(url, 'subFrame', own, 'https://example.com')).toBe(false)
  })
  const own = 'local-page://workspace'

  it('is refused another origin’s request, and any that is not a read', async () => {
    const page = join(ws, 'reports/may.html')
    const data = join(ws, 'reports/data.json')
    expect(await ask(page, data, { headers: { origin: 'https://example.com' } })).toBe(403)
    expect(await ask(page, data, { headers: { origin: 'null' } })).toBe(403)
    expect(await ask(page, data, { headers: { origin: own } })).toBe(200)
    expect(await ask(page, data, { method: 'POST' })).toBe(403)
  })
})

describe('serving', () => {
  it('answers a part of a file', async () => {
    const { area, key } = parseLocalPageUrl(pages.addressOf(join(ws, 'reports/may.html')))!
    const res = await pages.serve(
      new Request(`local-page://${area}/${key}${ws}/reports/data.json`, { headers: { range: 'bytes=1-6' } })
    )
    expect([res.status, res.headers.get('content-range'), await res.text()]).toEqual([206, 'bytes 1-6/10', '"beds"'])
  })

  it.each([
    [null, null],
    ['bytes=0-3', { start: 0, end: 3 }],
    ['bytes=4-', { start: 4, end: 9 }],
    ['bytes=-3', { start: 7, end: 9 }],
    ['bytes=2-99', { start: 2, end: 9 }],
    ['bytes=10-', 'invalid'],
    ['bytes=5-2', 'invalid'],
    ['bytes=0-1,4-5', null]
  ])('the range %s of 10 bytes', (header, expected) => {
    expect(byteRange(header, 10)).toEqual(expected)
  })

  it('names UTF-8 only when the page is', () => {
    expect(htmlType(new TextEncoder().encode('<p>Грядки'))).toBe('text/html; charset=utf-8')
    expect(htmlType(new Uint8Array([0x3c, 0x70, 0x3e, 0xc3, 0xf0]))).toBe('text/html')
  })
})
