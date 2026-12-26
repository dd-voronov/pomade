// Pomade — E-060: a link becomes a block and a block a link, in Live's source. Only the characters that differ
// are written.

import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'

import { linkLabel } from '@shared/assets'

import type { TextRange } from '../comment-text'
import { targetName, type BlockLink } from './block-link'
import { IMAGE, lineStartEscape, ownLineBreaks } from './own-line'

export interface TextChange extends TextRange {
  insert: string
}

/** The source a block for the link at `link` takes the place of; null where a block cannot show, as in a
 *  table or a heading. A path that is all of a code span takes the span with it. */
export function blockPlace(state: EditorState, link: TextRange): TextRange | null {
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(link.from, 1)
  while (node && (node.from > link.from || node.to < link.to)) node = node.parent
  let place = link
  if (node?.name === 'Link') {
    if (node.from !== link.from || node.to !== link.to) return null
    node = node.parent
  } else if (node?.name === 'InlineCode' || node?.name === 'Autolink') {
    const inside = state.sliceDoc(node.from, node.to).replace(/^(?:`+|<)|(?:`+|>)$/g, '')
    if (inside.trim() !== state.sliceDoc(link.from, link.to)) return null
    place = { from: node.from, to: node.to }
    node = node.parent
  }
  return node?.name === 'Paragraph' || node?.name === 'Task' ? place : null
}

/** The link's source as an image. `target` is where its target is written, null for a bare path. */
function imageSource(state: EditorState, place: TextRange, target: TextRange | null, link: BlockLink): string {
  if (!target) return `![${linkLabel(link.name)}](${link.target})`
  const head = state.sliceDoc(place.from, target.from)
  return `!${head.startsWith('[]') ? `[${linkLabel(link.name)}]${head.slice(2)}` : head}${link.target}${state.sliceDoc(target.to, place.to)}`
}

/** The change that puts the block in `place`, on a line of its own when text follows. */
export function toBlock(state: EditorState, place: TextRange, target: TextRange | null, link: BlockLink): TextChange {
  const line = state.doc.lineAt(place.from)
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(place.from, 1)
  while (node && node.name !== 'Paragraph' && node.name !== 'Task') node = node.parent
  const lead = line.text.length - line.text.replace(/^[\s>]*/, '').length
  const start = Math.max(node?.from ?? 0, line.from + (node && node.from >= line.from ? 0 : lead))
  const before = state.sliceDoc(start, place.from).replace(/^\[[ xX]\]\s/, '')
  const after = state.sliceDoc(place.to, line.to)
  const breaks = ownLineBreaks(before, after.replace(/!\[[^\]]*\]\([^)]*\)/g, IMAGE).replace(/\\$/, ''))
  // The new lines stay in the list item and in the quote.
  const newLine = `\n${state.sliceDoc(line.from, start).replace(/[^\s>]/g, ' ')}`
  let { from, to } = place
  let insert = imageSource(state, place, target, link)
  if (breaks.before) {
    from -= before.length - before.trimEnd().length
    insert = newLine + insert
  }
  if (breaks.after) {
    const rest = after.trimStart()
    const escape = lineStartEscape(rest)
    to += after.length - rest.length + Math.max(0, escape)
    insert += newLine + (escape < 0 ? '' : `${rest.slice(0, escape)}\\`)
  }
  return { from, to, insert }
}

/** The change that makes the image `image` a link; null for one that is itself in a link. */
export function toLink(state: EditorState, image: SyntaxNode, target: string): TextChange | null {
  for (let up = image.parent; up; up = up.parent) if (up.name === 'Link') return null
  const { from } = image
  const bare = state.sliceDoc(from, from + 4) === '![]('
  return bare ? { from, to: from + 3, insert: `[${linkLabel(targetName(target))}]` } : { from, to: from + 1, insert: '' }
}
