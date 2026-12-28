import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { terminalThemeOf } from 'pomade-kit/terminal-theme'
import { describe, expect, it } from 'vitest'

import { backdropVariables, strongestUnder } from './backdrop'
import { contrast, mix } from './colour'
import { defaultBackground, plainBackground, type ThemeBackground } from './theme-backgrounds'
import {
  DEFAULT_THEME_ID,
  putTheme,
  themeDef,
  themeIdFrom,
  THEMES,
  themeTokens,
  sameTheme,
  tokensInUse,
  type ColourToken,
  type ThemeId
} from './themes'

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

/** How far apart two colours look: their distance in OKLab, 0 for the same, 1 from black to white. */
function apart(a: string, b: string): number {
  const lab = (hex: string): number[] => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
    ]
  }
  const [x, y] = [lab(a), lab(b)]
  return Math.hypot(...x.map((v, i) => v - y[i]))
}

const COLOURS = new Map([...tokensCss()].filter(([, v]) => /#[0-9a-f]{3,8}\b|rgba?\(/i.test(v)))
/** A theme with nothing drawn behind it. */
const plain = (id: ThemeId): ThemeBackground => plainBackground(defaultBackground(id))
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

  it.each(each)('%s has the colours a terminal tells its programs', (_name, id) => {
    const tokens = themeTokens(id)
    expect(terminalThemeOf({ base: themeDef(id).base, tokens })).toEqual({
      base: themeDef(id).base,
      colours: [tokens['--text'], tokens['--panel-raised'], tokens['--accent']]
    })
  })

  it.each(each)('%s sets every colour token of tokens.css, each a plain colour', (_name, id) => {
    const tokens = themeTokens(id)
    expect(Object.keys(tokens).sort()).toEqual([...COLOURS.keys()].sort())
    for (const [name, value] of Object.entries(tokens)) {
      expect(value, name).toMatch(/^((0 \d+px \d+px )?rgba\(\d+, \d+, \d+, [\d.]+\)|#[0-9a-f]{6})$/)
    }
  })

  it("Diamond light's labels on the accent read 4.5:1", () => {
    const t = themeTokens('diamond-light', plain('diamond-light'))
    for (const under of ['--accent-button', '--accent-button-hover'] as const) expect(contrast(t['--accent-contrast'], t[under]), under).toBeGreaterThanOrEqual(4.5)
  })

  it.each(each)("%s: the accent is no status's colour", (_name, id) => {
    const { accent, danger, warning, ok } = themeDef(id).seed
    for (const status of [danger, warning, ok]) expect(apart(accent, status), status).toBeGreaterThanOrEqual(0.08)
  })

  it("Diamond light's status texts read 4.5:1 on every surface", () => {
    const t = themeTokens('diamond-light')
    for (const text of ['--danger-text', '--warning-text', '--ok-text'] as const) {
      for (const bg of ['--bg', '--panel', '--panel-raised'] as const) expect(contrast(t[text], t[bg]), `${text} on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(t['--ok-text'], t['--ok-soft'])).toBeGreaterThanOrEqual(4.5)
  })

  it('works a theme out as the agreed drawing does', () => {
    expect(themeTokens('neon-club', plain('neon-club'))).toMatchObject({
      '--border-strong': '#4a4357',
      '--text-muted': '#958ca3',
      '--badge-fg': '#ff4fb0',
      '--selection': 'rgba(255, 79, 176, 0.26)'
    })
    expect(themeTokens('day-club', plain('day-club'))).toMatchObject({
      '--border-strong': '#cdc6d5',
      '--text-muted': '#665778',
      '--badge-fg': '#c41d8a',
      '--accent-contrast': '#ffffff'
    })
  })

  it('a theme is asked for with its background, its default unless another is given; the same object each time', () => {
    const { gradient, ...rest } = defaultBackground('neon-club')
    expect(themeTokens('neon-club')).toBe(themeTokens('neon-club', { ...rest, gradient }))
    expect(themeTokens('neon-club')['--text-muted']).not.toBe(themeTokens('neon-club', plain('neon-club'))['--text-muted'])
    const themeBackgrounds = { 'neon-club': plain('neon-club') }
    expect(tokensInUse({ theme: 'neon-club', themeBackgrounds })).toBe(themeTokens('neon-club', plain('neon-club')))
    expect(tokensInUse({ theme: 'espresso', themeBackgrounds })).toBe(themeTokens('espresso'))
  })

  it('two settings look the same when the theme in use and its background are the same', () => {
    const paper = { theme: 'paper', themeBackgrounds: {} } as const
    expect(sameTheme(paper, { theme: 'paper', themeBackgrounds: { chalk: plain('chalk'), paper: { ...defaultBackground('paper') } } })).toBe(true)
    expect(sameTheme(paper, { theme: 'paper', themeBackgrounds: { paper: plain('paper') } })).toBe(false)
    expect(sameTheme(paper, { theme: 'chalk', themeBackgrounds: {} })).toBe(false)
  })

  it("only muted and faint text and git's colours change with the background", () => {
    for (const { id } of THEMES) {
      const over = themeTokens(id, { gradient: true, texture: true, seeThrough: true, strength: 'stronger' })
      const flat = themeTokens(id, plain(id))
      const changed = (Object.keys(flat) as ColourToken[]).filter((name) => over[name] !== flat[name])
      expect(changed.filter((name) => !/^--(text-(muted|faint)|git-\w+)$/.test(name)), id).toEqual([])
    }
  })
})

// Diamond light is given, not worked out: its muted text and labels are as they are.
describe.each(each.filter(([, id]) => id !== 'diamond-light'))('%s reads', (_name, id) => {
  const t = themeTokens(id, plain(id))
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
    expect(on('--accent-contrast', '--accent-button', '--accent-button-hover')).toBeGreaterThanOrEqual(4.5)
    expect(on('--badge-fg', '--badge-bg')).toBeGreaterThanOrEqual(4.5)
  })

  it('text on a coloured tab or row, at rest and in front, 4.5:1', () => {
    for (const hue of ['red', 'amber', 'green', 'teal', 'blue', 'purple'] as const) {
      expect(on('--text', `--tab-tint-${hue}`, `--tab-tint-${hue}-active`, `--row-tint-${hue}-medium`), hue).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe.each(each)('%s reads on its side areas', (_name, id) => {
  it.each(['subtle', 'stronger'] as const)('muted text 4.5:1, faint 3:1 over the gradient at its strongest, %s', (strength) => {
    const background: ThemeBackground = { gradient: true, texture: true, seeThrough: false, strength }
    const t = themeTokens(id, background)
    const theme = themeDef(id)
    const { seed } = theme
    const light = mix(seed.accent, seed.bg, strength === 'subtle' ? 0.26 : 0.5)
    // The panel and the side panel, as much of each as backdrop.css leaves over the drawing.
    const panel = strongestUnder(theme, background)
    expect(panel).toBe(mix(seed.panel, light, 0.52))
    for (const under of [panel, mix(seed.bg, light, 0.66), seed.panel, seed.bg, seed.raised]) {
      expect(contrast(t['--text-muted'], under), under).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t['--text'], under), under).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(t['--text-faint'], panel)).toBeGreaterThanOrEqual(3)
    const git = ['--git-modified', '--git-new', '--git-conflict', '--git-deleted', '--git-renamed'] as const
    for (const name of git) expect(contrast(t[name], panel), name).toBeGreaterThanOrEqual(4.5)
  })

  it('small grey text 4.5:1 on a selected row and on the soft fills; 4:1 where the gradient is strongest', () => {
    const background = defaultBackground(id)
    const t = themeTokens(id, background)
    const css = readFileSync(resolve(__dirname, '../renderer/global.css'), 'utf8')
    const share = Number(/--text-on-wash: color-mix\(in srgb, var\(--text\) (\d+)%, var\(--text-muted\)\);/.exec(css)?.[1]) / 100
    const text = mix(t['--text'], t['--text-muted'], share)
    const washed = (wash: ColourToken, under: string): string => {
      const [r, g, b, a] = (/^rgba\((.+)\)$/.exec(t[wash])?.[1].split(',') ?? []).map(Number)
      return a === undefined ? t[wash] : mix(`#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`, under, a)
    }
    for (const under of ['--panel', '--bg', '--panel-raised'] as const) {
      expect(contrast(text, washed('--selection', t[under])), `selection on ${under}`).toBeGreaterThanOrEqual(4.5)
    }
    for (const fill of ['--warning-soft', '--danger-soft'] as const) {
      expect(contrast(text, washed(fill, t['--panel-raised'])), fill).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(text, washed('--selection', strongestUnder(themeDef(id), background)))).toBeGreaterThanOrEqual(4)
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

it('putTheme puts the tokens, the backdrop, the color-scheme, the id and the layers on the root', () => {
  const style: Record<string, string> = {}
  const attributes: Record<string, string> = {}
  putTheme(
    { style: { setProperty: (k, v) => void (style[k] = v) }, setAttribute: (k, v) => void (attributes[k] = v) },
    'espresso',
    defaultBackground('espresso')
  )
  expect(style).toEqual({
    ...themeTokens('espresso'),
    ...backdropVariables(themeDef('espresso'), defaultBackground('espresso')),
    'color-scheme': 'dark'
  })
  expect(attributes).toEqual({ 'data-theme': 'espresso', 'data-background': 'gradient texture' })
})
