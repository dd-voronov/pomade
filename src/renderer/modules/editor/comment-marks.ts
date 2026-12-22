// Pomade — T-387 (E-057): the marks of comments in the document, one surface over the two engines. The
// marks are each engine's own decorations: they move with the text through every edit, typing at a mark's
// edge stays outside it, and a mark whose text is deleted goes. Nothing here depends on the caret or the
// selection (docs/contracts/renderer.md "Editor invariants").

import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state'
import { Decoration as ProseDecoration, DecorationSet as ProseDecorationSet } from '@milkdown/kit/prose/view'
import type { EditorView as ProseView } from '@milkdown/kit/prose/view'

import { scrollToRange } from './cm-search'
import { markdownDocText, plainDocText, proseDocText, type DocText, type TextRange } from './comment-text'
import { scrollParent } from './initial-view'
import { findPanelOver, revealElement } from './reveal'

/** What is drawn: the comments' ranges by number, the one that stands out, and the text being commented. */
export interface Marks {
  ranges: ReadonlyMap<number, TextRange>
  active: number | null
  draft: TextRange | null
}

export interface CommentSurface {
  /** The document's words now. */
  text(): DocText
  /** The marks now, moved along with every edit. */
  marks(): Marks
  draw(marks: Marks): void
  /** The end of `range` on screen; null when it is not drawn. */
  endOf(range: TextRange): DOMRect | null
  /** Scroll the mark of comment `n` into view. */
  reveal(n: number): void
  /** The caret goes to the end of the selection. */
  collapseSelection(): void
  /** Called after every change of the document. Returns unsubscribe. */
  onEdit(fn: () => void): () => void
}

const NO_MARKS: Marks = { ranges: new Map(), active: null, draft: null }

const markClass = (active: boolean): string => (active ? 'pomade-comment pomade-comment-active' : 'pomade-comment')
const DRAFT_CLASS = 'pomade-comment-draft'

/** The marks after an edit; `move` maps a position, leaning to the side it is told. */
function moved(marks: Marks, move: (pos: number, side: 1 | -1) => number): Marks {
  const shift = (r: TextRange): TextRange | null => {
    const from = move(r.from, 1)
    const to = move(r.to, -1)
    return to > from ? { from, to } : null
  }
  const ranges = new Map<number, TextRange>()
  for (const [n, r] of marks.ranges) {
    const now = shift(r)
    if (now) ranges.set(n, now)
  }
  return { ...marks, ranges, draft: marks.draft && shift(marks.draft) }
}

function clamped(marks: Marks, size: number): Marks {
  return moved(marks, (pos) => Math.min(Math.max(0, pos), size))
}

function listeners(): { onEdit: CommentSurface['onEdit']; edited: () => void } {
  const fns = new Set<() => void>()
  return {
    onEdit: (fn) => {
      fns.add(fn)
      return () => {
        fns.delete(fn)
      }
    },
    edited: () => {
      for (const fn of [...fns]) fn()
    }
  }
}

// ── CodeMirror (Raw and Live) ───────────────────────────────────────────────────────────────────

const setMarks = StateEffect.define<Marks>()

const cmMarks = StateField.define<{ marks: Marks; drawn: DecorationSet }>({
  create: () => ({ marks: NO_MARKS, drawn: Decoration.none }),
  update(value, tr) {
    let marks = value.marks
    if (tr.docChanged) marks = moved(marks, (pos, side) => tr.changes.mapPos(pos, side))
    for (const e of tr.effects) if (e.is(setMarks)) marks = clamped(e.value, tr.state.doc.length)
    if (marks === value.marks) return value
    const drawn = [...marks.ranges].map(([n, r]) =>
      Decoration.mark({ class: markClass(n === marks.active), attributes: { 'data-comment-id': String(n) } }).range(r.from, r.to)
    )
    if (marks.draft) drawn.push(Decoration.mark({ class: DRAFT_CLASS }).range(marks.draft.from, marks.draft.to))
    return { marks, drawn: Decoration.set(drawn, true) }
  },
  provide: (field) => EditorView.decorations.from(field, (v) => v.drawn)
})

export interface CmComments {
  extension: Extension
  surface(view: EditorView): CommentSurface
}

/** One per CodeMirror view. `markdown`: the document reads as its words, not as its source. */
export function cmComments(markdown: boolean): CmComments {
  const { onEdit, edited } = listeners()
  return {
    extension: [
      cmMarks,
      EditorView.updateListener.of((u) => {
        if (u.docChanged) edited()
      })
    ],
    surface: (view) => ({
      text: () => (markdown ? markdownDocText : plainDocText)(view.state.doc.toString()),
      marks: () => view.state.field(cmMarks).marks,
      draw: (marks) => {
        if (view.dom.isConnected) view.dispatch({ effects: setMarks.of(marks) })
      },
      endOf: (range) => {
        const at = view.dom.isConnected ? view.coordsAtPos(Math.min(range.to, view.state.doc.length), -1) : null
        return at && new DOMRect(at.left, at.top, at.right - at.left, at.bottom - at.top)
      },
      reveal: (n) => {
        const range = view.state.field(cmMarks).marks.ranges.get(n)
        if (range && view.dom.isConnected) view.dispatch({ effects: scrollToRange(range, view) })
      },
      collapseSelection: () => {
        if (view.dom.isConnected) view.dispatch({ selection: { anchor: view.state.selection.main.to } })
      },
      onEdit
    })
  }
}

// ── ProseMirror (Rendered) ──────────────────────────────────────────────────────────────────────

const pmKey = new PluginKey<{ marks: Marks; drawn: ProseDecorationSet }>('pomade-comments')

export interface PmComments {
  plugin: Plugin
  surface(view: ProseView): CommentSurface
}

export function pmComments(): PmComments {
  const { onEdit, edited } = listeners()
  const plugin = new Plugin<{ marks: Marks; drawn: ProseDecorationSet }>({
    key: pmKey,
    state: {
      init: () => ({ marks: NO_MARKS, drawn: ProseDecorationSet.empty }),
      apply(tr, value) {
        let marks = value.marks
        if (tr.docChanged) marks = moved(marks, (pos, side) => tr.mapping.map(pos, side))
        const set = tr.getMeta(pmKey) as Marks | undefined
        if (set) marks = clamped(set, tr.doc.content.size)
        if (marks === value.marks) return value
        const drawn = [...marks.ranges].map(([n, r]) =>
          ProseDecoration.inline(r.from, r.to, { class: markClass(n === marks.active), 'data-comment-id': String(n) })
        )
        if (marks.draft) drawn.push(ProseDecoration.inline(marks.draft.from, marks.draft.to, { class: DRAFT_CLASS }))
        return { marks, drawn: ProseDecorationSet.create(tr.doc, drawn) }
      }
    },
    props: {
      decorations: (state) => pmKey.getState(state)?.drawn ?? null
    },
    view: () => ({
      update: (view, prev) => {
        if (!view.state.doc.eq(prev.doc)) edited()
      }
    })
  })
  return {
    plugin,
    surface: (view) => {
      const now = (): Marks => pmKey.getState(view.state)?.marks ?? NO_MARKS
      return {
        text: () => proseDocText(view.state.doc),
        marks: now,
        draw: (marks) => {
          if (view.dom.isConnected) view.dispatch(view.state.tr.setMeta(pmKey, marks))
        },
        endOf: (range) => {
          if (!view.dom.isConnected) return null
          const at = view.coordsAtPos(Math.min(range.to, view.state.doc.content.size), -1)
          return new DOMRect(at.left, at.top, at.right - at.left, at.bottom - at.top)
        },
        reveal: (n) => {
          const el = view.dom.querySelector<HTMLElement>(`[data-comment-id="${n}"]`)
          if (el) revealElement(el, { top: [findPanelOver(scrollParent(view.dom))] })
        },
        collapseSelection: () => {
          if (view.dom.isConnected) {
            view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(view.state.selection.to), -1)))
          }
        },
        onEdit
      }
    }
  }
}
