import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  DEFAULT_THEME_ROTATION,
  localDay,
  nextThemes,
  nextTurnAt,
  themeRotationFrom,
  turnNow,
  type RotationPeriod,
  type ThemeRotation
} from './theme-rotation'
import { THEMES, type ThemeId } from './themes'

const ALL = THEMES.map((t) => t.id)
const first = (): number => 0
const rotation = (over: Partial<ThemeRotation> = {}): ThemeRotation => ({
  ...DEFAULT_THEME_ROTATION,
  on: true,
  every: 'day',
  since: '2026-03-10',
  ...over
})
/** A local time, `2026-03-10 04:00`. */
const at = (local: string): Date => new Date(local.replace(' ', 'T'))
const turn = (r: ThemeRotation, now: string, inUse: ThemeId = 'diamond-light'): ReturnType<typeof turnNow> =>
  turnNow(r, inUse, at(now), first)

const zone = process.env.TZ
beforeEach(() => {
  process.env.TZ = 'Europe/Madrid'
})
afterEach(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

describe('when a turn ends', () => {
  it.each<[RotationPeriod, string, string]>([
    ['day', '2026-03-10', '2026-03-11'],
    ['week', '2026-03-10', '2026-03-17'],
    ['two-weeks', '2026-12-27', '2027-01-10'],
    ['month', '2026-12-27', '2027-01-27'],
    // A month without the day gives its last one.
    ['month', '2027-01-31', '2027-02-28'],
    ['month', '2028-01-31', '2028-02-29'],
    // Clocks change in Spain on 29 March and 25 October 2026.
    ['day', '2026-03-28', '2026-03-29'],
    ['week', '2026-03-25', '2026-04-01'],
    ['day', '2026-10-24', '2026-10-25'],
    ['month', '2026-10-10', '2026-11-10']
  ])('%s from %s: on %s from four in the morning, not a minute before', (every, since, day) => {
    const r = rotation({ every, since })
    expect(nextTurnAt(every, since)).toEqual(at(`${day} 04:00`))
    expect(turn(r, `${day} 03:59`)).toBeNull()
    expect(turn(r, `${day} 04:00`)).toEqual({ theme: 'diamond-dark', since: day })
  })

  it('a turn taken late in the day does not move the next one through the day', () => {
    expect(turn(rotation({ since: turn(rotation(), '2026-03-11 22:40')!.since }), '2026-03-12 04:00')).not.toBeNull()
  })

  it('after a long absence one theme comes, not several, and has a whole turn', () => {
    const late = turn(rotation({ every: 'week' }), '2026-06-03 11:00')!
    expect(late).toEqual({ theme: 'diamond-dark', since: '2026-06-03' })
    const then = rotation({ every: 'week', since: late.since })
    expect(turn(then, '2026-06-03 11:01', late.theme)).toBeNull()
    expect(turn(then, '2026-06-10 03:59', late.theme)).toBeNull()
    expect(turn(then, '2026-06-10 04:00', late.theme)).toEqual({ theme: 'emerald-light', since: '2026-06-10' })
  })

  it('nothing comes while it is off, or with nothing to change to', () => {
    expect(turn(rotation({ on: false }), '2027-01-01 12:00')).toBeNull()
    expect(turn(rotation({ themes: ['diamond-light'] }), '2027-01-01 12:00')).toBeNull()
    expect(turn(rotation({ themes: [] }), '2027-01-01 12:00')).toBeNull()
  })
})

describe('a clock that jumps', () => {
  it('set back within the turn: the turn ends on its day', () => {
    const r = rotation({ every: 'week' })
    expect(turn(r, '2026-03-10 09:00')).toBeNull()
    expect(turn(r, '2026-03-17 04:00')).not.toBeNull()
  })

  it('right again after it was far ahead: the theme stays and its turn starts today', () => {
    const r = rotation({ since: '2031-01-01' })
    expect(turn(r, '2026-03-10 12:00', 'paper')).toEqual({ theme: 'paper', since: '2026-03-10' })
  })

  it('a flight west makes today yesterday: the turn stays', () => {
    process.env.TZ = 'Asia/Tokyo'
    const now = new Date('2026-03-10T01:00:00Z')
    const r = rotation({ every: 'week', since: localDay(now) })
    expect(r.since).toBe('2026-03-10')
    process.env.TZ = 'America/Los_Angeles'
    expect(localDay(now)).toBe('2026-03-09')
    expect(turnNow(r, 'paper', now, first)).toBeNull()
  })

  it('in another time zone the turn ends on the same day, by the clock there', () => {
    const r = rotation({ every: 'week' })
    process.env.TZ = 'America/New_York'
    expect(turnNow(r, 'paper', new Date('2026-03-17T07:59:00Z'), first)).toBeNull()
    expect(turnNow(r, 'paper', new Date('2026-03-17T08:00:00Z'), first)).not.toBeNull()
  })

  it.each(['', 'yesterday', '2026-02-30', '2026-13-01', '2026-3-1'])('a start that is no day (%j): the turn starts today', (since) => {
    expect(turn(rotation({ since }), '2026-03-10 12:00', 'paper')).toEqual({ theme: 'paper', since: '2026-03-10' })
  })
})

describe('which theme comes', () => {
  it('as listed: the next one that takes part, round the end of the list, also from one that does not', () => {
    const r = rotation({ themes: ['diamond-dark', 'paper', 'chalk'] })
    expect(nextThemes(r, 'diamond-dark')).toEqual(['paper'])
    expect(nextThemes(r, 'chalk')).toEqual(['diamond-dark'])
    expect(nextThemes(r, 'graphite')).toEqual(['diamond-dark'])
    expect(nextThemes(r, 'espresso')).toEqual(['chalk'])
  })

  it('random: any that takes part, never the one in use', () => {
    const r = rotation({ order: 'random' })
    const now = at('2026-03-11 09:00')
    const seen = Array.from({ length: 1000 }, (_, i) => turnNow(r, 'paper', now, () => i / 1000)!.theme)
    expect(new Set(seen)).toEqual(new Set(ALL.filter((id) => id !== 'paper')))
    const two = rotation({ order: 'random', themes: ['paper', 'chalk'] })
    expect(turnNow(two, 'paper', now, () => 0.999)!.theme).toBe('chalk')
  })
})

describe('themeRotationFrom', () => {
  it('nothing stored: off, every two weeks, as listed, all themes', () => {
    const expected = { on: false, every: 'two-weeks', order: 'listed', themes: ALL, since: '' }
    for (const raw of [undefined, null, 'on', [], {}]) expect(themeRotationFrom(raw)).toEqual(expected)
  })

  it('keeps what is right and mends the rest', () => {
    expect(
      themeRotationFrom({ on: true, every: 'hour', order: 'random', themes: ['chalk', 'gone', 7, 'paper', 'chalk'], since: 5, more: 1 })
    ).toEqual({ on: true, every: 'two-weeks', order: 'random', themes: ['paper', 'chalk'], since: '' })
    expect(themeRotationFrom({ on: 'yes' }).on).toBe(false)
  })

  it('left with fewer than two themes that exist, it is off', () => {
    expect(themeRotationFrom({ on: true, themes: ['gone', 'paper'] })).toMatchObject({ on: false, themes: ['paper'] })
  })
})
