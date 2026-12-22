// Pomade — T-387 (E-057): a document as the words its views have in common, with the way back to each
// engine's positions, so a comment made in one view is found in the others. CodeMirror's positions are
// source offsets, ProseMirror's its own; both read as the same blocks of text without markup, a line break
// between two blocks and a space for a hard break (caret-anchor.ts has the reasons).

import type { Node as ProseNode } from '@milkdown/kit/prose/model'

import { describeText, holdsWords, locateText, sameWords, type CommentAnchor, type DocComment } from '@shared/doc-comments'
import { bodyStartOffset, sourceBlocks, type SourceBlock } from './caret-anchor'
import { findOnPage, pageAnchorAt, pageWordsIn } from './html-words'

export interface TextRange {
  from: number
  to: number
}

export interface DocText {
  text: string
  /** The engine position of each character of `text`, never falling. */
  at: Int32Array
  /** In document order, by engine position. */
  headings: { at: number; text: string }[]
  /** The source, for what `text` leaves out; its offsets are the engine's positions. */
  source: string | null
}

/** The first index whose position is `pos` or later. */
function indexAt(at: Int32Array, pos: number): number {
  let lo = 0
  let hi = at.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (at[mid] < pos) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** A text that is all words: a file that is not markdown. */
export function plainDocText(source: string): DocText {
  const at = new Int32Array(source.length)
  for (let i = 0; i < at.length; i++) at[i] = i
  return { text: source, at, headings: [], source: null }
}

/** Where each character of a block's text stands in the source. A run of text is the source as it is,
 *  except for escapes (`\*`), entities (`&amp;`) and the indent of continued lines, which are stepped over. */
function placeBlock(source: string, offset: number, block: SourceBlock, put: (char: string, pos: number) => void): void {
  const end = offset + block.to
  let next = offset + block.from
  let seg = 0
  for (let i = 0; i < block.plain.length; i++) {
    while (seg < block.segments.length && block.segments[seg].plainFrom <= i) {
      if (block.segments[seg].plainFrom === i) next = Math.max(next, offset + block.segments[seg].srcFrom)
      seg++
    }
    const char = block.plain[i]
    const same = (pos: number): boolean => source[pos] === char || (/\s/.test(char) && /\s/.test(source[pos] ?? ''))
    if (!same(next)) {
      const entity = source[next] === '&' ? /^&[^;\s]{1,31};/.exec(source.slice(next, next + 34)) : null
      if (entity) {
        put(char, next)
        next += entity[0].length
        continue
      }
      let found = next
      while (found < end && !same(found)) found++
      if (found >= end) {
        put(char, Math.min(next, Math.max(offset + block.from, end - 1)))
        continue
      }
      next = found
    }
    put(char, next)
    next++
  }
}

export function markdownDocText(source: string): DocText {
  const offset = bodyStartOffset(source)
  let text = ''
  const at: number[] = []
  const headings: DocText['headings'] = []
  for (const block of sourceBlocks(source.slice(offset))) {
    if (block.heading) headings.push({ at: offset + block.from, text: block.plain })
    if (!block.plain) continue
    placeBlock(source, offset, block, (char, pos) => {
      text += char
      at.push(pos)
    })
    text += '\n'
    at.push(offset + block.to)
  }
  return { text, at: Int32Array.from(at), headings, source }
}

export function proseDocText(doc: ProseNode): DocText {
  let text = ''
  const at: number[] = []
  const headings: DocText['headings'] = []
  doc.descendants((block, blockPos) => {
    if (!block.isTextblock) return true
    const start = text.length
    block.descendants((node, pos) => {
      const from = blockPos + 1 + pos
      if (node.isText) {
        const words = node.text ?? ''
        for (let i = 0; i < words.length; i++) at.push(from + i)
        text += words
      } else if (node.type.name === 'hardbreak') {
        text += ' '
        at.push(from)
      }
      return true
    })
    if (block.type.name === 'heading') headings.push({ at: blockPos, text: text.slice(start) })
    if (text.length > start) {
      text += '\n'
      at.push(blockPos + 1 + block.content.size)
    }
    return false
  })
  return { text, at: Int32Array.from(at), headings, source: null }
}

/** The range without the blanks at its ends; null when it holds nothing else. */
function trimmed(text: string, from: number, to: number): TextRange | null {
  const words = text.slice(from, to)
  if (!words.trim()) return null
  return { from: from + words.length - words.trimStart().length, to: to - (words.length - words.trimEnd().length) }
}

/** What a comment on `range` hangs on and quotes; null when there is nothing to see in it. */
export function describeRange(doc: DocText, range: TextRange): Pick<DocComment, 'anchor' | 'quote' | 'section'> | null {
  const section = doc.headings.filter((h) => h.at <= range.from).at(-1)?.text.trim() || null
  const words = trimmed(doc.text, indexAt(doc.at, range.from), indexAt(doc.at, range.to))
  if (words) {
    return { anchor: describeText(doc.text, words.from, words.to, 'text'), quote: doc.text.slice(words.from, words.to), section }
  }
  const source = doc.source === null ? null : trimmed(doc.source, range.from, range.to)
  if (!source || doc.source === null) return null
  return { anchor: describeText(doc.source, source.from, source.to, 'source'), quote: doc.source.slice(source.from, source.to), section }
}

/** Where the anchor's text stands in this view; null when it is not there. */
export function locateAnchor(doc: DocText, anchor: CommentAnchor): TextRange | null {
  // Made on the page of an html file: this is its source.
  if (anchor.kind === 'page') return findOnPage(doc.text, anchor.anchor)
  if (anchor.in === 'source') return doc.source === null ? null : locateText(doc.source, anchor)
  const found = locateText(doc.text, anchor)
  return found && found.to > found.from ? { from: doc.at[found.from], to: doc.at[found.to - 1] + 1 } : null
}

/** Whether the text of comment `c`, marked at `range` or nowhere, is known not to be here as it was quoted.
 *  False when this view cannot tell: it does not show the source the quote is from, or what a page shows. */
export function quoteIsGone(doc: DocText, c: DocComment, range: TextRange | undefined): boolean {
  if (c.anchor.kind === 'page') {
    const words = range && findOnPage(doc.text, c.anchor.anchor)
    return range !== undefined && (words?.from !== range.from || words.to !== range.to)
  }
  if (range) {
    const now = describeRange(doc, range)
    return now === null || !sameWords(now.quote, c.quote)
  }
  if (c.anchor.in === 'source' && doc.source === null) return false
  return !holdsWords(doc.text, c.quote) && !(doc.source !== null && holdsWords(doc.source, c.quote))
}

/** What `comment` hangs on and quotes after an edit left its mark on `range`; null when that is as before,
 *  or there is nothing to see in it. A comment made on an html file's page goes on quoting the page's words. */
export function describeAgain(
  doc: DocText,
  range: TextRange,
  comment: DocComment
): Pick<DocComment, 'anchor' | 'quote' | 'section'> | null {
  if (comment.anchor.kind !== 'page') {
    const what = describeRange(doc, range)
    return what && JSON.stringify(what.anchor) !== JSON.stringify(comment.anchor) ? what : null
  }
  const found = findOnPage(doc.text, comment.anchor.anchor)
  if (found?.from === range.from && found.to === range.to) return null
  const anchor = pageAnchorAt(doc.text, range)
  return anchor && { anchor: { kind: 'page', anchor }, quote: pageWordsIn(doc.text, range), section: comment.section }
}
