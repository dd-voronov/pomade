import { describe, expect, it } from 'vitest'

import { isRevealed, REVEAL_MARGIN, revealDelta, visibleBand, type Box } from './reveal'

const box = (top: number, bottom: number, left = 100, right = 200): Box => ({ top, bottom, left, right })
const SCROLLER = box(100, 900, 0, 800)

describe('revealDelta', () => {
  it('leaves a match inside the band with the margin to spare', () => {
    expect(revealDelta(box(100 + REVEAL_MARGIN, 150), SCROLLER)).toEqual({ dx: 0, dy: 0 })
    expect(revealDelta(box(850, 900 - REVEAL_MARGIN), SCROLLER)).toEqual({ dx: 0, dy: 0 })
  })
  it('centers a match below the band', () => {
    expect(revealDelta(box(4000, 4020), SCROLLER).dy).toBe(4010 - 500)
  })
  it('centers a match above the band', () => {
    expect(revealDelta(box(-3000, -2980), SCROLLER).dy).toBe(-2990 - 500)
  })
  it('centers a visible match that sits within the margin of an edge', () => {
    expect(revealDelta(box(880, 895), SCROLLER).dy).toBe(887.5 - 500)
    expect(revealDelta(box(105, 120), SCROLLER).dy).toBe(112.5 - 500)
  })
  it('centers horizontally only when the match is out of the band sideways', () => {
    expect(revealDelta(box(400, 420, 100, 200), SCROLLER).dx).toBe(0)
    expect(revealDelta(box(400, 420, 1200, 1300), SCROLLER).dx).toBe(1250 - 400)
  })
})

describe('visibleBand', () => {
  it('raises the top past a top occluder the target lies under', () => {
    expect(visibleBand(SCROLLER, box(400, 420), { top: [box(100, 130, 0, 800)], left: [] }).top).toBe(130)
  })
  it('ignores a top occluder beside the target', () => {
    expect(visibleBand(SCROLLER, box(400, 420, 0, 100), { top: [box(108, 148, 500, 800)], left: [] }).top).toBe(100)
  })
  it('moves the left past a left occluder in the target row', () => {
    expect(visibleBand(SCROLLER, box(400, 420, 50, 90), { top: [], left: [box(400, 420, 0, 40)] }).left).toBe(40)
    expect(visibleBand(SCROLLER, box(400, 420, 50, 90), { top: [], left: [box(500, 520, 0, 40)] }).left).toBe(0)
  })
})

describe('isRevealed', () => {
  it('needs the margin at both ends', () => {
    expect(isRevealed(box(200, 220), SCROLLER)).toBe(true)
    expect(isRevealed(box(110, 130), SCROLLER)).toBe(false)
    expect(isRevealed(box(880, 899), SCROLLER)).toBe(false)
  })
})

describe('visibleBand over a DOMRect', () => {
  it('keeps the scroller edges, which live on DOMRect getters', () => {
    class Rect {
      get top(): number {
        return 100
      }
      get bottom(): number {
        return 900
      }
      get left(): number {
        return 0
      }
      get right(): number {
        return 800
      }
    }
    expect(visibleBand(new Rect(), box(400, 420), { top: [], left: [] })).toEqual(SCROLLER)
  })
})
