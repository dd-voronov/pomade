// Pomade — E-060: a link becomes a block and a block a link, in Rendered's document.

import { closeHistory } from '@milkdown/kit/prose/history'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import type { EditorState, Transaction } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'

import type { TextRange } from '../comment-text'
import { nodeTarget } from './asset-link'
import { targetName, type BlockLink } from './block-link'
import { IMAGE, ownLineBreaks } from './own-line'

/** Dispatch `tr` as an undo step of its own, never merged with typing before or after it. */
export function dispatchOwnStep(view: EditorView, tr: Transaction): void {
  view.dispatch(closeHistory(tr))
  view.dispatch(closeHistory(view.state.tr))
}

/** Whether a block can take the place of the link at `link`: in a paragraph outside tables, and in no markup but
 *  a code span the link is all of. */
export function takesBlock(doc: ProseNode, link: TextRange): boolean {
  const at = doc.resolve(link.from)
  if (at.parent.type.name !== 'paragraph' || link.to > at.end()) return false
  for (let depth = at.depth; depth > 0; depth--) if (at.node(depth).type.name === 'table') return false
  let takes = true
  at.parent.forEach((child, offset) => {
    const from = at.start() + offset
    const to = from + child.nodeSize
    if (to <= link.from || from >= link.to) return
    const code = from === link.from && to === link.to
    if (!child.isText || !child.marks.every(({ type }) => type.name === 'link' || (type.name === 'inlineCode' && code))) {
      takes = false
    }
  })
  return takes
}

/** The transaction that puts the block in the link's place, on a line of its own when text follows. `label` is
 *  the link's text, empty for the file's name. */
export function toBlock(state: EditorState, link: TextRange, label: string, { target, name }: BlockLink): Transaction {
  const { image, hardbreak } = state.schema.nodes
  const at = state.doc.resolve(link.from)
  // The line's text on both sides, a character to a position.
  let before = ''
  let after = ''
  let ended = false
  at.parent.forEach((child, offset) => {
    const from = at.start() + offset
    const isBreak = child.type.name === 'hardbreak'
    const text = child.isText ? child.text! : child.type.name === 'image' ? IMAGE : '?'.repeat(child.nodeSize)
    if (from < link.from) before = isBreak ? '' : before + text.slice(0, link.from - from)
    if (from + child.nodeSize > link.to && !ended) {
      if (isBreak) ended = true
      else after += text.slice(Math.max(0, link.to - from))
    }
  })
  const breaks = ownLineBreaks(before, after)
  const newLine = (): ProseNode => hardbreak.create({ isInline: true })
  const linked = state.schema.marks.link.isInSet(state.doc.nodeAt(link.from)?.marks ?? [])
  const title = (linked?.attrs.title as string | null | undefined) ?? ''
  const block = image.create({ src: nodeTarget(target), alt: label || name, title })
  return state.tr.replaceWith(
    link.from - (breaks.before ? before.length - before.trimEnd().length : 0),
    link.to + (breaks.after ? after.length - after.trimStart().length : 0),
    [...(breaks.before ? [newLine()] : []), block, ...(breaks.after ? [newLine()] : [])]
  )
}

/** The transaction that makes the image at `pos` a link; null for one that is itself in a link. */
export function toLink(state: EditorState, pos: number): Transaction | null {
  const node = state.doc.nodeAt(pos)
  const { link } = state.schema.marks
  if (node?.type.name !== 'image' || link.isInSet(node.marks)) return null
  const { src, alt, title } = node.attrs as { src: string; alt: string; title: string }
  const text = state.schema.text(alt.trim() || targetName(src), [...node.marks, link.create({ href: src, title: title || null })])
  return state.tr.replaceWith(pos, pos + 1, text)
}
