// The sixteen colours a terminal program names by number, worked out from a theme: each reads as text on
// the terminal's background. Black is the ground's own shade in a dark theme, as programs expect of it
// (they put it on a coloured fill); in a light theme both whites are greys, for the ground is white.

import { contrast, mix } from './colour'
import { themeDef, themeTokens, type ThemeId } from './themes'

const NAMES = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'] as const
type Hue = (typeof NAMES)[number]
type Bright<T extends string> = `bright${Capitalize<T>}`
export type AnsiName = Hue | Bright<Hue> | 'black' | 'white' | 'brightBlack' | 'brightWhite'

const READABLE = 4.5

export function ansiColours(id: ThemeId): Record<AnsiName, string> {
  const { base, seed } = themeDef(id)
  const tokens = themeTokens(id)
  const dark = base === 'dark'
  const ground = seed.raised
  const away = dark ? '#ffffff' : '#000000'
  const readable = (colour: string): string => {
    let share = 1
    while (share > 0 && contrast(mix(colour, away, share), ground) < READABLE) share -= 0.01
    return mix(colour, away, Math.max(0, share))
  }
  const hues: Record<Hue, string> = {
    red: seed.danger,
    green: seed.ok,
    yellow: seed.warning,
    blue: tokens['--syntax-property'],
    magenta: '#b05cc4',
    cyan: '#22a3aa'
  }
  const out: Partial<Record<AnsiName, string>> = {
    black: dark ? mix(seed.text, ground, 0.16) : seed.text,
    brightBlack: readable(mix(seed.text, ground, 0.5)),
    white: dark ? mix(seed.text, ground, 0.86) : readable(mix(seed.text, ground, 0.68)),
    brightWhite: dark ? seed.text : readable(mix(seed.text, ground, 0.8))
  }
  for (const name of NAMES) {
    const colour = readable(hues[name])
    out[name] = colour
    out[`bright${name[0].toUpperCase()}${name.slice(1)}` as Bright<Hue>] = mix(colour, away, 0.8)
  }
  return out as Record<AnsiName, string>
}
