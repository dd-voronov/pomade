// Pomade — E-060: the place in a document where the links to pasted or dropped files go, one surface over
// the two engines. Saving the files takes a moment and the user may type meanwhile, so the place is held in
// the editor's state and moves with every edit, as the comments' marks do (comment-marks.ts).
//
// A picture is shown only where it ends its line (assets/asset-view.ts). So when text follows the place on
// its line, the links get a line of their own; under a heading, whose line stays whole.

import { isolateHistory } from '@codemirror/commands'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { StateEffect, StateField, Transaction, type ChangeSpec, type EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { closeHistory } from '@milkdown/kit/prose/history'
import type { Node as ProseNode, Schema } from '@milkdown/kit/prose/model'
import { Plugin, PluginKey, TextSelection, type EditorState as ProseState } from '@milkdown/kit/prose/state'
import type { EditorView as ProseView } from '@milkdown/kit/prose/view'
import type { SyntaxNode } from '@lezer/common'

import { relinkChanges, type Relinks } from '@shared/asset-moves'
import { assetMarkdown, assetsMarkdown, encodeLinkPath, type AssetLink } from '@shared/assets'
import { lineStartEscape } from './assets/own-line'
import { bodyStartOffset } from './caret-anchor'
import { following } from './cm-follow'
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
  /** Write new targets into the images that have one of these: as one undo step, or, not `undoable`, as a
   *  change the buffer already has and undo passes by. */
  relink(relinks: Relinks, undoable: boolean): void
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

/** Blocks whose text is kept as it is written: a line break would end a table's row, and shows nothing in code. */
const VERBATIM = new Set(['Table', 'FencedCode', 'CodeBlock', 'HTMLBlock', 'CommentBlock', 'ProcessingInstructionBlock'])
const PARAGRAPH = new Set(['Paragraph', 'Task'])

/** What starts each next line of the block that `line` starts or goes on with: its quote marks, and the room
 *  its list markers take. `at` is where the text of the line starts. */
function linePrefix(line: string): { next: string; at: number } {
  const at = /^(?:\s*(?:>|(?:[-*+]|\d{1,9}[.)])(?=\s)))*\s*/.exec(line)![0].length
  const box = /^\[[ xX]\]\s+/.exec(line.slice(at))?.[0].length ?? 0
  return { next: line.slice(0, at).replace(/[^>\s]/g, ' '), at: at + box }
}

/** The changes that put `links` in place of a range, and the caret after them, in the text as it is then. */
export function linksChange(
  state: EditorState,
  { from, to }: TextRange,
  links: readonly AssetLink[]
): { changes: ChangeSpec[]; caret: number } {
  const put = (at: number, end: number, insert: string): { changes: ChangeSpec[]; caret: number } => ({
    changes: [{ from: at, to: end, insert }],
    caret: at + insert.length
  })
  const plain = assetsMarkdown(links)
  if (from < bodyStartOffset(state.doc.toString())) return put(from, to, plain)
  const tree = ensureSyntaxTree(state, to, 100) ?? syntaxTree(state)
  let markup: SyntaxNode | null = null
  let heading: SyntaxNode | null = null
  for (let n: SyntaxNode | null = tree.resolveInner(from, 0); n; n = n.parent) {
    if (VERBATIM.has(n.name)) return put(from, to, plain)
    if (/^(?:ATX|Setext)Heading/.test(n.name)) heading = n
    // Inside bold text, a link or inline code no picture is shown: the links go after it.
    if (n.from < from && n.to > from && n.parent && PARAGRAPH.has(n.parent.name)) markup = n
  }
  const [start, end] = markup && from === to ? [markup.to, markup.to] : [from, to]
  const last = state.doc.lineAt(end)
  const after = state.sliceDoc(end, last.to)
  if (after.trim() === '' || after.trim() === '\\') return put(start, end, plain)
  const first = state.doc.lineAt(start)
  const { next, at: textAt } = linePrefix(first.text)
  const own = links.map(assetMarkdown).join(`\n${next}`)
  if (heading) {
    // The line of a setext heading's marks belongs to it.
    const below = state.doc.lineAt(Math.max(heading.to, to)).to
    const insert = `\n${next}${own}`
    return { changes: [{ from, to }, { from: below, insert }], caret: below - (to - from) + insert.length }
  }
  const before = first.text.slice(textAt, Math.max(textAt, start - first.from))
  const rest = after.trimStart()
  const restAt = last.to - rest.length
  const { changes, caret } = put(
    before.trim() === '' ? start : start - (before.length - before.trimEnd().length),
    restAt,
    `${before.trim() === '' ? '' : `\n${next}`}${own}\n${next}`
  )
  const escape = lineStartEscape(rest)
  return { changes: escape < 0 ? changes : [...changes, { from: restAt + escape, insert: '\\' }], caret }
}

/** `bodyOnly`: the editor holds the document without its frontmatter. */
export function cmAssetSurface(view: EditorView, bodyOnly = false): AssetSurface {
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
    relink: (relinks, undoable) => {
      const changes = relinkChanges(view.state.doc.toString(), relinks, bodyOnly ? 0 : undefined)
      if (changes.length === 0) return
      view.dispatch(
        undoable
          ? { changes, annotations: isolateHistory.of('full'), userEvent: 'input.replace' }
          : { changes, annotations: [following, Transaction.addToHistory.of(false)] }
      )
    },
    hold: (range) => {
      const id = Symbol('asset-slot')
      view.dispatch({ effects: slotChange.of({ id, range: { from: within(range.from), to: within(range.to) } }) })
      return {
        insert: (links) => {
          const at = alive() ? view.state.field(cmSlots).get(id) : undefined
          if (!at) return false
          const { changes, caret } = linksChange(view.state, at, links)
          const { from, to } = view.state.selection.main
          const caretWaits = from === at.from && to === at.to
          view.dispatch({
            changes,
            effects: slotChange.of({ id, range: null }),
            annotations: isolateHistory.of('full'),
            userEvent: 'input.paste',
            ...(caretWaits ? { selection: { anchor: caret }, scrollIntoView: true } : {})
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

/** A textblock's content between two offsets, a line break as `\n` and any other node as one character. */
const lineText = (block: ProseNode, from: number, to: number): string =>
  block.textBetween(from, to, undefined, (leaf) => (leaf.type.name === 'hardbreak' ? '\n' : '\uFFFC'))

/** `state`'s transaction that puts `links` in place of `at`: as their source in a code block, which holds only
 *  text; in a paragraph of their own between two blocks. */
export function insertLinks(state: ProseState, at: TextRange, links: readonly AssetLink[]): ProseState['tr'] {
  const { schema, tr } = state
  const [$from, $to] = [state.doc.resolve(at.from), state.doc.resolve(at.to)]
  const { parent } = $from
  if (parent.type.spec.code) return tr.insertText(assetsMarkdown(links), at.from, at.to)
  const nodes = linkNodes(schema, links)
  if (!parent.inlineContent) return tr.replaceWith(at.from, at.to, schema.nodes.paragraph.create(null, nodes))
  let inTable = false
  for (let depth = $from.depth; depth > 0; depth--) inTable ||= $from.node(depth).type.name === 'table'
  const [after] = lineText($to.parent, $to.parentOffset, $to.parent.content.size).split('\n')
  if (inTable || !$to.parent.inlineContent || after.trim() === '') return tr.replaceWith(at.from, at.to, nodes)
  if (parent.type.name === 'heading') {
    if (at.to > at.from) tr.delete(at.from, at.to)
    return tr.insert(tr.mapping.map($to.after()), schema.nodes.paragraph.create(null, nodes))
  }
  const before = lineText(parent, 0, $from.parentOffset).split('\n').at(-1)!
  const lineBreak = (): ProseNode => schema.nodes.hardbreak.create({ isInline: true })
  const own = [...(before.trim() === '' ? [] : [lineBreak()]), ...nodes, lineBreak()]
  const spaceBefore = before.length - before.trimEnd().length
  return tr.replaceWith(at.from - spaceBefore, at.to + after.length - after.trimStart().length, own)
}

/** `state`'s transaction that writes new targets into its images; null when none has one of them. */
export function relinkImages(state: ProseState, relinks: Relinks): ProseState['tr'] | null {
  // A node holds its target without the source's escapes.
  const plain = new Map(Object.entries(relinks).map(([target, next]) => [target.replace(/\\([!-/:-@[-`{-~])/g, '$1'), next]))
  const { tr } = state
  state.doc.descendants((node, pos) => {
    const next = node.type.name === 'image' ? plain.get(String(node.attrs.src)) : undefined
    if (next !== undefined) tr.setNodeAttribute(pos, 'src', next)
  })
  return tr.docChanged ? tr : null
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
    relink: (relinks, undoable) => {
      if (undoable) view.dispatch(closeHistory(view.state.tr))
      const tr = relinkImages(view.state, relinks)
      if (!tr) return
      view.dispatch(undoable ? closeHistory(tr) : tr.setMeta('addToHistory', false))
      if (undoable) view.dispatch(closeHistory(view.state.tr))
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
