import { describe, expect, it } from 'vitest'

import {
  backgroundOf,
  backgroundsFrom,
  defaultBackground,
  isPlain,
  plainBackground,
  strengthCounts,
  withBackground,
  withLayer,
  type ThemeBackground
} from './theme-backgrounds'
import { THEMES } from './themes'

const layersOf = (b: ThemeBackground): string =>
  [b.gradient && 'gradient', b.texture && 'texture', b.seeThrough && 'see-through', b.strength].filter(Boolean).join(' ')

describe('the defaults', () => {
  it('are the agreed ones, see-through in none', () => {
    expect(Object.fromEntries(THEMES.map((t) => [t.id, layersOf(defaultBackground(t.id))]))).toEqual({
      'diamond-light': 'subtle',
      'diamond-dark': 'gradient texture subtle',
      'emerald-light': 'gradient subtle',
      'emerald-dark': 'gradient subtle',
      'day-club': 'gradient texture subtle',
      'neon-club': 'gradient texture stronger',
      paper: 'gradient stronger',
      espresso: 'gradient texture subtle',
      'rose-pine-dawn': 'gradient texture stronger',
      'rose-pine': 'gradient texture subtle',
      'catppuccin-latte': 'gradient texture subtle',
      'catppuccin-mocha': 'gradient subtle',
      chalk: 'texture stronger',
      graphite: 'gradient texture stronger'
    })
  })
})

describe('changing a background', () => {
  const paper = defaultBackground('paper')

  it('switches one layer and leaves the others; plain switches all three off and keeps the strength', () => {
    expect(layersOf(withLayer(paper, 'texture', true))).toBe('gradient texture stronger')
    expect(layersOf(withLayer(withLayer(paper, 'texture', true), 'gradient', false))).toBe('texture stronger')
    expect(layersOf(plainBackground(withLayer(paper, 'seeThrough', true)))).toBe('stronger')
    expect(isPlain(plainBackground(paper))).toBe(true)
    expect(isPlain(withLayer(plainBackground(paper), 'seeThrough', true))).toBe(false)
  })

  it('the strength counts with the gradient or the texture on', () => {
    expect(strengthCounts(paper)).toBe(true)
    expect(strengthCounts(withLayer(plainBackground(paper), 'texture', true))).toBe(true)
    expect(strengthCounts(withLayer(plainBackground(paper), 'seeThrough', true))).toBe(false)
  })

  it('keeps only what differs from the default, theme by theme', () => {
    const one = withBackground({}, 'paper', withLayer(paper, 'texture', true))
    const two = withBackground(one, 'chalk', plainBackground(defaultBackground('chalk')))
    expect(Object.keys(two)).toEqual(['paper', 'chalk'])
    expect(layersOf(backgroundOf('paper', two))).toBe('gradient texture stronger')
    expect(backgroundOf('espresso', two)).toBe(defaultBackground('espresso'))
    expect(Object.keys(withBackground(two, 'paper', { ...paper }))).toEqual(['chalk'])
  })
})

describe('backgroundsFrom', () => {
  const NONE: unknown[] = [undefined, null, 7, 'paper', [], [1], { midnight: { gradient: true } }, { toString: {} }, { paper: null }, { paper: 'x' }]
  it('reads anything else as none', () => {
    for (const raw of NONE) expect(backgroundsFrom(raw), JSON.stringify(raw)).toEqual({})
  })

  it('takes a missing or wrong field from the default, drops unknown ones and what is the default', () => {
    expect(
      backgroundsFrom({
        paper: { texture: true, gradient: 'no', strength: 'loud', colour: '#fff' },
        chalk: { texture: true, strength: 'stronger' },
        espresso: { seeThrough: true, strength: 'stronger' }
      })
    ).toEqual({
      paper: { gradient: true, texture: true, seeThrough: false, strength: 'stronger' },
      espresso: { gradient: true, texture: true, seeThrough: true, strength: 'stronger' }
    })
  })
})
