// Pomade — the themes: their seed colours and the arithmetic that works every colour token of
// `src/renderer/tokens.css` out of them. Pure and shared: main takes the window's own colour and the
// base it tells apps, the preload paints the first frame, the renderer everything after.
//
// `tokens.css` holds the values of the default theme, Diamond light, and stays the source of all that is
// not a colour (type, spacing, sizes, stacking, motion). Its colours are here once more, value for value
// (`themes.unit.test.ts` compares the two): the other themes are worked out, that one is given.
//
// What is drawn behind the side areas (theme-backgrounds.ts, backdrop.ts) counts too: faded text corrects
// itself to it, so a theme's tokens are asked for with its background.

import { backdropVariables, backgroundAttribute, strongestUnder } from './backdrop'
import { alpha, contrast, mix } from './colour'
import { backgroundOf, defaultBackground, isPlain, sameBackground, type ThemeBackground, type ThemeBackgrounds } from './theme-backgrounds'

/** Whether a theme is light or dark: native controls, and apps that know no more than this, follow it. */
export type ThemeBase = 'light' | 'dark'

const HUES = {
  red: '#e0526b',
  amber: '#e09a26',
  green: '#35a869',
  teal: '#22a3aa',
  blue: '#4a82e0',
  purple: '#8f62d0'
} as const
type Hue = keyof typeof HUES

type PlainToken =
  | '--accent'
  | '--accent-hover'
  | '--accent-active'
  | '--accent-soft'
  | '--accent-contrast'
  | '--accent-button'
  | '--accent-button-hover'
  | '--accent-tint-strong'
  | '--selection'
  | '--badge-bg'
  | '--badge-fg'
  | '--focus-ring'
  | '--bg'
  | '--panel'
  | '--panel-raised'
  | '--border'
  | '--border-strong'
  | '--text'
  | '--text-muted'
  | '--text-faint'
  | '--hover-bg'
  | '--active-bg'
  | '--overlay'
  | '--danger'
  | '--danger-soft'
  | '--warning'
  | '--warning-soft'
  | '--warning-tint-strong'
  | '--ok'
  | '--ok-soft'
  | '--danger-text'
  | '--warning-text'
  | '--ok-text'
  | '--git-modified'
  | '--git-new'
  | '--git-conflict'
  | '--git-deleted'
  | '--git-renamed'
  | '--syntax-property'
  | '--syntax-type'
  | '--syntax-function'
  | '--shadow-1'
  | '--shadow-2'
  | '--row-active-bg'
  | '--row-active-border'

type HueToken =
  | `--tab-tint-${Hue}`
  | `--tab-tint-${Hue}-active`
  | `--row-tint-${Hue}-${'soft' | 'medium' | 'strong'}`

/** A token of `tokens.css` that a theme sets. */
export type ColourToken = PlainToken | HueToken

/** A theme's tokens by CSS variable name, each a plain CSS value: no `var()`, nothing to look up. */
export type ThemeTokens = Readonly<Record<ColourToken, string>>

/** What a theme is made from; each value is `#rrggbb`. */
export interface ThemeSeed {
  /** The side panel. */
  bg: string
  /** The Projects panel, the title bar and the tab strip. */
  panel: string
  /** The main surface: editors, terminals, dialogs. */
  raised: string
  text: string
  accent: string
  /** The second colour, for what is drawn behind the side areas. */
  accent2: string
  danger: string
  warning: string
  ok: string
}

interface ThemeShape {
  id: string
  name: string
  base: ThemeBase
  seed: ThemeSeed
}

/** In the order Settings lists them: seven pairs, light then dark. */
export const THEMES = [
  {
    id: 'diamond-light',
    name: 'Diamond light',
    base: 'light',
    seed: {
      bg: '#fafbfc', panel: '#f1f4f6', raised: '#ffffff', text: '#1f2933', accent: '#4fb8d8', accent2: '#8db8f0',
      danger: '#d1495b', warning: '#d98a1f', ok: '#2f9e6f'
    }
  },
  {
    id: 'diamond-dark',
    name: 'Diamond dark',
    base: 'dark',
    seed: {
      bg: '#171b1f', panel: '#111417', raised: '#1e2328', text: '#e4e9ed', accent: '#4fb8d8', accent2: '#5f7fe0',
      danger: '#ec6a7c', warning: '#e5a445', ok: '#4fc08d'
    }
  },
  {
    id: 'emerald-light',
    name: 'Emerald light',
    base: 'light',
    seed: {
      bg: '#f7fbf9', panel: '#ebf4ef', raised: '#ffffff', text: '#1b2b25', accent: '#0f9f78', accent2: '#7fcf9a',
      danger: '#cc4256', warning: '#c98212', ok: '#6a9612'
    }
  },
  {
    id: 'emerald-dark',
    name: 'Emerald dark',
    base: 'dark',
    seed: {
      bg: '#111a16', panel: '#0c1310', raised: '#17221d', text: '#e0ece6', accent: '#2fce97', accent2: '#1f8f86',
      danger: '#f0707f', warning: '#e8ad4a', ok: '#b0d14e'
    }
  },
  {
    id: 'day-club',
    name: 'Day club',
    base: 'light',
    seed: {
      bg: '#fbf7ff', panel: '#f3ebfc', raised: '#ffffff', text: '#2a1840', accent: '#d11f93', accent2: '#19b5c9',
      danger: '#cf3a12', warning: '#b87a00', ok: '#1c8f5f'
    }
  },
  {
    id: 'neon-club',
    name: 'Neon club',
    base: 'dark',
    seed: {
      bg: '#120b1f', panel: '#0c0717', raised: '#1a1029', text: '#f1e9ff', accent: '#ff4fb0', accent2: '#2de2e6',
      danger: '#ff6a3d', warning: '#ffd145', ok: '#3ddc97'
    }
  },
  {
    id: 'paper',
    name: 'Paper',
    base: 'light',
    seed: {
      bg: '#f8f2e7', panel: '#efe6d6', raised: '#fdf9f1', text: '#3a2c20', accent: '#a9552a', accent2: '#d9ae62',
      danger: '#c01f4a', warning: '#b88a00', ok: '#4f8a3c'
    }
  },
  {
    id: 'espresso',
    name: 'Espresso',
    base: 'dark',
    seed: {
      bg: '#1f1814', panel: '#17110e', raised: '#271f1a', text: '#efe4d6', accent: '#dd8a5c', accent2: '#a5764a',
      danger: '#f2607c', warning: '#ecca4c', ok: '#92c46c'
    }
  },
  {
    id: 'rose-pine-dawn',
    name: 'Rosé Pine Dawn',
    base: 'light',
    seed: {
      bg: '#faf4ed', panel: '#f2e9e1', raised: '#fffaf3', text: '#575279', accent: '#56949f', accent2: '#e0a39c',
      danger: '#b4637a', warning: '#ea9d34', ok: '#4f8f5a'
    }
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    base: 'dark',
    seed: {
      bg: '#191724', panel: '#14121e', raised: '#1f1d2e', text: '#e0def4', accent: '#9ccfd8', accent2: '#c08a9c',
      danger: '#eb6f92', warning: '#f6c177', ok: '#86c98f'
    }
  },
  {
    id: 'catppuccin-latte',
    name: 'Catppuccin Latte',
    base: 'light',
    seed: {
      bg: '#eff1f5', panel: '#e6e9ef', raised: '#f9fafc', text: '#4c4f69', accent: '#8839ef', accent2: '#7aa5f5',
      danger: '#d20f39', warning: '#df8e1d', ok: '#40a02b'
    }
  },
  {
    id: 'catppuccin-mocha',
    name: 'Catppuccin Mocha',
    base: 'dark',
    seed: {
      bg: '#1e1e2e', panel: '#181825', raised: '#242438', text: '#cdd6f4', accent: '#cba6f7', accent2: '#89b4fa',
      danger: '#f38ba8', warning: '#fab387', ok: '#a6e3a1'
    }
  },
  {
    id: 'chalk',
    name: 'Chalk',
    base: 'light',
    seed: {
      bg: '#fafafa', panel: '#f0f0f0', raised: '#ffffff', text: '#1f1f1f', accent: '#2b2b2b', accent2: '#b5b5b5',
      danger: '#c93a3a', warning: '#c08012', ok: '#2f8f5b'
    }
  },
  {
    id: 'graphite',
    name: 'Graphite',
    base: 'dark',
    seed: {
      bg: '#161616', panel: '#101010', raised: '#1d1d1d', text: '#e8e8e8', accent: '#d6d6d6', accent2: '#6f6f6f',
      danger: '#ef6a6a', warning: '#e0a64a', ok: '#5fbf87'
    }
  }
] as const satisfies readonly ThemeShape[]

export type ThemeId = (typeof THEMES)[number]['id']

export interface ThemeDef extends ThemeShape {
  id: ThemeId
}

export const DEFAULT_THEME_ID: ThemeId = 'diamond-light'

const BY_ID = new Map<string, ThemeDef>(THEMES.map((t) => [t.id, t]))

export function themeDef(id: ThemeId): ThemeDef {
  return BY_ID.get(id)!
}

/** `raw` read from a settings file: a theme's id, else the default's. */
export function themeIdFrom(raw: unknown): ThemeId {
  return (typeof raw === 'string' && BY_ID.get(raw)?.id) || DEFAULT_THEME_ID
}

// ─── Colour arithmetic ────────────────────────────────────────────────────────

/** The weakest `text` that still reads on `bg` with a contrast of `want`. */
function fade(text: string, bg: string, want: number): string {
  let share = 0.3
  while (share < 1 && contrast(mix(text, bg, share), bg) < want) share += 0.01
  return mix(text, bg, Math.min(1, share))
}

/** `colour` taken towards white (dark base) or black until it reads with `want` on every one of `bgs`. */
function lift(colour: string, bgs: readonly string[], base: ThemeBase, want: number): string {
  const to = base === 'dark' ? '#ffffff' : '#000000'
  let share = 1
  while (share > 0 && bgs.some((bg) => contrast(mix(colour, to, share), bg) < want)) share -= 0.01
  return mix(colour, to, Math.max(0, share))
}

/** Text on what it stands on: WCAG AA. */
const READABLE = 4.5

/** `faded` taken towards the full text colour until it reads with `want` on `under`. */
function correct(faded: string, text: string, under: string, want: number): string {
  let colour = faded
  for (let step = 0; step < 20 && contrast(colour, under) < want; step++) colour = mix(colour, text, 0.8)
  return colour
}

function plainTokens({ base, seed }: ThemeDef): Record<PlainToken, string> {
  const dark = base === 'dark'
  const { bg, panel, raised, text, accent, danger, warning, ok } = seed
  const surfaces = [raised, panel, bg]
  // The surface where faded text has the least contrast.
  const hardest = dark ? raised : panel
  const accentSoft = mix(accent, raised, dark ? 0.17 : 0.11)
  // Links, badge labels and pressed controls: the accent as text, also on a selected row.
  const accentText = lift(accent, [...surfaces, accentSoft], base, READABLE)
  const whiteLabel = contrast('#ffffff', accent) >= READABLE
  const property = lift(mix('#4a86dc', accent, 0.8), surfaces, base, READABLE)
  const asText = (status: string): string => lift(status, surfaces, base, READABLE)
  const dangerSoft = mix(danger, raised, dark ? 0.18 : 0.12)
  const warningSoft = mix(warning, raised, dark ? 0.18 : 0.14)
  const okSoft = mix(ok, raised, dark ? 0.18 : 0.13)
  // Also on its own soft fill: a badge, a banner.
  const statusText = (status: string, soft: string): string => lift(status, [...surfaces, soft], base, READABLE)
  // Away from its label, so the label reads better, never worse.
  const accentHover = whiteLabel ? mix(accent, '#000000', 0.88) : mix(accent, '#ffffff', 0.86)
  return {
    '--accent': accent,
    '--accent-hover': accentHover,
    '--accent-button': accent,
    '--accent-button-hover': accentHover,
    '--accent-active': accentText,
    '--accent-soft': accentSoft,
    '--accent-contrast': whiteLabel ? '#ffffff' : mix(accent, '#000000', 0.14),
    '--accent-tint-strong': alpha(accent, 0.45),
    '--selection': alpha(accent, dark ? 0.26 : 0.18),
    '--badge-bg': accentSoft,
    '--badge-fg': accentText,
    '--focus-ring': alpha(accent, 0.55),
    '--bg': bg,
    '--panel': panel,
    '--panel-raised': raised,
    '--border': mix(text, bg, dark ? 0.13 : 0.11),
    '--border-strong': mix(text, bg, dark ? 0.25 : 0.22),
    '--text': text,
    '--text-muted': fade(text, hardest, 5.6),
    '--text-faint': fade(text, hardest, 3.3),
    '--hover-bg': alpha(text, dark ? 0.06 : 0.04),
    '--active-bg': alpha(text, dark ? 0.11 : 0.07),
    '--overlay': dark ? 'rgba(0, 0, 0, 0.5)' : alpha(text, 0.28),
    '--danger': danger,
    '--danger-soft': dangerSoft,
    '--danger-text': statusText(danger, dangerSoft),
    '--warning': warning,
    '--warning-soft': warningSoft,
    '--warning-text': statusText(warning, warningSoft),
    '--warning-tint-strong': alpha(warning, dark ? 0.36 : 0.28),
    '--ok': ok,
    '--ok-soft': okSoft,
    '--ok-text': statusText(ok, okSoft),
    '--git-modified': asText(warning),
    '--git-new': asText(ok),
    '--git-conflict': asText(danger),
    '--git-deleted': asText(danger),
    '--git-renamed': property,
    '--syntax-property': property,
    '--syntax-type': lift('#9a68e6', surfaces, base, READABLE),
    '--syntax-function': lift(mix(seed.accent2, '#6a55d8', 0.45), surfaces, base, READABLE),
    '--shadow-1': dark ? '0 1px 2px rgba(0, 0, 0, 0.4)' : `0 1px 2px ${alpha(text, 0.06)}`,
    '--shadow-2': dark ? '0 6px 22px rgba(0, 0, 0, 0.5)' : `0 4px 16px ${alpha(text, 0.14)}`,
    '--row-active-bg': dark ? mix(text, panel, 0.09) : mix('#ffffff', panel, 0.8),
    '--row-active-border': mix(text, bg, dark ? 0.3 : 0.22)
  }
}

/** The six colours a user gives tabs, projects and groups: over the panel in the dark, over white in the
 *  light, so the row's own text stays readable on each step. */
function hueTokens({ base, seed }: ThemeDef): Record<HueToken, string> {
  const [under, soft, active, medium, strong] =
    base === 'dark' ? ([seed.panel, 0.2, 0.28, 0.36, 0.6] as const) : (['#ffffff', 0.13, 0.225, 0.34, 0.55] as const)
  const out: Partial<Record<HueToken, string>> = {}
  for (const hue of Object.keys(HUES) as Hue[]) {
    const step = (share: number): string => mix(HUES[hue], under, share)
    out[`--tab-tint-${hue}`] = step(soft)
    out[`--tab-tint-${hue}-active`] = step(active)
    out[`--row-tint-${hue}-soft`] = step(soft)
    out[`--row-tint-${hue}-medium`] = step(medium)
    out[`--row-tint-${hue}-strong`] = step(strong)
  }
  return out as Record<HueToken, string>
}

/** The colours of `tokens.css`, `var()` references resolved. */
const DIAMOND_LIGHT: ThemeTokens = {
  '--accent': '#4fb8d8',
  '--accent-hover': '#3aa6c8',
  '--accent-active': '#2f92b2',
  '--accent-soft': '#eaf6fa',
  '--accent-contrast': '#ffffff',
  '--accent-button': '#297e9a',
  '--accent-button-hover': '#25728b',
  '--selection': 'rgba(79, 184, 216, 0.18)',
  '--badge-bg': '#eaf6fa',
  '--badge-fg': '#256d84',
  '--focus-ring': 'rgba(79, 184, 216, 0.55)',
  '--bg': '#fafbfc',
  '--panel': '#f1f4f6',
  '--panel-raised': '#ffffff',
  '--border': '#e2e8ec',
  '--border-strong': '#cdd6dc',
  '--text': '#1f2933',
  '--text-muted': '#5a6b7a',
  '--text-faint': '#8a99a6',
  '--hover-bg': 'rgba(31, 41, 51, 0.04)',
  '--active-bg': 'rgba(31, 41, 51, 0.07)',
  '--overlay': 'rgba(31, 41, 51, 0.28)',
  '--danger': '#d1495b',
  '--danger-soft': 'rgba(209, 73, 91, 0.12)',
  '--warning': '#d98a1f',
  '--warning-soft': 'rgba(217, 138, 31, 0.14)',
  '--warning-tint-strong': 'rgba(217, 138, 31, 0.28)',
  '--ok': '#2f9e6f',
  '--ok-soft': '#e4f2ec',
  '--danger-text': '#ba4151',
  '--warning-text': '#986116',
  '--ok-text': '#247a55',
  '--git-modified': '#a5660f',
  '--git-new': '#23845a',
  '--git-conflict': '#c0374b',
  '--git-deleted': '#c0374b',
  '--git-renamed': '#2b6cb0',
  '--accent-tint-strong': 'rgba(79, 184, 216, 0.45)',
  '--syntax-property': '#2b6cb0',
  '--syntax-type': '#8250df',
  '--syntax-function': '#5a3ec8',
  '--shadow-1': '0 1px 2px rgba(31, 41, 51, 0.06)',
  '--shadow-2': '0 4px 16px rgba(31, 41, 51, 0.12)',
  '--tab-tint-red': '#fbe9ec',
  '--tab-tint-red-active': '#f7d7dd',
  '--tab-tint-amber': '#fbf0dc',
  '--tab-tint-amber-active': '#f6e4c2',
  '--tab-tint-green': '#e4f4ea',
  '--tab-tint-green-active': '#d2ecdc',
  '--tab-tint-teal': '#e0f2f3',
  '--tab-tint-teal-active': '#cbe9ea',
  '--tab-tint-blue': '#e7eefb',
  '--tab-tint-blue-active': '#d6e2f7',
  '--tab-tint-purple': '#efe9f8',
  '--tab-tint-purple-active': '#e3d8f2',
  '--row-tint-red-soft': '#fbe9ec',
  '--row-tint-red-medium': '#f2bfc9',
  '--row-tint-red-strong': '#ea9fae',
  '--row-tint-amber-soft': '#fbf0dc',
  '--row-tint-amber-medium': '#f0d5a0',
  '--row-tint-amber-strong': '#e7c179',
  '--row-tint-green-soft': '#e4f4ea',
  '--row-tint-green-medium': '#b9e2c9',
  '--row-tint-green-strong': '#97d3ae',
  '--row-tint-teal-soft': '#e0f2f3',
  '--row-tint-teal-medium': '#aedde0',
  '--row-tint-teal-strong': '#8bcdd2',
  '--row-tint-blue-soft': '#e7eefb',
  '--row-tint-blue-medium': '#bcd2f2',
  '--row-tint-blue-strong': '#9cbcec',
  '--row-tint-purple-soft': '#efe9f8',
  '--row-tint-purple-medium': '#d3c0ea',
  '--row-tint-purple-strong': '#bda4de',
  '--row-active-bg': '#fbfcfd',
  '--row-active-border': '#cdd6dc'
}

const worked = new Map<ThemeId, ThemeTokens>([['diamond-light', DIAMOND_LIGHT]])
const corrected = new Map<string, ThemeTokens>()

/** The colours of git names and counts, which stand on the side areas themselves. */
const GIT_TEXT = ['--git-modified', '--git-new', '--git-conflict', '--git-deleted', '--git-renamed'] as const

/** Every colour token of a theme over a background, the theme's default unless another is given: muted and
 *  faint text and git's colours read at the background's strongest point. The same object each time. */
export function themeTokens(id: ThemeId, background: ThemeBackground = defaultBackground(id)): ThemeTokens {
  const theme = themeDef(id)
  let plain = worked.get(id)
  if (!plain) {
    plain = { ...plainTokens(theme), ...hueTokens(theme) }
    worked.set(id, plain)
  }
  if (isPlain(background)) return plain
  const under = strongestUnder(theme, background)
  const key = `${id} ${under}`
  let tokens = corrected.get(key)
  if (!tokens) {
    const git = Object.fromEntries(GIT_TEXT.map((name) => [name, lift(plain[name], [under], theme.base, READABLE)]))
    tokens = {
      ...plain,
      ...git,
      '--text-muted': correct(plain['--text-muted'], theme.seed.text, under, 4.6),
      '--text-faint': correct(plain['--text-faint'], theme.seed.text, under, 3)
    }
    corrected.set(key, tokens)
  }
  return tokens
}

/** The two app settings that decide what Pomade looks like. */
export interface ThemeSettings {
  theme: ThemeId
  themeBackgrounds: ThemeBackgrounds
}

/** The background of the theme in use. */
export function backgroundInUse({ theme, themeBackgrounds }: ThemeSettings): ThemeBackground {
  return backgroundOf(theme, themeBackgrounds)
}

/** Whether both look the same: the same theme in use over the same background. */
export function sameTheme(a: ThemeSettings, b: ThemeSettings): boolean {
  return a.theme === b.theme && sameBackground(backgroundInUse(a), backgroundInUse(b))
}

/** The colour tokens in use. */
export function tokensInUse(settings: ThemeSettings): ThemeTokens {
  return themeTokens(settings.theme, backgroundInUse(settings))
}

/** All a theme sets on the element it is put on, a page's root or a preview: its tokens and the drawing
 *  behind the side areas as CSS variables, and `data-background`, the layers that are on. */
export function themeVariables(id: ThemeId, background: ThemeBackground): Record<string, string> {
  return { ...themeTokens(id, background), ...backdropVariables(themeDef(id), background) }
}

/** The part of an `HTMLElement` a theme is put on (the preload is compiled without the DOM's types). */
export interface ThemeRoot {
  style: { setProperty(name: string, value: string): void }
  setAttribute(name: string, value: string): void
}

/** Put a theme on a page's root element: its tokens and its backdrop, `color-scheme` for native controls,
 *  its id as `data-theme` and the background's layers as `data-background`. */
export function putTheme(root: ThemeRoot, id: ThemeId, background: ThemeBackground): void {
  for (const [name, value] of Object.entries(themeVariables(id, background))) root.style.setProperty(name, value)
  root.style.setProperty('color-scheme', themeDef(id).base)
  root.setAttribute('data-theme', id)
  root.setAttribute('data-background', backgroundAttribute(background))
}
