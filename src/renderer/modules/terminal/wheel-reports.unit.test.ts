import { describe, expect, it } from 'vitest'

import { MOUSE_WHEEL_REPORT_FACTOR, wheelReportCount } from './wheel-reports'

/** xterm 6's pixel-mode line count (`CoreMouseService.consumeWheelEvent`): delta / cell height,
 *  times 0.3 under 50 px, partial lines carried between calls. */
function xtermAccumulator(cellHeight: number): (deltaY: number) => number {
  let partial = 0
  return (deltaY) => {
    let amount = deltaY / cellHeight
    if (Math.abs(deltaY) < 50) amount *= 0.3
    partial += amount
    const lines = Math.floor(Math.abs(partial)) * (partial > 0 ? 1 : -1)
    partial %= 1
    return lines
  }
}

/** Reports a stream of `count` events of `deltaY` sends at `factor`. */
function reports(deltaY: number, count: number, factor: number): number {
  const consume = xtermAccumulator(15)
  let total = 0
  for (let i = 0; i < count; i++) total += wheelReportCount(() => consume(deltaY), factor)
  return total
}

// The streams the e2e spec measures in the app: a slow trackpad, a fast one, a mouse wheel.
const STREAMS = [
  { deltaY: 4, count: 151 },
  { deltaY: 30, count: 41 },
  { deltaY: 100, count: 10 },
  { deltaY: -4, count: 151 }
]

describe('wheelReportCount', () => {
  it('factor 1 is xterm: one report per event whose line count is non-zero', () => {
    expect(reports(4, 151, 1)).toBe(12) // 0.08 lines per event
    expect(reports(30, 41, 1)).toBe(24) // 0.6 lines per event
    expect(reports(100, 10, 1)).toBe(10) // 6.7 lines per event, one report each
  })

  it('the factor multiplies the reports of every stream, within one carried line, scaled', () => {
    expect(MOUSE_WHEEL_REPORT_FACTOR).toBe(4)
    for (const { deltaY, count } of STREAMS) {
      const before = reports(deltaY, count, 1)
      const after = reports(deltaY, count, MOUSE_WHEEL_REPORT_FACTOR)
      expect(Math.abs(after - 4 * before), `${deltaY} px × ${count}: ${before} → ${after}`).toBeLessThanOrEqual(4)
    }
    expect(reports(100, 10, 4)).toBe(40)
  })

  it('reads the line count factor times: partial lines carry, so the count is that of a factor-times delta', () => {
    const consume = xtermAccumulator(15)
    // 10 px is 0.2 lines here, 0.8 at factor 4: events send 0, 1, 1, 1, 0 … reports.
    const counts = Array.from({ length: 10 }, () => wheelReportCount(() => consume(10), 4))
    expect(counts[0]).toBe(0)
    expect(counts.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(7) // 8 lines, less a float carry
  })

  it('caps at the factor and sends at least one report for a fractional non-zero count', () => {
    expect(wheelReportCount(() => 7, 4)).toBe(4)
    expect(wheelReportCount(() => -7, 4)).toBe(4)
    expect(wheelReportCount(() => 0.25, 2)).toBe(1)
    expect(wheelReportCount(() => 0, 4)).toBe(0)
  })
})
