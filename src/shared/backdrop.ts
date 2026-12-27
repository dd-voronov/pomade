// Pomade — the drawing behind the side areas, made here in code: each theme's gradient and its texture, as
// values for the CSS variables that `src/renderer/backdrop.css` paints. The window and the small previews
// in Settings paint the same values, so they show the same drawing.
//
// One drawing at every size: 690 px high from the window's bottom left corner, in pixels, never stretched.
// A taller window shows more of what repeats; a lower one cuts the top off.

import { alpha, channels, mix } from './colour'
import type { BackgroundStrength, ThemeBackground } from './theme-backgrounds'
import type { ThemeDef, ThemeId } from './themes'

const HEIGHT = 690

/** How much of the accent and of the second colour the gradient's two lights have at their centres. */
const LIGHTS: Record<BackgroundStrength, readonly [accent: number, accent2: number]> = {
  subtle: [0.26, 0.2],
  stronger: [0.5, 0.4]
}

/** How much of the panel's own colour stands over the drawing (`--panel-veil` in backdrop.css). */
const PANEL_VEIL = 0.52

/** What the side areas are at the gradient's strongest point: the hardest place for faded text. */
export function strongestUnder({ seed }: ThemeDef, background: ThemeBackground): string {
  if (!background.gradient) return seed.panel
  return mix(seed.panel, mix(seed.accent, seed.bg, LIGHTS[background.strength][0]), PANEL_VEIL)
}

// ─── The textures ─────────────────────────────────────────────────────────────

/** One image of a texture: where it stands and how it repeats, as CSS `background` has it. */
const svg = (w: number, h: number, body: string, top = 0): string =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 ${top} ${w} ${h}">${body}</svg>`
  )}")`

/** On the bottom left corner. */
const onFloor = (image: string, repeat = 'no-repeat'): string => `${image} left 0 bottom 0 ${repeat}`

/** A tile of height `h` repeated both ways, the first one in the drawing's top left corner. */
const tiled = (image: string, h: number): string => `${image} left 0 bottom ${HEIGHT - h}px`

/** Numbers from 0 to 1, always the same for one seed: a drawing never changes between two starts. */
function random(seed: number): () => number {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

/** Grain in one colour; `fx` and `fy` stretch it, `a` is its density. */
function noise(colour: string, fx: number, fy: number, a: number): string {
  const [r, g, b] = channels(colour).map((v) => v / 255)
  return tiled(
    svg(
      240,
      240,
      `<filter id="n"><feTurbulence type="fractalNoise" baseFrequency="${fx} ${fy}" numOctaves="2" stitchTiles="stitch"/>` +
        `<feColorMatrix values="0 0 0 0 ${r} 0 0 0 0 ${g} 0 0 0 0 ${b} ${a} 0 0 0 ${-a * 0.42}"/></filter>` +
        `<rect width="240" height="240" filter="url(#n)"/>`
    ),
    240
  )
}

/** A line of pines, 460 px of it, their feet at `y`. */
function ridge(colour: string, opacity: number, y: number, seed: number): string {
  const r = random(seed)
  let path = `M0 260V${y}`
  for (let x = 0; x <= 460; x += 13) {
    const h = 18 + r() * 34
    path += `L${x} ${y + 8}L${x + 6.5} ${y + 8 - h}L${x + 13} ${y + 8}`
  }
  return `<path d="${path}V260Z" fill="${colour}" opacity="${opacity}"/>`
}

type Point = readonly [x: number, y: number]
interface Stone {
  x: number
  /** Its centre above the floor. */
  up: number
  h: number
  tilt: number
}

/** A vein of emeralds that rises from the corner to the right. The first pass fills what a 690 px window
 *  with panels of the usual width shows; the second goes on along the same vein, as densely, for wider
 *  panels and taller windows, so that it ends nowhere in sight. */
function vein(): Stone[] {
  const WIDTH = 424
  const LOW = 760
  const r = random(977)
  const put: Stone[] = []
  const largest = [46, 42, 39, 36, 34, 32, 31, 30, 29, 28, 27, 26]
  const place = (x: number, up: number, fits: (w: number, h: number) => boolean): void => {
    const middle = 0.2 * x + (x * x) / 330 + 46 + 22 * Math.sin(x / 46)
    const off = Math.abs(up - middle) / (1 + x / 300)
    if (r() >= Math.exp((-off * off) / (2 * 39 * 39)) + 0.01) return
    const h = (put.length < largest.length ? largest[put.length] : 11 + r() * r() * 19) * (1 - x / 1300)
    const tilt = r() * 3 - 1.5
    if (!fits(h * 0.72, h)) return
    if (put.some((s) => Math.abs(s.x - x) < (s.h + h) * 0.36 + 3 && Math.abs(s.up - up) < (s.h + h) / 2 + 3)) return
    put.push({ x, up, h, tilt })
  }
  let tries = 0
  for (; tries < 9000 && put.length < 82; tries++) {
    const x = r() * WIDTH
    const up = r() * LOW
    place(x, up, (w, h) => x >= w / 2 + 3 && x <= WIDTH - w / 2 - 3 && up >= h / 2 + 3)
  }
  const [left, right, top] = [300, VEIN_WIDTH, VEIN_HEIGHT]
  const more = (tries * (right - left) * (top - 560)) / (WIDTH * LOW)
  for (let i = 0; i < more; i++) {
    const x = left + r() * (right - left)
    const up = 560 + r() * (top - 560)
    place(x, up, (w, h) => (x - w / 2 >= WIDTH + 8 || up >= LOW) && x <= right - w / 2 - 3 && up <= top - h / 2 - 3)
  }
  return put
}
const VEIN_WIDTH = 640
const VEIN_HEIGHT = 1600

function emeralds({ base, seed }: ThemeDef): string {
  const dark = base === 'dark'
  const light = dark ? '#c9ffe9' : '#ffffff'
  const shade = dark ? '#000000' : '#033f2f'
  const ink = dark ? mix(seed.accent, '#ffffff', 0.72) : '#0a6b50'
  const body = mix(seed.accent, dark ? '#04120c' : '#ffffff', dark ? 0.44 : 0.6)
  const f1 = (n: number): string => n.toFixed(1)
  const path = (points: readonly Point[], by = 0): string =>
    `M${points.map(([x, y]) => `${f1(x + by)} ${f1(y + by)}`).join('L')}Z`

  let out =
    `<defs><linearGradient id="k" x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="${shade}" stop-opacity="${dark ? 1 : 0.3}"/>` +
    `<stop offset="1" stop-color="${shade}" stop-opacity="${dark ? 0.55 : 0.05}"/></linearGradient>` +
    `<linearGradient id="v" x1=".1" y1="0" x2=".45" y2="1"><stop offset="0" stop-color="${shade}" stop-opacity="${dark ? 0.8 : 0.22}"/>` +
    `<stop offset=".46" stop-color="${shade}" stop-opacity="0"/></linearGradient></defs>`

  for (const { x, up, h, tilt } of vein()) {
    const w = h * 0.72
    // The cut's outline, taken in by a share of the height.
    const ring = (inset: number): Point[] => {
      const e = h * inset
      const [a, b, c] = [w / 2 - e, h / 2 - e, h * 0.17 * (1 - inset * 1.5)]
      return [[-a + c, -b], [a - c, -b], [a, -b + c], [a, b - c], [a - c, b], [-a + c, b], [-a, b - c], [-a, -b + c]]
    }
    const rings = h > 17 ? [ring(0), ring(0.1), ring(0.2)] : [ring(0), ring(0.17)]
    const table = rings[rings.length - 1]
    const cuts =
      rings.map((points) => path(points)).join('') +
      rings[0].map((p, j) => `M${f1(p[0])} ${f1(p[1])}L${f1(table[j][0])} ${f1(table[j][1])}`).join('')
    const socket = ring(dark ? -0.075 : -0.04)
    out +=
      `<g transform="translate(${f1(x)} ${f1(1000 - up)}) rotate(${f1(tilt)})">` +
      `<path d="${path(socket, 1.1)}" fill="${light}" opacity="${dark ? 0.3 : 1}"/><path d="${path(socket)}" fill="url(#k)"/>` +
      `<path d="${path(rings[0])}" fill="${body}"/>`
    for (let k = 0; k + 1 < rings.length; k++) {
      for (let j = 0; j < 8; j++) {
        const n = (j + 1) % 8
        const [outer, inner] = [rings[k], rings[k + 1]]
        const lit = -((outer[j][0] + outer[n][0]) / 2 / w + (outer[j][1] + outer[n][1]) / 2 / h)
        const opacity = Math.min(0.6, Math.abs(lit) * (k ? 0.55 : 0.9) + 0.05).toFixed(2)
        out += `<path d="${path([outer[j], outer[n], inner[n], inner[j]])}" fill="${lit > 0 ? light : shade}" opacity="${opacity}"/>`
      }
    }
    out +=
      `<path d="${path(table)}" fill="${seed.accent}" opacity=".55"/>` +
      `<path d="${path([table[7], table[0], table[1], [table[1][0] * 0.1, 0]])}" fill="${light}" opacity=".28"/>` +
      `<path d="${cuts}" fill="none" stroke="${ink}" stroke-width="${h > 17 ? 0.8 : 0.65}" opacity="${dark ? 0.5 : 0.6}"/>` +
      `<path d="${path(rings[0])}" fill="url(#v)"/></g>`
  }
  return onFloor(svg(VEIN_WIDTH, VEIN_HEIGHT, out, 1000 - VEIN_HEIGHT))
}

interface Texture {
  draw: (theme: ThemeDef) => string
  opacity: Record<BackgroundStrength, number>
  /** A CSS mask: where the drawing fades out. */
  mask?: string
}

const strength = (subtle: number, stronger: number): Texture['opacity'] => ({ subtle, stronger })

/** Small square-cut diamonds, like Pomade's icon. */
const facets: Texture = {
  opacity: strength(0.16, 0.32),
  draw: ({ seed }) =>
    tiled(
      svg(
        44,
        44,
        `<g fill="none" stroke="${seed.accent}"><path d="M22 2L42 22L22 42L2 22Z" stroke-width="1.1"/>` +
          `<path d="M22 11L33 22L22 33L11 22ZM22 2V11M42 22H33M22 42V33M2 22H11" stroke-width=".7"/></g>`
      ),
      44
    )
}

const emerald: Texture = {
  opacity: strength(0.56, 0.82),
  draw: emeralds,
  // No stone behind the title bar and the tab strip, faint ones just below.
  mask: 'linear-gradient(transparent 66px, #000 150px)'
}

const waves: Texture = {
  opacity: strength(0.12, 0.24),
  draw: ({ seed }) =>
    tiled(
      svg(
        240,
        60,
        `<g fill="none" stroke-width="2"><path d="M0 15Q30 0 60 15T120 15T180 15T240 15" stroke="${seed.accent}"/>` +
          `<path d="M0 45Q30 30 60 45T120 45T180 45T240 45" stroke="${seed.accent2}"/></g>`
      ),
      60
    )
}

const TEXTURES: Record<ThemeId, Texture> = {
  'diamond-light': facets,
  'diamond-dark': facets,
  'emerald-light': emerald,
  'emerald-dark': emerald,
  // The dots of a printed poster.
  'day-club': {
    opacity: strength(0.13, 0.26),
    draw: ({ seed }) =>
      tiled(
        svg(
          14,
          14,
          `<circle cx="3.5" cy="3.5" r="1.5" fill="${seed.accent}"/><circle cx="10.5" cy="10.5" r="1.5" fill="${seed.accent2}"/>`
        ),
        14
      )
  },
  // A dance floor that runs to the horizon.
  'neon-club': {
    opacity: strength(0.16, 0.34),
    draw: ({ seed }) => {
      let lines = ''
      for (let i = 0; i < 9; i++) lines += `M0 ${110 + i * i * 2.4 + i * 3}H1240`
      for (let i = -16; i <= 29; i++) lines += `M${490 + i * 26} 110L${490 + i * 150} 330`
      return onFloor(svg(1240, 300, `<path d="${lines}" fill="none" stroke="${seed.accent2}" stroke-width="1.2"/>`))
    }
  },
  paper: { opacity: strength(0.2, 0.42), draw: () => noise('#7a5a34', 0.75, 0.75, 1.5) },
  // The rings a coffee cup leaves.
  espresso: {
    opacity: strength(0.16, 0.32),
    draw: ({ seed }) =>
      [
        onFloor(
          svg(
            460,
            460,
            `<g fill="none" stroke="${seed.accent}"><circle cx="70" cy="350" r="86" stroke-width="5" opacity=".75" stroke-dasharray="400 26 90 12"/>` +
              `<circle cx="72" cy="351" r="80" stroke-width="1.4"/>` +
              `<circle cx="330" cy="60" r="66" stroke-width="3.5" opacity=".55" stroke-dasharray="250 50"/></g>`
          )
        ),
        noise(seed.accent, 0.8, 0.8, 0.7)
      ].join(', ')
  },
  // The sun coming up behind the pines.
  'rose-pine-dawn': {
    opacity: strength(0.42, 0.75),
    draw: () =>
      [
        onFloor(svg(460, 260, ridge('#d7a59b', 0.55, 185, 9) + ridge('#56949f', 0.5, 220, 31)), 'repeat-x'),
        onFloor(svg(460, 460, `<circle cx="112" cy="300" r="52" fill="#ea9d34" opacity=".45"/>`))
      ].join(', ')
  },
  // Stars over the same pines.
  'rose-pine': {
    opacity: strength(0.95, 1),
    draw: ({ seed }) => {
      const r = random(77)
      let stars = ''
      for (let i = 0; i < 150; i++) {
        const b = r()
        stars +=
          `<circle cx="${(r() * 980).toFixed(1)}" cy="${(r() * 560).toFixed(1)}" r="${b > 0.93 ? 2 : b > 0.7 ? 1.4 : 0.9}" ` +
          `fill="${b > 0.8 ? seed.warning : '#ffffff'}" opacity="${(0.35 + r() * 0.65).toFixed(2)}"/>`
      }
      return [
        onFloor(svg(460, 260, ridge('#31748f', 0.5, 190, 9) + ridge('#0b0a12', 0.95, 222, 31)), 'repeat-x'),
        tiled(svg(980, HEIGHT, stars), HEIGHT)
      ].join(', ')
    }
  },
  'catppuccin-latte': waves,
  'catppuccin-mocha': waves,
  chalk: { opacity: strength(0.13, 0.26), draw: () => noise('#555555', 0.05, 0.6, 1.2) },
  // Brushed metal.
  graphite: { opacity: strength(0.12, 0.24), draw: () => noise('#ffffff', 0.006, 0.9, 1.3) }
}

const drawn = new Map<ThemeId, string>()

/** A theme's texture, made the first time it is asked for. */
function textureOf(theme: ThemeDef): string {
  let texture = drawn.get(theme.id)
  if (texture === undefined) {
    texture = TEXTURES[theme.id].draw(theme)
    drawn.set(theme.id, texture)
  }
  return texture
}

// ─── What the page is given ───────────────────────────────────────────────────

export type BackdropVariable =
  | '--backdrop-gradient'
  | '--backdrop-texture'
  | '--backdrop-texture-opacity'
  | '--backdrop-texture-mask'

/** The CSS variables backdrop.css draws a theme's background with. A layer that is off is `none`. */
export function backdropVariables(theme: ThemeDef, background: ThemeBackground): Record<BackdropVariable, string> {
  const { accent, accent2 } = theme.seed
  const [first, second] = LIGHTS[background.strength]
  const { opacity, mask } = TEXTURES[theme.id]
  return {
    '--backdrop-gradient': background.gradient
      ? `radial-gradient(620px 517.5px at 39px 100%, ${alpha(accent, first)}, transparent 72%), ` +
        `radial-gradient(680px 420.9px at 333px calc(100% - ${HEIGHT}px), ${alpha(accent2, second)}, transparent 74%)`
      : 'none',
    '--backdrop-texture': background.texture ? textureOf(theme) : 'none',
    '--backdrop-texture-opacity': String(opacity[background.strength]),
    '--backdrop-texture-mask': (background.texture && mask) || 'none'
  }
}

/** The layers that are on, as `data-background` names them: `gradient texture see-through`; none is `''`. */
export function backgroundAttribute(background: ThemeBackground): string {
  return [background.gradient && 'gradient', background.texture && 'texture', background.seeThrough && 'see-through']
    .filter(Boolean)
    .join(' ')
}
