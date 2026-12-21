// Pomade — E-055: two pictures looked at together. They have one zoom, so both are always at the same scale,
// and they scroll together: each shows the same part of its picture, whatever its size.

import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

import type { PictureZoom, Size } from '@shared/pictures'
import type { PictureHandle } from './PictureView'

export type PairSide = 'left' | 'right'

const other = (side: PairSide): PairSide => (side === 'left' ? 'right' : 'left')

export interface PicturePair {
  zoom: PictureZoom
  refs: Record<PairSide, RefObject<PictureHandle>>
  /** The props of a side's `PictureView`; `sizes` are the two pictures' own. */
  view: (side: PairSide, sizes: Record<PairSide, Size | null>) => { zoom: PictureZoom; onZoom: (zoom: PictureZoom) => void; fitWith: Size | null }
  /** Goes on an element around a side's view, as `onScrollCapture`: a scroll does not bubble. */
  onScroll: (side: PairSide) => void
  /** The side that has the focus, else the right one; one without a picture never. */
  current: () => PairSide
}

export function usePicturePair(): PicturePair {
  const leftRef = useRef<PictureHandle>(null)
  const rightRef = useRef<PictureHandle>(null)
  const refs = useRef({ left: leftRef, right: rightRef }).current
  const [zoom, setZoom] = useState<PictureZoom>('fit')
  /** The side that was zoomed last: the point under its pointer stays, and the other side follows. */
  const lead = useRef<PairSide>('right')
  /** Where each side was put here: the scroll event of that is no scroll of the Owner's. */
  const placed = useRef(new WeakMap<HTMLElement, { left: number; top: number }>()).current

  const followFrom = (side: PairSide): void => {
    const from = refs[side].current?.scroller()
    const to = refs[other(side)].current?.scroller()
    if (!from || !to) return
    const room = (el: HTMLElement): { x: number; y: number } => ({ x: el.scrollWidth - el.clientWidth, y: el.scrollHeight - el.clientHeight })
    const a = room(from)
    const b = room(to)
    // A direction one side has no room in says nothing about the other.
    if (a.x > 0 && b.x > 0) to.scrollLeft = (from.scrollLeft / a.x) * b.x
    if (a.y > 0 && b.y > 0) to.scrollTop = (from.scrollTop / a.y) * b.y
    for (const el of [from, to]) placed.set(el, { left: el.scrollLeft, top: el.scrollTop })
  }
  const follow = useRef(followFrom)
  follow.current = followFrom
  // After the views' own layout effects, which put the zoomed side in place.
  useLayoutEffect(() => follow.current(lead.current), [zoom])

  return {
    zoom,
    refs,
    view: (side, sizes) => ({
      zoom,
      onZoom: (next) => {
        lead.current = side
        setZoom(next)
      },
      fitWith: sizes[other(side)]
    }),
    onScroll: (side) => {
      const el = refs[side].current?.scroller()
      if (!el) return
      const at = placed.get(el)
      if (at && at.left === el.scrollLeft && at.top === el.scrollTop) return
      followFrom(side)
    },
    current: () => {
      const focused = (['left', 'right'] as const).find((s) => refs[s].current?.scroller()?.contains(document.activeElement))
      return focused ?? (refs.right.current ? 'right' : 'left')
    }
  }
}
