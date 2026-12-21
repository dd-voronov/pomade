import { describe, expect, it } from 'vitest'

import {
  fitScale,
  isPicturePath,
  isSvgPath,
  parsePictureUrl,
  pictureAt,
  pictureUrl,
  pictureVersionUrl,
  pinchScale,
  zoomLabel,
  zoomLevel
} from './pictures'

describe('which files are pictures', () => {
  it.each(['a.png', 'x/b.JPG', 'c.jpeg', 'd.gif', 'e.webp', 'f.svg', 'g.avif', 'h.bmp', 'i.ico', '/abs/j.v2.png'])(
    '%s is',
    (p) => expect(isPicturePath(p)).toBe(true)
  )
  it.each(['a.heic', 'b.tiff', 'c.png.md', '.png', 'x/.svg', 'png', '', 'a.pdf'])('%s is not', (p) =>
    expect(isPicturePath(p)).toBe(false)
  )
  it('only an svg is text too', () => {
    expect(isSvgPath('a/Logo.SVG')).toBe(true)
    expect(isSvgPath('a.png')).toBe(false)
  })
})

describe('picture addresses', () => {
  it.each(['/Users/me/shots/a b.png', '/Users/me/50% #1?.png', '/Users/me/снимок.png'])('%s survives the round trip', (path) => {
    expect(parsePictureUrl(pictureUrl('k1', path, '12.5-3'))).toEqual({ key: 'k1', path })
  })
  it('knows no other address', () => {
    expect(parsePictureUrl('https://example.com/a.png')).toBeNull()
    expect(parsePictureUrl('nonsense')).toBeNull()
    expect(parsePictureUrl('pomade-picture://k/%E0%A4%A')).toBeNull()
    expect(parsePictureUrl('pomade-picture://k/a.png?version=nonsense')).toBeNull()
  })
})

describe('addresses of versions', () => {
  it.each(['a/b.png', 'a/50% #1?&v=2.png', 'a/снимок.png'])('%s survives the round trip', (path) => {
    const ref = { kind: 'rev' as const, repo: 'a', rev: 'abc1234', path }
    expect(parsePictureUrl(pictureVersionUrl('k1', ref, 's1'))).toEqual({ key: 'k1', version: { ref, state: 's1' } })
  })
  it('never reads as a file', () => {
    const ref = { kind: 'conflict' as const, repo: '', path: 'b.png', side: 'yours' as const }
    expect(parsePictureUrl(pictureVersionUrl('k1', ref, 's1'))).not.toHaveProperty('path')
  })
})

describe('pictureAt', () => {
  const names = ['a.png', 'c.png', 'e.svg']
  it('steps, and goes round both ends', () => {
    expect(pictureAt(names, 'a.png', 1)).toBe('c.png')
    expect(pictureAt(names, 'a.png', -1)).toBe('e.svg')
    expect(pictureAt(names, 'e.svg', 1)).toBe('a.png')
  })
  it('steps from the place of a picture that is gone', () => {
    expect(pictureAt(names, 'b.png', 1)).toBe('c.png')
    expect(pictureAt(names, 'b.png', -1)).toBe('a.png')
    expect(pictureAt(names, 'z.png', 1)).toBe('a.png')
    expect(pictureAt(names, 'z.png', -1)).toBe('e.svg')
    expect(pictureAt(names, '0.png', -1)).toBe('e.svg')
  })
  it('has nowhere to go from the only picture', () => {
    expect(pictureAt(['a.png'], 'a.png', 1)).toBeNull()
    expect(pictureAt([], 'a.png', 1)).toBeNull()
  })
})

describe('zoom', () => {
  it('fits a large picture and never enlarges a small one', () => {
    expect(fitScale({ width: 1600, height: 900 }, { width: 800, height: 800 })).toBe(0.5)
    expect(fitScale({ width: 100, height: 1000 }, { width: 800, height: 500 })).toBe(0.5)
    expect(fitScale({ width: 32, height: 32 }, { width: 800, height: 800 })).toBe(1)
    expect(fitScale({ width: 0, height: 0 }, { width: 800, height: 800 })).toBe(1)
  })
  it('steps to the next level from a scale between two', () => {
    expect(zoomLevel(0.54, 1, 0.54)).toBe(0.67)
    expect(zoomLevel(0.54, -1, 0.54)).toBe(0.5)
    expect(zoomLevel(1, 1, 1)).toBe(1.25)
    expect(zoomLevel(16, 1, 1)).toBe(16)
  })
  it('zooms out no further than the first level, or the fit of a huge picture', () => {
    expect(zoomLevel(0.05, -1, 0.5)).toBe(0.05)
    expect(zoomLevel(0.05, -1, 0.02)).toBe(0.02)
    expect(pinchScale(0.1, 0.01, 0.5)).toBe(0.05)
    expect(pinchScale(10, 10, 0.5)).toBe(16)
    expect(pinchScale(1, 1.5, 0.5)).toBe(1.5)
  })
  it('labels', () => {
    expect([zoomLabel('fit'), zoomLabel(1), zoomLabel(0.333), zoomLabel(0.024)]).toEqual(['Fit', '100%', '33%', '2.4%'])
  })
})
