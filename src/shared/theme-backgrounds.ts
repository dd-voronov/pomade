// Pomade — what is drawn behind the side areas in each theme (the title bar, the Projects panel, the icon
// strip, the side panel, the tab strip): a gradient, a texture and the Mac's desktop, each on or off, in
// any combination. Every theme has its own, light and dark of a pair too. Pure and shared: the settings
// file, main's window, the page and the settings screen all read a theme's background through here. How
// it is drawn: backdrop.ts.

import type { ThemeId } from './themes'

export type BackgroundStrength = 'subtle' | 'stronger'

export interface ThemeBackground {
  gradient: boolean
  texture: boolean
  /** The desktop shows through the side areas, blurred by macOS. */
  seeThrough: boolean
  /** Of the gradient and the texture; without either it changes nothing (`strengthCounts`). */
  strength: BackgroundStrength
}

export type BackgroundLayer = 'gradient' | 'texture' | 'seeThrough'

/** The backgrounds the user changed, by theme: a theme absent here has its default. */
export type ThemeBackgrounds = Readonly<Partial<Record<ThemeId, ThemeBackground>>>

const layers = (strength: BackgroundStrength, ...on: BackgroundLayer[]): ThemeBackground =>
  Object.freeze({
    gradient: on.includes('gradient'),
    texture: on.includes('texture'),
    seeThrough: on.includes('seeThrough'),
    strength
  })

/** Chosen for variety: someone new to Pomade meets different kinds of looks. */
const DEFAULTS: Readonly<Record<ThemeId, ThemeBackground>> = {
  'diamond-light': layers('subtle'),
  'diamond-dark': layers('subtle', 'gradient', 'texture'),
  'emerald-light': layers('subtle', 'gradient'),
  'emerald-dark': layers('subtle', 'gradient'),
  'day-club': layers('subtle', 'gradient', 'texture'),
  'neon-club': layers('stronger', 'gradient', 'texture'),
  paper: layers('stronger', 'gradient'),
  espresso: layers('subtle', 'gradient', 'texture'),
  'rose-pine-dawn': layers('stronger', 'gradient', 'texture'),
  'rose-pine': layers('subtle', 'gradient', 'texture'),
  'catppuccin-latte': layers('subtle', 'gradient', 'texture'),
  'catppuccin-mocha': layers('subtle', 'gradient'),
  chalk: layers('stronger', 'texture'),
  graphite: layers('stronger', 'gradient', 'texture')
}

export function defaultBackground(id: ThemeId): ThemeBackground {
  return DEFAULTS[id]
}

export function sameBackground(a: ThemeBackground, b: ThemeBackground): boolean {
  return a.gradient === b.gradient && a.texture === b.texture && a.seeThrough === b.seeThrough && a.strength === b.strength
}

/** The background a theme has: the user's, else its default. */
export function backgroundOf(id: ThemeId, changed: ThemeBackgrounds): ThemeBackground {
  return changed[id] ?? DEFAULTS[id]
}

/** `changed` with a theme's background set; one equal to the theme's default is not kept. */
export function withBackground(changed: ThemeBackgrounds, id: ThemeId, background: ThemeBackground): ThemeBackgrounds {
  const { [id]: _replaced, ...rest } = changed
  return sameBackground(background, DEFAULTS[id]) ? rest : { ...rest, [id]: background }
}

/** One layer switched, the others as they are. */
export function withLayer(background: ThemeBackground, layer: BackgroundLayer, on: boolean): ThemeBackground {
  return { ...background, [layer]: on }
}

/** All three layers off: the theme's plain colours. */
export function plainBackground(background: ThemeBackground): ThemeBackground {
  return { ...background, gradient: false, texture: false, seeThrough: false }
}

export function isPlain(background: ThemeBackground): boolean {
  return !background.gradient && !background.texture && !background.seeThrough
}

/** Whether the strength changes anything: only the gradient and the texture have one. */
export function strengthCounts(background: ThemeBackground): boolean {
  return background.gradient || background.texture
}

/** `raw` read from a settings file: the backgrounds of themes there are, a missing or wrong field as the
 *  theme's default has it, and none that is the default. */
export function backgroundsFrom(raw: unknown): ThemeBackgrounds {
  if (typeof raw !== 'object' || raw === null) return {}
  let out: ThemeBackgrounds = {}
  for (const [id, value] of Object.entries(raw)) {
    if (!Object.keys(DEFAULTS).includes(id) || typeof value !== 'object' || value === null) continue
    const theme = id as ThemeId
    const given = value as Partial<Record<keyof ThemeBackground, unknown>>
    const usual = DEFAULTS[theme]
    const flag = (layer: BackgroundLayer): boolean => {
      const on = given[layer]
      return typeof on === 'boolean' ? on : usual[layer]
    }
    out = withBackground(out, theme, {
      gradient: flag('gradient'),
      texture: flag('texture'),
      seeThrough: flag('seeThrough'),
      strength: given.strength === 'subtle' || given.strength === 'stronger' ? given.strength : usual.strength
    })
  }
  return out
}
