// Pomade — the raw and live editors' search: CodeMirror's search panel at the top, with Find's step
// to a match revealing it the way every view does (reveal.ts) — a match already on screen with a
// margin stays put, any other is centered. CodeMirror's default scrolls only to the nearest edge,
// leaving the match flush against the bottom or top of the view.

import { search } from '@codemirror/search'
import type { Extension, SelectionRange, StateEffect } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

import { scrollParent } from './initial-view'
import { isRevealed, visibleBand, type Box } from './reveal'

/** Whether `range` shows inside the view's visible band: its scroller (the raw view's own, the live
 *  view's outer one) less the sticky search panel the live view's scroller carries at its top. A
 *  range outside CodeMirror's rendered viewport has no coordinates and is not shown. */
function shown(view: EditorView, range: SelectionRange): boolean {
  const from = view.coordsAtPos(range.from, 1)
  const to = view.coordsAtPos(range.to, -1)
  if (!from || !to) return false
  const target: Box = { top: from.top, bottom: to.bottom, left: from.left, right: to.right }
  const panel = view.dom.querySelector('.cm-panels-top')
  const band = visibleBand(scrollParent(view.scrollDOM).getBoundingClientRect(), target, {
    top: panel ? [panel.getBoundingClientRect()] : [],
    left: []
  })
  return isRevealed(target, band)
}

function scrollToMatch(range: SelectionRange, view: EditorView): StateEffect<unknown> {
  return EditorView.scrollIntoView(range, { y: shown(view, range) ? 'nearest' : 'center' })
}

export function editorSearch(): Extension {
  return search({ top: true, scrollToMatch })
}
