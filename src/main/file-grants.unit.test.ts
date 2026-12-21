import { beforeEach, describe, expect, it } from 'vitest'

import { FileGrants } from './file-grants'

const SITE = 'https://draw.example'
const FILE = '/Users/me/plan.txt'
const PAGE = 7

describe('FileGrants', () => {
  let g: FileGrants
  beforeEach(() => {
    g = new FileGrants()
  })

  it('refuses a picked file until the Owner answers, then asks about that path', () => {
    expect(g.check(`${SITE}/`, FILE, 'read', false)).toBe(false)
    expect(g.toAsk(PAGE, SITE, 'plan.txt')).toBe(FILE)
    g.answer(PAGE, SITE, FILE, 'read')
    expect(g.check(`${SITE}/`, FILE, 'read', false)).toBe(true)
    expect(g.check(`${SITE}/`, FILE, 'change', false)).toBe(false)
    g.answer(PAGE, SITE, FILE, 'change')
    expect(g.check(`${SITE}/`, FILE, 'change', false)).toBe(true)
  })
  it('allows that file only: no other file, no folder, no other site', () => {
    g.answer(PAGE, SITE, FILE, 'change')
    expect(g.check(SITE, '/Users/me/plan.txt.bak', 'read', false)).toBe(false)
    expect(g.check(SITE, '/Users/me', 'read', true)).toBe(false)
    expect(g.check(SITE, FILE, 'read', true)).toBe(false)
    expect(g.check('https://other.example', FILE, 'read', false)).toBe(false)
  })
  it('asks only about a file the site was refused', () => {
    expect(g.toAsk(PAGE, SITE, 'plan.txt')).toBeNull()
    g.check('https://other.example', FILE, 'read', false)
    expect(g.toAsk(PAGE, SITE, 'plan.txt')).toBeNull()
  })
  it('a no holds for the page, and takes back nothing allowed before', () => {
    g.check(SITE, FILE, 'change', false)
    g.answer(PAGE, SITE, FILE, 'none')
    g.check(SITE, FILE, 'change', false)
    expect(g.toAsk(PAGE, SITE, 'plan.txt')).toBeNull()
    g.leave(PAGE)
    g.answer(PAGE, SITE, FILE, 'read')
    g.answer(PAGE, SITE, FILE, 'none')
    expect(g.check(SITE, FILE, 'read', false)).toBe(true)
  })
  it('ends when the page leaves', () => {
    g.answer(PAGE, SITE, FILE, 'change')
    g.leave(PAGE)
    expect(g.check(SITE, FILE, 'read', false)).toBe(false)
  })
})
