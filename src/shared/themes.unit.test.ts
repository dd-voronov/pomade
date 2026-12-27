import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { contrast, DEFAULT_THEME_ID, putTheme, themeDef, themeIdFrom, THEMES, themeTokens, type ColourToken } from './themes'

/** The declarations of tokens.css, a value that is one `var()` followed to what it names. */
function tokensCss(): Map<string, string> {
  const css = readFileSync(resolve(__dirname, '../renderer/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const all = new Map([...css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim().replace(/\s+/g, ' ')]))
  const follow = (value: string): string => {
    const named = /^var\((--[\w-]+)\)$/.exec(value)
    return named ? follow(all.get(named[1])!) : value
  }
  return new Map([...all].map(([k, v]) => [k, follow(v)]))
}

const COLOURS = new Map([...tokensCss()].filter(([, v]) => /#[0-9a-f]{3,8}\b|rgba?\(/i.test(v)))
const each = THEMES.map((t) => [t.name, t.id] as const)

describe('the themes', () => {
  it('are seven pairs, light then dark, with ids and names of their own', () => {
    expect(THEMES.map((t) => t.base)).toEqual(Array.from({ length: 7 }, () => ['light', 'dark']).flat())
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(14)
    expect(new Set(THEMES.map((t) => t.name)).size).toBe(14)
  })

  it("Diamond light, the default, has the values of tokens.css and sets nothing else", () => {
    expect(DEFAULT_THEME_ID).toBe('diamond-light')
    expect(COLOURS.size).toBeGreaterThan(60)
    expect(themeTokens('diamond-light')).toEqual(Object.fromEntries(COLOURS))
  })

  it.each(each)('%s sets every colour token of tokens.css, each a plain colour', (_name, id) => {
    const tokens = themeTokens(id)
    expect(Object.keys(tokens).sort()).toEqual([...COLOURS.keys()].sort())
    for (const [name, value] of Object.entries(tokens)) {
      expect(value, name).toMatch(/^((0 \d+px \d+px )?rgba\(\d+, \d+, \d+, [\d.]+\)|#[0-9a-f]{6})$/)
    }
  })

  it("Diamond light's status texts read 4.5:1 on every surface", () => {
    const t = themeTokens('diamond-light')
    for (const text of ['--danger-text', '--warning-text', '--ok-text'] as const) {
      for (const bg of ['--bg', '--panel', '--panel-raised'] as const) expect(contrast(t[text], t[bg]), `${text} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(t['--ok-text'], t['--ok-soft'])).toBeGreaterThanOrEqual(4.5)
  })

  it('works a theme out as the agreed drawing does', () => {
    expect(themeTokens('neon-club')).toMatchObject({
      '--border-strong': '#4a4357',
      '--text-muted': '#958ca3',
      '--badge-fg': '#ff4fb0',
      '--selection': 'rgba(255, 79, 176, 0.26)'
    })
    expect(themeTokens('day-club')).toMatchObject({
      '--border-strong': '#cdc6d5',
      '--text-muted': '#665778',
      '--badge-fg': '#c41d8a',
      '--accent-contrast': '#ffffff'
    })
  })
})

// Diamond light is given, not worked out: its muted text and labels are as they are.
describe.each(each.filter(([, id]) => id !== 'diamond-light'))('%s reads', (_name, id) => {
  const t = themeTokens(id)
  const on = (text: ColourToken, ...under: ColourToken[]): number => Math.min(...under.map((bg) => contrast(t[text], t[bg])))
  const surfaces = ['--bg', '--panel', '--panel-raised'] as const

  it('text in the editor 7:1; muted text, links and git names 4.5:1 on every surface', () => {
    expect(on('--text', '--panel-raised')).toBeGreaterThanOrEqual(7)
    for (const name of ['--text-muted', '--accent-active', '--badge-fg', '--git-modified', '--git-new', '--git-conflict'] as const) {
      expect(on(name, ...surfaces), name).toBeGreaterThanOrEqual(4.5)
    }
    for (const name of ['--syntax-property', '--syntax-type', '--syntax-function'] as const) {
      expect(on(name, ...surfaces), name).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('a status as text 4.5:1 on every surface and on its own soft fill', () => {
    for (const status of ['danger', 'warning', 'ok'] as const) {
      expect(on(`--${status}-text`, ...surfaces, `--${status}-soft`), status).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('labels on the accent, at rest and hovered, and on a badge 4.5:1', () => {
    expect(on('--accent-contrast', '--accent', '--accent-hover')).toBeGreaterThanOrEqual(4.5)
    expect(on('--badge-fg', '--badge-bg')).toBeGreaterThanOrEqual(4.5)
  })

  it('text on a coloured tab or row, at rest and in front, 4.5:1', () => {
    for (const hue of ['red', 'amber', 'green', 'teal', 'blue', 'purple'] as const) {
      expect(on('--text', `--tab-tint-${hue}`, `--tab-tint-${hue}-active`, `--row-tint-${hue}-medium`), hue).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('themeIdFrom', () => {
  it.each([undefined, null, 7, '', 'midnight', 'toString', {}])('reads %j as the default', (raw) => {
    expect(themeIdFrom(raw)).toBe('diamond-light')
  })
  it('keeps the id of a theme', () => {
    expect(THEMES.map((t) => themeIdFrom(t.id))).toEqual(THEMES.map((t) => t.id))
    expect(themeDef('graphite').name).toBe('Graphite')
  })
})

it('putTheme puts the tokens, the color-scheme and the id on the root', () => {
  const style: Record<string, string> = {}
  const attributes: Record<string, string> = {}
  putTheme(
    { style: { setProperty: (k, v) => void (style[k] = v) }, setAttribute: (k, v) => void (attributes[k] = v) },
    'espresso'
  )
  expect(style).toEqual({ ...themeTokens('espresso'), 'color-scheme': 'dark' })
  expect(attributes).toEqual({ 'data-theme': 'espresso' })
})
