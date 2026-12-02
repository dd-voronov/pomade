// Pomade T-344 — bring Find's current match into view, the same way in every view. A match that
// already sits inside the visible band with REVEAL_MARGIN to spare stays put (no scroll); any other
// match is centered in the band. The band is the scroller's rect less what floats over it: the
// find panel, a sticky table header or row-number column, CodeMirror's sticky search panel.
//
// Rendered and Table reveal the match's DOM element through `revealElement`; Live and Raw ask
// CodeMirror to scroll (it virtualizes, so a far match has no element yet) and use `isRevealed`
// to choose between staying put and centering.

import { scrollParent } from './initial-view'

/** Space kept between a revealed match and the edges of the visible band, px. */
export const REVEAL_MARGIN = 32

export interface Box {
  top: number
  bottom: number
  left: number
  right: number
}

/** Elements that float over the scroller's top / left edge and hide what is under them. */
export interface Occluders {
  top?: readonly (Element | null | undefined)[]
  left?: readonly (Element | null | undefined)[]
}

/** The visible band of `scroller` for `target`: its rect, with the top raised past every top
 *  occluder and the left moved past every left occluder that `target` lies across. An occluder that
 *  contains the target (a sticky header cell being the match) does not hide it. */
export function visibleBand(scroller: Box, target: Box, occluders: { top: Box[]; left: Box[] }): Box {
  // Copied field by field: a DOMRect's fields are prototype getters, which a spread drops.
  const band = { top: scroller.top, bottom: scroller.bottom, left: scroller.left, right: scroller.right }
  for (const o of occluders.top) {
    if (o.left < target.right && o.right > target.left) band.top = Math.max(band.top, o.bottom)
  }
  for (const o of occluders.left) {
    if (o.top < target.bottom && o.bottom > target.top) band.left = Math.max(band.left, o.right)
  }
  return band
}

/** Whether `target` lies along the band's vertical axis with `margin` to spare at both ends. */
export function isRevealed(target: Box, band: Box, margin = REVEAL_MARGIN): boolean {
  return target.top >= band.top + margin && target.bottom <= band.bottom - margin
}

/** The scroll change, per axis, that brings `target` into `band`: 0 on an axis where it is already
 *  revealed with `margin`, else the change that centers it on that axis. */
export function revealDelta(target: Box, band: Box, margin = REVEAL_MARGIN): { dx: number; dy: number } {
  const axis = (lo: number, hi: number, bandLo: number, bandHi: number): number =>
    lo >= bandLo + margin && hi <= bandHi - margin ? 0 : (lo + hi) / 2 - (bandLo + bandHi) / 2
  return {
    dy: axis(target.top, target.bottom, band.top, band.bottom),
    dx: axis(target.left, target.right, band.left, band.right)
  }
}

const rects = (els: readonly (Element | null | undefined)[] | undefined, target: Element): Box[] =>
  (els ?? []).filter((e): e is Element => !!e && !e.contains(target)).map((e) => e.getBoundingClientRect())

/** Scroll `el`'s scroller so `el` shows inside the visible band (see the module note). */
export function revealElement(el: HTMLElement, occluders: Occluders = {}): void {
  const scroller = scrollParent(el)
  const target = el.getBoundingClientRect()
  const band = visibleBand(scroller.getBoundingClientRect(), target, {
    top: rects(occluders.top, el),
    left: rects(occluders.left, el)
  })
  const { dx, dy } = revealDelta(target, band)
  if (dy) scroller.scrollTop += dy
  if (dx && scroller.scrollWidth > scroller.clientWidth) scroller.scrollLeft += dx
}

/** The find panel floating over the top of `scroller` (EditorBody renders it as the scroller's
 *  sibling), or null when it is closed. */
export function findPanelOver(scroller: HTMLElement): Element | null {
  return scroller.parentElement?.querySelector(':scope > [role="search"]') ?? null
}
