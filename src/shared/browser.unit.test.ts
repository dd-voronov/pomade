import { describe, expect, it } from 'vitest'

import {
  addressShown,
  hostOf,
  isBrowsableUrl,
  isLoadableUrl,
  isWebAddress,
  loadFailure,
  nextZoom,
  pageKeyAction,
  pageSourceAddress,
  pageTitle,
  parseAddress,
  sourcePage,
  webLinkPlace,
  type PageKeyInput
} from './browser'

describe('parseAddress', () => {
  const url = (u: string): unknown => ({ kind: 'url', url: u })
  const search = (q: string): unknown => ({ kind: 'search', url: `https://www.google.com/search?q=${q}` })

  it.each([
    ['https://example.com/a?b=c#d', url('https://example.com/a?b=c#d')],
    ['  http://example.com  ', url('http://example.com/')],
    ['HTTPS://Example.com', url('https://example.com/')],
    ['example.com', url('https://example.com/')],
    ['docs.example.co.uk/guide', url('https://docs.example.co.uk/guide')],
    ['example.com:8443/x', url('http://example.com:8443/x')],
    ['localhost', url('http://localhost/')],
    ['localhost:5173', url('http://localhost:5173/')],
    ['localhost:5173/app?x=1', url('http://localhost:5173/app?x=1')],
    ['127.0.0.1:8080', url('http://127.0.0.1:8080/')],
    ['[::1]:3000/', url('http://[::1]:3000/')],
    ['192.168.1.10', url('https://192.168.1.10/')],
    ['пример.рф', url('https://xn--e1afmkfd.xn--p1ai/')],
    ['nas:8080', url('http://nas:8080/')],
    ['about:blank', url('about:blank')]
  ])('%s is an address', (text, expected) => {
    expect(parseAddress(text)).toEqual(expected)
  })

  it.each([
    ['tomato', search('tomato')],
    ['when to plant tomatoes', search('when%20to%20plant%20tomatoes')],
    ['what is 1.5 + 2', search('what%20is%201.5%20%2B%202')],
    ['3.14', search('3.14')],
    ['note: call Nora', search('note%3A%20call%20Nora')],
    ['a & b = c?', search('a%20%26%20b%20%3D%20c%3F')]
  ])('%s is searched', (text, expected) => {
    expect(parseAddress(text)).toEqual(expected)
  })

  it('names a scheme the browser does not open', () => {
    expect(parseAddress('mailto:user@example.com')).toEqual({ kind: 'unsupported', scheme: 'mailto' })
    expect(parseAddress('javascript:alert(1)')).toEqual({ kind: 'unsupported', scheme: 'javascript' })
  })

  it.each([
    ['file:///Users/me/my%20report.html?a=1#costs', '/Users/me/my report.html', '?a=1#costs'],
    ['FILE://localhost/tmp/a.md', '/tmp/a.md', ''],
    ['/Users/me/report.html', '/Users/me/report.html', ''],
    ['/Users/me/report.html#costs', '/Users/me/report.html', '#costs'],
    ['~/notes/what is #1.md', '~/notes/what is #1.md', '']
  ])('%s is a file', (text, path, suffix) => {
    expect(parseAddress(text)).toEqual({ kind: 'file', path, suffix })
  })

  it('searches a relative path, and says it may be one', () => {
    expect(parseAddress('reports/may.html')).toEqual({
      kind: 'search',
      url: 'https://www.google.com/search?q=reports%2Fmay.html',
      path: 'reports/may.html'
    })
  })

  it('is null for nothing typed', () => {
    expect(parseAddress('')).toBeNull()
    expect(parseAddress('   ')).toBeNull()
  })
})

describe('isBrowsableUrl', () => {
  it.each(['http://localhost:3000/', 'https://example.com', 'about:blank', 'local-page://workspace/k/a.html'])('%s', (u) => expect(isBrowsableUrl(u)).toBe(true))
  it.each(['file:///etc/hosts', 'pomade-app://planner/', 'chrome://settings', 'javascript:1', 'about:srcdoc', '', 'nonsense'])(
    'not %s',
    (u) => expect(isBrowsableUrl(u)).toBe(false)
  )
})

describe("a page's source", () => {
  const source = pageSourceAddress('https://example.com/garden')
  it('is an address of its own, which only Pomade loads', () => {
    expect(source).toBe('view-source:https://example.com/garden')
    expect(sourcePage(source)).toBe('https://example.com/garden')
    expect(isLoadableUrl(source)).toBe(true)
    expect(isBrowsableUrl(source)).toBe(false)
  })
  it('is of web pages only', () => {
    for (const u of ['view-source:file:///etc/hosts', 'view-source:local-page://workspace/k/a.html', 'view-source:', 'https://example.com']) expect(sourcePage(u)).toBeNull()
    expect(isLoadableUrl('view-source:file:///etc/hosts')).toBe(false)
    expect(isLoadableUrl('https://example.com')).toBe(true)
  })
  it('can be typed, and is named by its page', () => {
    expect(parseAddress(source)).toEqual({ kind: 'url', url: source })
    expect(parseAddress('view-source:file:///etc/hosts')).toEqual({ kind: 'unsupported', scheme: 'view-source' })
    expect(pageTitle('', source)).toBe('Source: example.com/garden')
    expect(hostOf(source)).toBe('example.com')
  })
})

describe('nextZoom', () => {
  it("steps through Chrome's levels and stops at the ends", () => {
    expect(nextZoom(1, 1)).toBe(1.1)
    expect(nextZoom(1, -1)).toBe(0.9)
    expect(nextZoom(5, 1)).toBe(5)
    expect(nextZoom(0.25, -1)).toBe(0.25)
    expect(nextZoom(1.75, 0)).toBe(1)
  })
  it('takes a factor that is a hair off a level, or between two', () => {
    expect(nextZoom(1.1000000001, 1)).toBe(1.25)
    expect(nextZoom(1.0999999999, 1)).toBe(1.25)
    expect(nextZoom(1.0999999999, -1)).toBe(1)
    expect(nextZoom(1.2, 1)).toBe(1.25)
    expect(nextZoom(1.2, -1)).toBe(1.1)
  })
})

describe('titles and the address shown', () => {
  it('titles the tab by the page, else its host, else New tab', () => {
    expect(pageTitle('Garden Almanac', 'https://example.com/')).toBe('Garden Almanac')
    expect(pageTitle('  ', 'http://localhost:5173/x')).toBe('localhost:5173')
    expect(pageTitle('http://localhost:5173/x', 'http://localhost:5173/x')).toBe('localhost:5173')
    expect(pageTitle('', '')).toBe('New tab')
    expect(pageTitle('about:blank', 'about:blank')).toBe('New tab')
  })
  it('shows no address for the blank page', () => {
    expect(addressShown('about:blank')).toBe('')
    expect(addressShown('https://example.com/')).toBe('https://example.com/')
    expect(hostOf('not a url')).toBe('not a url')
  })
})

describe('loadFailure', () => {
  const headline = (code: number, url = 'http://localhost:5173/'): string | undefined => loadFailure(code, url)?.headline
  it('says each failure in plain words', () => {
    expect(headline(-102)).toBe('Nothing is running at localhost:5173')
    expect(headline(-105, 'https://exmaple.test/')).toBe("Can't find exmaple.test")
    expect(headline(-106)).toBe('No internet connection')
    expect(headline(-118)).toBe('localhost:5173 took too long to answer')
    expect(headline(-101)).toBe('localhost:5173 closed the connection')
    expect(headline(-201, 'https://example.com/')).toBe("example.com's certificate can't be trusted")
    expect(headline(-300)).toBe("That address isn't valid")
    expect(headline(-301)).toBe("Pomade's browser can't open this address")
    expect(headline(-2)).toBe("Couldn't load localhost:5173")
  })
  it('says nothing for a load cut short', () => {
    expect(loadFailure(-3, 'http://localhost:5173/')).toBeNull()
  })
})

describe('pageKeyAction', () => {
  const key = (code: string, mods: Partial<PageKeyInput> = {}): PageKeyInput => ({
    type: 'keyDown',
    key: '',
    code,
    meta: true,
    control: false,
    alt: false,
    shift: false,
    ...mods
  })

  it('takes Cmd+L, the tab chords of the menu, Pomade window chords and app shortcuts', () => {
    expect(pageKeyAction(key('KeyL'), [])).toEqual({ kind: 'address' })
    expect(pageKeyAction(key('KeyT'), [])).toEqual({ kind: 'menu', itemId: 'menu-new-terminal-tab' })
    expect(pageKeyAction(key('KeyW'), [])).toEqual({ kind: 'menu', itemId: 'menu-close-tab' })
    expect(pageKeyAction(key('KeyT', { shift: true }), [])).toEqual({ kind: 'menu', itemId: 'menu-reopen-closed-tab' })
    expect(pageKeyAction(key('KeyH', { shift: true }), [])).toEqual({ kind: 'forward' })
    expect(pageKeyAction(key('KeyA', { shift: true }), ['Cmd+Shift+A'])).toEqual({ kind: 'forward' })
  })

  it('leaves everything else to the page', () => {
    expect(pageKeyAction(key('KeyA', { shift: true }), [])).toBeNull()
    // Save is Pomade's only over a local page.
    expect(pageKeyAction(key('KeyS'), [], { localPage: true })).toEqual({ kind: 'forward' })
    expect(pageKeyAction(key('KeyS'), [])).toBeNull()
    // Cmd+Shift+M only over a page that takes comments.
    expect(pageKeyAction(key('KeyM', { shift: true }), [], { takesComments: true })).toEqual({ kind: 'forward' })
    expect(pageKeyAction(key('KeyM', { shift: true }), [], { localPage: true })).toBeNull()
    expect(pageKeyAction(key('KeyB'), [])).toBeNull()
    expect(pageKeyAction(key('KeyC'), [])).toBeNull()
    expect(pageKeyAction(key('KeyL', { shift: true }), [])).toBeNull()
    expect(pageKeyAction(key('KeyL', { meta: false }), [])).toBeNull()
    expect(pageKeyAction(key('KeyL', { type: 'keyUp' }), [])).toBeNull()
  })
})

describe('where a web link opens', () => {
  const [none, cmd, cmdShift, shift] = [
    { metaKey: false, shiftKey: false },
    { metaKey: true, shiftKey: false },
    { metaKey: true, shiftKey: true },
    { metaKey: false, shiftKey: true }
  ]
  it('a click and Cmd+click follow the setting, Cmd+Shift+click goes to the other place', () => {
    for (const place of ['pomade', 'default-browser'] as const) {
      expect([undefined, none, cmd, shift].map((g) => webLinkPlace(place, g))).toEqual([place, place, place, place])
    }
    expect(webLinkPlace('pomade', cmdShift)).toBe('default-browser')
    expect(webLinkPlace('default-browser', cmdShift)).toBe('pomade')
  })

  it('only http and https are web addresses', () => {
    expect(['https://example.com', 'HTTP://localhost:5173/'].map(isWebAddress)).toEqual([true, true])
    expect(['mailto:user@example.com', 'file:///a.html', 'javascript:alert(1)', 'about:blank', ''].some(isWebAddress)).toBe(false)
  })
})
