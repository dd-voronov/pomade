import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {}, systemPreferences: {} }))

import { parseSiteAnswers, SiteAnswerBook } from './site-permissions'

const SITE = 'https://quizlab.example'

describe('SiteAnswerBook', () => {
  const book = (): { b: SiteAnswerBook; saved: ReturnType<typeof vi.fn> } => {
    const saved = vi.fn()
    return { b: new SiteAnswerBook(new Map(), saved), saved }
  }
  it('refuses until allowed, for that site and that permission only', () => {
    const { b, saved } = book()
    expect(b.allowed(SITE, 'camera')).toBe(false)
    b.set(SITE, ['camera'], 'allow')
    expect(b.allowed(SITE, 'camera')).toBe(true)
    expect(b.allowed(SITE, 'microphone')).toBe(false)
    expect(b.allowed('http://quizlab.example', 'camera')).toBe(false)
    expect(b.allowed(null, 'camera')).toBe(false)
    expect(saved).toHaveBeenCalledWith({ sites: { [SITE]: { camera: 'allow' } } })
  })
  it('a refusal is an answer; taking one back leaves the others', () => {
    const { b, saved } = book()
    b.set(SITE, ['camera', 'microphone'], 'block')
    expect(b.answers(SITE)).toEqual({ camera: 'block', microphone: 'block' })
    b.set(SITE, ['camera'], null)
    expect(b.answers(SITE)).toEqual({ microphone: 'block' })
    b.set(SITE, ['microphone'], null)
    expect(saved).toHaveBeenLastCalledWith({ sites: {} })
  })
  it('clear forgets every site', () => {
    const { b } = book()
    b.set(SITE, ['camera'], 'allow')
    b.clear()
    expect(b.allowed(SITE, 'camera')).toBe(false)
  })
})

it('parseSiteAnswers keeps only answers', () => {
  expect(parseSiteAnswers('not json').size).toBe(0)
  expect(parseSiteAnswers('null').size).toBe(0)
  expect(parseSiteAnswers('{"sites":3}').size).toBe(0)
  const sites = parseSiteAnswers(
    JSON.stringify({ sites: { [SITE]: { camera: 'allow', location: 'maybe', usb: 'allow' }, 'https://b.example': { usb: 'allow' }, x: null } })
  )
  expect([...sites]).toEqual([[SITE, { camera: 'allow' }]])
})
