// Pomade — T-421: a point of the picture is a point of the page, whatever the picture's size.

import { describe, expect, it } from 'vitest'

import { fitPage, heldButton, modifiersOf, PAGE_SIZE, pagePoint, pressedButton, roomFor, wheelDelta } from './page-points'

describe('the page in its room', () => {
  it('shrinks whole into the room, in the middle at the top, and never grows', () => {
    expect(fitPage(PAGE_SIZE, { width: 640, height: 900 })).toEqual({ left: 0, width: 640, height: 400 })
    expect(fitPage(PAGE_SIZE, { width: 1000, height: 400 })).toEqual({ left: 180, width: 640, height: 400 })
    expect(fitPage(PAGE_SIZE, { width: 2000, height: 1000 })).toEqual({ left: 360, width: 1280, height: 800 })
  })

  it('gets the room’s size when enlarged or as wide as its own, inside the limits', () => {
    expect(roomFor({ width: 900, height: 700 }, false)).toBeNull()
    expect(roomFor({ width: 900.6, height: 700.2 }, true)).toEqual({ width: 900, height: 700 })
    expect(roomFor({ width: 1300, height: 700 }, false)).toEqual({ width: 1300, height: 700 })
    expect(roomFor({ width: 200, height: 100 }, true)).toEqual({ width: 320, height: 240 })
    expect(roomFor({ width: 9000, height: 9000 }, true)).toEqual({ width: 3840, height: 2400 })
    expect(roomFor({ width: 0, height: 0 }, true)).toBeNull()
  })
})

describe('a point', () => {
  const box = { left: 100, top: 50, width: 640, height: 400 }

  it('is the page’s own px', () => {
    expect(pagePoint(box, PAGE_SIZE, { clientX: 100, clientY: 50 })).toEqual({ x: 0, y: 0 })
    expect(pagePoint(box, PAGE_SIZE, { clientX: 420, clientY: 250 })).toEqual({ x: 640, y: 400 })
  })

  it('is none off the page, and the edge for a drag', () => {
    expect(pagePoint(box, PAGE_SIZE, { clientX: 90, clientY: 60 })).toBeNull()
    expect(pagePoint(box, PAGE_SIZE, { clientX: 90, clientY: 900 }, true)).toEqual({ x: 0, y: 800 })
    expect(pagePoint({ ...box, width: 0 }, PAGE_SIZE, { clientX: 100, clientY: 50 }, true)).toBeNull()
  })
})

describe('buttons, modifiers and the wheel', () => {
  it('speaks the page’s own words', () => {
    expect([0, 1, 2, 3].map(pressedButton)).toEqual(['left', 'middle', 'right', null])
    expect([0, 1, 2, 4, 3].map(heldButton)).toEqual(['none', 'left', 'right', 'middle', 'left'])
    const none = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }
    expect(modifiersOf(none)).toBe(0)
    expect(modifiersOf({ ...none, altKey: true, shiftKey: true })).toBe(9)
    expect(modifiersOf({ ...none, ctrlKey: true, metaKey: true })).toBe(6)
    expect(wheelDelta(-40_000)).toBe(-10_000)
  })
})
