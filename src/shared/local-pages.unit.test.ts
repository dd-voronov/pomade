// T-366 — the two addresses of a local page.

import { describe, expect, it } from 'vitest'

import { fileAddress, isHtmlPath, localPageUrl, parseFileAddress, parseLocalPageUrl, shownAddress } from './local-pages'

describe('file addresses', () => {
  it.each(['/Users/me/may.html', '/Users/me/50% off? #1 "a".html', '/Users/me/отчёт за май.html', '/a/%2e%2e/b.html'])(
    '%s reads back',
    (path) => {
      expect(parseFileAddress(fileAddress(path, '?a=1#b'))).toEqual({ path, suffix: '?a=1#b' })
      expect(parseLocalPageUrl(new URL(localPageUrl('workspace', 'k', path, '?a=1#b')).href)).toEqual({
        area: 'workspace', key: 'k', path, suffix: '?a=1#b'
      })
    }
  )

  it('stays readable in any script', () => {
    expect(fileAddress('/Users/me/отчёт за май.html')).toBe('file:///Users/me/отчёт%20за%20май.html')
  })

  it('is no address of another machine, a website or a broken escape', () => {
    expect(parseFileAddress('file://server/share/a.html')).toBeNull()
    expect(parseFileAddress('https://example.com/a.html')).toBeNull()
    expect(parseFileAddress('file:///a%ZZ.html')).toBeNull()
  })

  it('shows a page by its file', () => {
    expect(shownAddress('local-page://workspace/k/Users/me/a%20b.html#x')).toBe('file:///Users/me/a%20b.html#x')
    expect(shownAddress('https://example.com/')).toBe('https://example.com/')
  })
})

it('html files, and nothing else, are pages', () => {
  expect(['a.html', 'x/B.HTM'].every(isHtmlPath)).toBe(true)
  expect(['a.xhtml', 'a.html.md', '.html', 'x/.html', 'html', ''].some(isHtmlPath)).toBe(false)
})
