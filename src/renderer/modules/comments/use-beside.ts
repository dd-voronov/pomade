// Pomade — T-387: a floating element beside a spot of the document: under it, above it when there is no
// room below, and inside the window. It never covers the spot itself, as a menu at the pointer may.

import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

import { OVERLAY_MARGIN } from '../../hooks/use-clamped-position'

const GAP = 6

/** A spot on screen. */
export interface Spot {
  left: number
  top: number
  bottom: number
}

export function placeBeside(
  spot: Spot,
  size: { width: number; height: number },
  view: { width: number; height: number }
): { left: number; top: number } {
  const left = Math.max(OVERLAY_MARGIN, Math.min(spot.left, view.width - size.width - OVERLAY_MARGIN))
  const below = spot.bottom + GAP
  const lowest = view.height - size.height - OVERLAY_MARGIN
  const top = below <= lowest ? below : spot.top - size.height - GAP
  return { left, top: Math.max(OVERLAY_MARGIN, Math.min(top, lowest)) }
}

export function useBeside<T extends HTMLElement>(spot: Spot): { ref: RefObject<T>; style: { left: number; top: number } } {
  const ref = useRef<T>(null)
  const [style, setStyle] = useState({ left: spot.left, top: spot.bottom + GAP })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setStyle(placeBeside(spot, { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }))
  }, [spot])
  return { ref, style }
}
