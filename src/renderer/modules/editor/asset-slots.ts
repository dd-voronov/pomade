// Pomade — E-060: the place in a document where the links to pasted or dropped files go, one surface over
// the two engines. Saving the files takes a moment and the user may type meanwhile, so the place is held in
// the editor's state and moves with every edit, as the comments' marks do (comment-marks.ts).

import { isolateHistory } from '@codemirror/commands'
import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { closeHistory } from '@milkdown/kit/prose/history'
import type { Node as ProseNode, Schema } from '@milkdown/kit/prose/model'
import { Plugin, PluginKey, TextSelection, type EditorState as ProseState } from '@milkdown/kit/prose/state'
import type { EditorView as ProseView } from '@milkdown/kit/prose/view'

import { assetsMarkdown, encodeLinkPath, type AssetLink } from '@shared/assets'
import type { TextRange } from './comment-text'

/** A held range; its links take the range's place. */
export interface AssetSlot {
  /** Write the links as one undo step of their own. False when the editor is gone. */
  insert(links: readonly AssetLink[]): boolean
  /** Give the place up: nothing is written. */
  release(): void
}

export interface AssetSurface {
  /** The editor's element. */
  dom: HTMLElement
  /** The place in the text nearest to a point of the window. */
  posAt(x: number, y: number): number
  /** The caret's box at a position; null when it is not drawn. */
  caretAt(pos: number): { left: number; top: number; bottom: number } | null
  /** Put the caret at a position; answers where the links may go there, clear of Live's hidden markers. */
  setCaret(pos: number): number
  hold(range: TextRange): AssetSlot
}

type Slots = ReadonlyMap<symbol, TextRange>
type SlotChange = { id: symbol; range: TextRange | null }

const NO_SLOTS: Slots = new Map()

/** The slots after an edit. What is typed at a caret's slot comes after its links; what is typed at the edge
 *  of a range is not part of it. */
function moved(slots: Slots, move: (pos: number, side: 1 | -1) => number): Slots {
  if (slots.size === 0) return slots
  return new Map(
    [...slots].map(([id, { from, to }]) => {
      if (from === to) {
        const at = move(from, -1)
        return [id, { from: at, to: at }]
      }
      const start = move(from, 1)
      return [id, { from: start, to: Math.max(start, move(to, -1)) }]
    })
  )
}

function changed(slots: Slots, { id, range }: SlotChange): Slots {
  const next = new Map(slots)
  if (range) next.set(id, range)
  else next.delete(id)
  return next
}

// ── CodeMirror (Raw and Live) ───────────────────────────────────────────────────────────────────

const slotChange = StateEffect.define<SlotChange>()

const cmSlots = StateField.define<Slots>({
  create: () => NO_SLOTS,
  update(value, tr) {
    let slots = tr.docChanged ? moved(value, (pos, side) => tr.changes.mapPos(pos, side)) : value
    for (const e of tr.effects) if (e.is(slotChange)) slots = changed(slots, e.value)
    return slots
  }
})

export const cmAssetSlots: Extension = cmSlots

export function cmAssetSurface(view: EditorView): AssetSurface {
  const alive = (): boolean => view.dom.isConnected
  const within = (pos: number): number => Math.min(Math.max(0, pos), view.state.doc.length)
  return {
    dom: view.dom,
    posAt: (x, y) => view.posAtCoords({ x, y }, false),
    caretAt: (pos) => view.coordsAtPos(within(pos)),
    setCaret: (pos) => {
      view.dispatch({ selection: { anchor: within(pos) } })
      return view.state.selection.main.head
    },
    hold: (range) => {
      const id = Symbol('asset-slot')
      view.dispatch({ effects: slotChange.of({ id, range: { from: within(range.from), to: within(range.to) } }) })
      return {
        insert: (links) => {
          const at = alive() ? view.state.field(cmSlots).get(id) : undefined
          if (!at) return false
          const text = assetsMarkdown(links)
          const { from, to } = view.state.selection.main
          const caretWaits = from === at.from && to === at.to
          view.dispatch({
            changes: { ...at, insert: text },
            effects: slotChange.of({ id, range: null }),
            annotations: isolateHistory.of('full'),
            userEvent: 'input.paste',
            ...(caretWaits ? { selection: { anchor: at.from + text.length }, scrollIntoView: true } : {})
          })
          return true
        },
        release: () => {
          if (alive()) view.dispatch({ effects: slotChange.of({ id, range: null }) })
        }
      }
    }
  }
}

// ── ProseMirror (Rendered) ──────────────────────────────────────────────────────────────────────

const pmKey = new PluginKey<Slots>('pomade-asset-slots')

export function pmAssetSlots(): Plugin {
  return new Plugin<Slots>({
    key: pmKey,
    state: {
      init: () => NO_SLOTS,
      apply(tr, value) {
        const slots = tr.docChanged ? moved(value, (pos, side) => tr.mapping.map(pos, side)) : value
        const change = tr.getMeta(pmKey) as SlotChange | undefined
        return change ? changed(slots, change) : slots
      }
    }
  })
}

/** The links as the document's nodes: an image each, a line break between two. */
function linkNodes(schema: Schema, links: readonly AssetLink[]): ProseNode[] {
  return links.flatMap(({ name, path }, i) => {
    const image = schema.nodes.image.create({ src: encodeLinkPath(path), alt: name, title: '' })
    return i === 0 ? [image] : [schema.nodes.hardbreak.create({ isInline: true }), image]
  })
}

/** `state`'s transaction that puts `links` in place of `at`: as their source in a code block, which holds only
 *  text; in a paragraph of their own between two blocks. */
export function insertLinks(state: ProseState, at: TextRange, links: readonly AssetLink[]): ProseState['tr'] {
  const { schema, tr } = state
  const { parent } = state.doc.resolve(at.from)
  if (parent.type.spec.code) return tr.insertText(assetsMarkdown(links), at.from, at.to)
  const nodes = linkNodes(schema, links)
  return tr.replaceWith(at.from, at.to, parent.inlineContent ? nodes : schema.nodes.paragraph.create(null, nodes))
}

export function pmAssetSurface(view: ProseView): AssetSurface {
  const alive = (): boolean => view.dom.isConnected
  const within = (pos: number): number => Math.min(Math.max(0, pos), view.state.doc.content.size)
  return {
    dom: view.dom,
    posAt: (x, y) => {
      const at = view.posAtCoords({ left: x, top: y })
      if (at) return at.pos
      // Above or below the text.
      return y < view.dom.getBoundingClientRect().top ? 0 : TextSelection.atEnd(view.state.doc).to
    },
    caretAt: (pos) => {
      try {
        return view.coordsAtPos(within(pos))
      } catch {
        return null // not drawn
      }
    },
    setCaret: (pos) => {
      view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(within(pos)))))
      return within(pos)
    },
    hold: (range) => {
      const id = Symbol('asset-slot')
      const change = (to: TextRange | null): SlotChange => ({ id, range: to })
      view.dispatch(view.state.tr.setMeta(pmKey, change({ from: within(range.from), to: within(range.to) })))
      return {
        insert: (links) => {
          const at = alive() ? pmKey.getState(view.state)?.get(id) : undefined
          if (!at) return false
          const { from, to } = view.state.selection
          const caretWaits = from === at.from && to === at.to
          // Closed on both sides: the links are their own undo step, never merged with typing.
          const tr = closeHistory(insertLinks(view.state, at, links)).setMeta(pmKey, change(null))
          if (caretWaits) tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map(at.to)), -1)).scrollIntoView()
          view.dispatch(tr)
          view.dispatch(closeHistory(view.state.tr))
          return true
        },
        release: () => {
          if (alive()) view.dispatch(view.state.tr.setMeta(pmKey, change(null)))
        }
      }
    }
  }
}
