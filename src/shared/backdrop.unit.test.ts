import { describe, expect, it } from 'vitest'

import { backdropVariables, backgroundAttribute } from './backdrop'
import type { ThemeBackground } from './theme-backgrounds'
import { themeDef, THEMES } from './themes'

const on = (more: Partial<ThemeBackground> = {}): ThemeBackground => ({
  gradient: true,
  texture: true,
  seeThrough: false,
  strength: 'subtle',
  ...more
})
const texture = (id: (typeof THEMES)[number]['id']): string => backdropVariables(themeDef(id), on())['--backdrop-texture']
/** The images of a texture, as the SVG they are. */
const drawings = (css: string): string[] =>
  [...css.matchAll(/url\("data:image\/svg\+xml,([^"]+)"\)/g)].map((m) => decodeURIComponent(m[1]))

describe('the backdrop', () => {
  it('a layer that is off draws nothing; the other stays as it is', () => {
    const both = backdropVariables(themeDef('paper'), on())
    const gradient = backdropVariables(themeDef('paper'), on({ texture: false }))
    const grain = backdropVariables(themeDef('paper'), on({ gradient: false }))
    expect(gradient).toMatchObject({ '--backdrop-gradient': both['--backdrop-gradient'], '--backdrop-texture': 'none' })
    expect(grain).toMatchObject({ '--backdrop-gradient': 'none', '--backdrop-texture': both['--backdrop-texture'] })
  })

  it('stronger changes how much shows, not what is drawn', () => {
    const [subtle, stronger] = (['subtle', 'stronger'] as const).map((strength) => backdropVariables(themeDef('graphite'), on({ strength })))
    expect(stronger['--backdrop-texture']).toBe(subtle['--backdrop-texture'])
    expect(Number(stronger['--backdrop-texture-opacity'])).toBeGreaterThan(Number(subtle['--backdrop-texture-opacity']))
    expect(stronger['--backdrop-gradient']).not.toBe(subtle['--backdrop-gradient'])
  })

  it('every texture stands on the bottom left corner, in pixels: nothing grows with the window', () => {
    for (const { id } of THEMES) {
      const images = texture(id).split(/, (?=url)/)
      expect(images.length, id).toBe(drawings(texture(id)).length)
      for (const image of images) expect(image.replace(/^url\("[^"]*"\)/, ''), id).toMatch(/^ left 0 bottom \d+(px)?( no-repeat| repeat-x)?$/)
    }
    const gradient = backdropVariables(themeDef('paper'), on())['--backdrop-gradient']
    expect(gradient).toContain('620px 517.5px at 39px 100%')
    expect(gradient).toContain('680px 420.9px at 333px calc(100% - 690px)')
  })
})

describe('the vein of emeralds', () => {
  const [picture] = drawings(texture('emerald-dark'))
  const stones = [...picture.matchAll(/translate\((\S+) (\S+)\) rotate\((\S+)\)/g)].map((m) => ({
    x: Number(m[1]),
    up: 1000 - Number(m[2]),
    tilt: Number(m[3])
  }))

  it('is the same in light and dark, lit in its own way', () => {
    const light = drawings(texture('emerald-light'))[0]
    const places = (svg: string): string[] => [...svg.matchAll(/<g transform="[^"]+">/g)].map(([g]) => g)
    expect(places(light)).toEqual(places(picture))
    expect(light).not.toBe(picture)
  })

  it('stands upright, at most 1.5 degrees off', () => {
    expect(stones.length).toBeGreaterThan(82)
    for (const { tilt } of stones) expect(Math.abs(tilt)).toBeLessThanOrEqual(1.5)
  })

  it('goes on past the panels of the usual width, with no gap where the first part ends', () => {
    for (let x = 0; x < 600; x += 40) {
      expect(stones.filter((s) => s.x >= x && s.x < x + 40).length, `from ${x}`).toBeGreaterThan(1)
    }
    expect(Math.max(...stones.map((s) => s.up))).toBeGreaterThan(1300)
  })
})

it('data-background names the layers that are on', () => {
  expect(backgroundAttribute(on({ seeThrough: true }))).toBe('gradient texture see-through')
  expect(backgroundAttribute(on({ gradient: false }))).toBe('texture')
  expect(backgroundAttribute(on({ gradient: false, texture: false }))).toBe('')
})
