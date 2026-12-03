// Pomade — wheel reports to a program that turned mouse reporting on (an agent TUI such as Claude
// Code: `?1000h` + SGR `?1006h` on the alternate screen). The program scrolls a fixed distance per
// wheel report, so the report count IS the scroll speed there.
//
// xterm 6 sends at most ONE report per DOM wheel event, and only for an event whose line count
// (`CoreMouseService.consumeWheelEvent`: pixel delta / cell height, times 0.3 for a likely-trackpad
// delta under 50 px, partial lines carried between events) comes out non-zero. On a trackpad that
// is about one report per three lines of finger travel. Pomade multiplies it by
// `MOUSE_WHEEL_REPORT_FACTOR`: per event, the line count is taken at FACTOR times xterm's own
// (xterm's accumulator, fed FACTOR times — the floors telescope, so the sum is exactly the count of
// a FACTOR-times-larger delta), and that many reports are sent, capped at FACTOR. Every stream gets
// FACTOR times the reports xterm sends: a slow trackpad stream (well under one line per event)
// through the larger count; a fast one or a mouse wheel (xterm's one report per event) through the
// cap. Only scaling `scrollSensitivity` would hit xterm's one-report-per-event ceiling at any
// delta of a few pixels and above.
//
// Regular scrolling — the normal buffer in xterm's own viewport, and the alternate buffer without
// mouse reporting, where xterm turns the wheel into arrow keys — is xterm's own, untouched: the
// handler steps aside unless the program asked for wheel reports.
//
// The report goes out through xterm's own mouse service (its protocol filter and SGR/X10 encoding,
// the same `onData` as xterm's own report), reached through the private `_core`; feature-detected,
// so an xterm upgrade that renames a piece degrades to xterm's own one-report handling.

import type { Terminal } from '@xterm/xterm'

/** Wheel reports sent per report xterm would send, while the program has mouse reporting on. */
export const MOUSE_WHEEL_REPORT_FACTOR = 4

/** How many reports one wheel event sends: `consumeOnce` is xterm's line count for the event, read
 *  `factor` times (it accumulates partial lines, so the sum is the count of a `factor`-times delta);
 *  a non-zero count sends at least one report and at most `factor`. */
export function wheelReportCount(consumeOnce: () => number, factor: number): number {
  let lines = 0
  for (let i = 0; i < factor; i++) lines += consumeOnce()
  if (lines === 0) return 0
  return Math.min(Math.max(1, Math.floor(Math.abs(lines))), factor)
}

// xterm's mouse report fields (`ICoreMouseEvent`); the wheel button and its two actions.
const WHEEL_BUTTON = 4
const WHEEL_UP = 0
const WHEEL_DOWN = 1

interface WheelCore {
  screenElement?: HTMLElement
  coreMouseService?: {
    consumeWheelEvent: (ev: WheelEvent, cellHeight?: number, dpr?: number) => number
    triggerMouseEvent: (e: {
      col: number
      row: number
      x: number
      y: number
      button: number
      action: number
      ctrl: boolean
      alt: boolean
      shift: boolean
    }) => boolean
  }
  _mouseService?: {
    getMouseReportCoords: (
      ev: MouseEvent,
      el: HTMLElement
    ) => { col: number; row: number; x: number; y: number } | undefined
  }
  _renderService?: { dimensions?: { device?: { cell?: { height?: number } } } }
  _coreBrowserService?: { dpr?: number }
}

/** The factor in effect: the constant, or the e2e hook's override (`1` measures xterm's own path). */
function currentFactor(): number {
  return (window as unknown as { __pomadeWheelReportFactor?: number }).__pomadeWheelReportFactor ?? MOUSE_WHEEL_REPORT_FACTOR
}

/** Install the scaling on a terminal (one custom wheel handler per xterm; set at creation). */
export function attachWheelReportScaling(xterm: Terminal): void {
  xterm.attachCustomWheelEventHandler((ev) => {
    // `none` and `x10` (press-only) send no wheel reports: xterm's viewport or its arrow keys own
    // the wheel there.
    const mode = xterm.modes.mouseTrackingMode
    if (mode === 'none' || mode === 'x10') return true
    const factor = currentFactor()
    if (factor <= 1 || ev.deltaY === 0) return true
    const core = (xterm as unknown as { _core?: WheelCore })._core
    const mouse = core?.coreMouseService
    const coordsOf = core?._mouseService
    const screen = core?.screenElement
    if (!mouse || !coordsOf || !screen) return true
    const pos = coordsOf.getMouseReportCoords(ev, screen)
    if (!pos) return true
    const cellHeight = core._renderService?.dimensions?.device?.cell?.height
    const dpr = core._coreBrowserService?.dpr
    const count = wheelReportCount(() => mouse.consumeWheelEvent(ev, cellHeight, dpr), factor)
    const report = {
      ...pos,
      button: WHEEL_BUTTON,
      action: ev.deltaY < 0 ? WHEEL_UP : WHEEL_DOWN,
      ctrl: ev.ctrlKey,
      alt: ev.altKey,
      shift: ev.shiftKey
    }
    for (let i = 0; i < count; i++) mouse.triggerMouseEvent({ ...report })
    // xterm skips its own report; its wheel listener still cancels the event.
    return false
  })
}
