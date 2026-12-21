import { describe, expect, it } from 'vitest'

import { localPageUrl } from './local-pages'
import { suggestPages, visitAddress, type Visit } from './visited-pages'

describe('visitAddress', () => {
  it.each([
    ['https://quizlab.example/a?b=1', 'https://quizlab.example/a?b=1'],
    ['https://quizlab.example/a#costs', 'https://quizlab.example/a'],
    ['https://quizlab.example/#access_token=secret', 'https://quizlab.example/'],
    ['https://quizlab.example/#/settings', 'https://quizlab.example/#/settings'],
    ['https://quizlab.example/#!/settings', 'https://quizlab.example/#!/settings'],
    ['https://nora:plum@quizlab.example/a', 'https://quizlab.example/a'],
    ['file:///Users/me/spring%20yield.html?y=1#costs', 'file:///Users/me/spring%20yield.html?y=1'],
    ['file:///Users/me/app.html#/beds', 'file:///Users/me/app.html#/beds'],
    [localPageUrl('ws', 'secret-key', '/Users/me/spring yield.html', '#costs'), 'file:///Users/me/spring%20yield.html']
  ])('%s is kept as %s', (url, kept) => {
    expect(visitAddress(url)).toBe(kept)
    expect(visitAddress(kept)).toBe(kept)
  })
  it.each([
    'about:blank',
    '',
    'view-source:https://quizlab.example/',
    'data:text/html,hello',
    'blob:https://quizlab.example/1',
    'local-page://ws',
    'local-page://ws/secret-key',
    'https://',
    `https://quizlab.example/?q=${'x'.repeat(2100)}`
  ])('%s is not kept', (url) => expect(visitAddress(url)).toBeNull())
})

describe('suggestPages', () => {
  const NOW = 1_800_000_000_000
  const DAY = 86_400_000
  const visit = (url: string, title = '', days = 0, count = 1): Visit => ({ url, title, at: NOW - days * DAY, count })
  const urls = (visits: Visit[], text: string): string[] => suggestPages(visits, text, NOW).map((p) => p.url)

  it('finds part of an address or a title, whatever the case', () => {
    const visits = [visit('https://quizlab.example/beds', 'Garden Almanac'), visit('https://other.example/')]
    for (const text of ['almanac', 'GARD', 'lab.ex', 'https://quizlab', 'http://www.quizlab', 'beds alman']) {
      expect(urls(visits, text), text).toEqual(['https://quizlab.example/beds'])
    }
    for (const text of ['', '  ', 'https://', 'alman tulips']) expect(urls(visits, text), text).toEqual([])
  })
  it('reads an address as it is written: spaces, other scripts, accents apart', () => {
    const visits = [visit('file:///Users/me/spring%20yield.html'), visit('https://a.example/%D1%81%D0%B0%D0%B4'), visit('file:///Users/me/cafe\u0301.html')]
    expect(urls(visits, '/Users/me/spring y')).toEqual([visits[0].url])
    expect(urls(visits, 'сад')).toEqual([visits[1].url])
    expect(urls(visits, 'caf\u00e9')).toEqual([visits[2].url])
    expect(urls([visit('https://a.example/100%')], '100%')).toEqual(['https://a.example/100%'])
  })
  it('puts an address that starts with the text first, then word starts, then the rest', () => {
    const visits = [
      visit('https://a.example/', 'Replant', 0, 50),
      visit('https://b.example/', 'My plants', 0, 20),
      visit('https://plants.example/', '', 30)
    ]
    expect(urls(visits, 'plant')).toEqual(['https://plants.example/', 'https://b.example/', 'https://a.example/'])
  })
  it('among equals, the one visited more often and more lately', () => {
    const visits = [visit('https://x.example/old', '', 60, 10), visit('https://x.example/often', '', 1, 9), visit('https://x.example/now')]
    expect(urls(visits, 'x.ex')).toEqual(['https://x.example/often', 'https://x.example/now', 'https://x.example/old'])
  })
  it('gives eight at most', () => {
    expect(urls(Array.from({ length: 20 }, (_, i) => visit(`https://x.example/${i}`)), 'x')).toHaveLength(8)
  })
})
