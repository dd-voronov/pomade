import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {} }))

import { parseVisits, VISITS_MAX, VisitBook } from './visited-pages'

const URL_A = 'https://quizlab.example/a'

describe('VisitBook', () => {
  it('counts visits to one address and keeps its title until another is told', () => {
    const changed = vi.fn()
    const b = new VisitBook([], changed)
    b.visit(URL_A, 1)
    b.name(URL_A, '  Beds ')
    b.visit(URL_A, 2)
    expect(b.list()).toEqual([{ url: URL_A, title: 'Beds', at: 2, count: 2 }])
    b.name(URL_A, '')
    b.name(URL_A, 'Beds')
    expect(changed).toHaveBeenCalledTimes(3)
  })
  it('a title that comes after the clear brings nothing back', () => {
    const changed = vi.fn()
    const b = new VisitBook([{ url: URL_A, title: 'Beds', at: 1, count: 1 }], changed)
    b.clear()
    b.name(URL_A, 'Beds')
    expect(b.list()).toEqual([])
    expect(changed).not.toHaveBeenCalled()
  })
  it('drops the page visited longest ago when full', () => {
    const many = Array.from({ length: VISITS_MAX }, (_, i) => ({ url: `https://x.example/${i}`, title: '', at: i, count: 1 }))
    const b = new VisitBook([...many].reverse(), () => {})
    b.visit('https://x.example/0', VISITS_MAX)
    b.visit(URL_A, VISITS_MAX + 1)
    const urls = b.list().map((v) => v.url)
    expect(urls).toHaveLength(VISITS_MAX)
    expect(urls).not.toContain('https://x.example/1')
    expect(urls).toContain('https://x.example/0')
  })
})

describe('parseVisits', () => {
  it('reads what was written, and drops what is no visit', () => {
    const good = { url: URL_A, title: 'Beds', at: 5, count: 2 }
    const bad = [null, 3, {}, { url: 'local-page://ws/key/a.html' }, { url: 'javascript:1' }, { url: 'https://nora:plum@quizlab.example/' }]
    expect(parseVisits(JSON.stringify({ pages: [good, ...bad, { url: `${URL_A}b`, at: 'x', count: null }] }))).toEqual([
      good,
      { url: `${URL_A}b`, title: '', at: 0, count: 1 }
    ])
  })
  it.each(['', '{"pages":[{"url"', 'null', '[]', '{"pages":{}}'])('a damaged file %j has none', (text) => expect(parseVisits(text)).toEqual([]))
})
