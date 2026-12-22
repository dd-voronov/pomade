// Pomade — T-387 (E-057): the comments the user writes on a document and sends to an agent session. The
// types of a review (kept by main/comments-store.ts, one file per review), the pure steps on it, and
// `commentsMessage`, the one place that writes the text an agent gets.
//
// A quote and a section are the document's own words, so they are untrusted and end up in an agent's
// prompt: they go through the page quote's cleaning, and every quoted line starts with `> `, so no line of
// them can pass for the user's.

import { cappedText, pageQuote, type QuoteSource } from './page-quote'

/** What a review is of: a file (workspace-relative path, or absolute outside the workspace), or a page by
 *  its address without query and hash. */
export type ReviewSubject = { kind: 'file'; path: string } | { kind: 'page'; address: string }

/** Where a commented text is in its document: the text itself and what stands around it, so the place is
 *  found again in any view and after a change made elsewhere (`locateText`). `in: 'text'` — the
 *  document's words without markup, which every view can produce; `'source'` — the file's characters, for
 *  what has no such words (code, frontmatter, a bare link target). */
export interface TextAnchor {
  kind: 'text'
  in: 'text' | 'source'
  /** The text, up to `ANCHOR_TEXT_MAX`. */
  text: string
  /** Its whole length. */
  length: number
  before: string
  after: string
  /** Its place in the document, 0 to 1: tells equal passages apart. */
  at: number
}

/** What a comment hangs on. */
export type CommentAnchor = TextAnchor

/** One thing the user said under a comment; `sentAt` null = not sent yet. */
export interface CommentMessage {
  text: string
  sentAt: number | null
}

export interface DocComment {
  /** The comment's number in the review: never changes, never given to another one. */
  n: number
  anchor: CommentAnchor
  /** The commented words, as shown and sent. Follows the document until the comment is sent. */
  quote: string
  /** The nearest heading at or above them. */
  section: string | null
  messages: CommentMessage[]
  resolved: boolean
}

export interface Review {
  subject: ReviewSubject
  /** The highest number given so far. */
  lastNumber: number
  comments: DocComment[]
  /** The overall note, not sent yet. */
  note: string
}

/** A rename or move Pomade made: the reviews of `from`, and of everything under it, are `to`'s now. */
export interface ReviewsMoved {
  from: string
  to: string
}

export const ANCHOR_TEXT_MAX = 4000
export const ANCHOR_CONTEXT = 40
/** The quote of one comment in the message; the page quote's own limit is for one quote alone. */
export const COMMENT_QUOTE_MAX = 2000

/** Names a review: one per subject. */
export const subjectKey = (s: ReviewSubject): string => (s.kind === 'file' ? `path:${s.path}` : `page:${s.address}`)

export const emptyReview = (subject: ReviewSubject): Review => ({ subject, lastNumber: 0, comments: [], note: '' })

/** Nothing to keep: its file is deleted. */
export const isEmptyReview = (r: Review): boolean => r.comments.length === 0 && r.note.trim() === ''

export const isUnsent = (c: DocComment): boolean => c.messages.some((m) => m.sentAt === null)

export const openComments = (r: Review): DocComment[] => r.comments.filter((c) => !c.resolved)

/** The comments the next Send takes. */
export const unsentComments = (r: Review): DocComment[] => openComments(r).filter(isUnsent)

/** The subject after the move, or null when the move does not touch it. */
export function movedSubject(subject: ReviewSubject, { from, to }: ReviewsMoved): ReviewSubject | null {
  if (subject.kind !== 'file') return null
  if (subject.path === from) return { kind: 'file', path: to }
  return subject.path.startsWith(`${from}/`) ? { kind: 'file', path: to + subject.path.slice(from.length) } : null
}

export function addComment(r: Review, what: Pick<DocComment, 'anchor' | 'quote' | 'section'>, text: string): Review {
  const n = r.lastNumber + 1
  const comment: DocComment = { n, ...what, messages: [{ text, sentAt: null }], resolved: false }
  return { ...r, lastNumber: n, comments: [...r.comments, comment] }
}

const change = (r: Review, n: number, f: (c: DocComment) => DocComment): Review => ({
  ...r,
  comments: r.comments.map((c) => (c.n === n ? f(c) : c))
})

/** Put `text` in place of the comment's message that is not sent yet. */
export function editComment(r: Review, n: number, text: string): Review {
  return change(r, n, (c) => ({ ...c, messages: c.messages.map((m) => (m.sentAt === null ? { ...m, text } : m)) }))
}

export function removeComment(r: Review, n: number): Review {
  return { ...r, comments: r.comments.filter((c) => c.n !== n) }
}

/** The document changed around comment `n`. The words of a sent comment stay as they were sent. */
export function followText(r: Review, n: number, now: Pick<DocComment, 'anchor' | 'quote' | 'section'>): Review {
  return change(r, n, (c) => (c.messages.some((m) => m.sentAt !== null) ? { ...c, anchor: now.anchor } : { ...c, ...now }))
}

/** A send got through: the messages of the comments `ns` are sent, and so is `note`. */
export function markSent(r: Review, ns: readonly number[], note: string, at: number): Review {
  return {
    ...r,
    note: r.note === note ? '' : r.note,
    comments: r.comments.map((c) =>
      ns.includes(c.n) ? { ...c, messages: c.messages.map((m) => (m.sentAt === null ? { ...m, sentAt: at } : m)) } : c
    )
  }
}

/** The text an agent gets: the file's path or the page's address, the unsent words of the comments `ns`
 *  with their number, section and quote, then the overall note. `unsaved`: the document has edits the file
 *  on disk does not. */
export function commentsMessage(r: Review, ns: readonly number[], unsaved: boolean): string {
  const source: QuoteSource = r.subject.kind === 'file' ? { ...r.subject, unsaved } : r.subject
  const about = r.subject.kind === 'file' ? r.subject.path : r.subject.address
  const parts = [
    `Comments on ${about.replace(/\s+/g, ' ')}${unsaved ? ' (with unsaved edits, not in the file on disk yet)' : ''}`
  ]
  for (const c of r.comments) {
    if (!ns.includes(c.n)) continue
    const quote = pageQuote({ text: c.quote, heading: c.section ?? '' }, source)
    const text = quote ? cappedText(quote.text, COMMENT_QUOTE_MAX).trimEnd() : ''
    const cut = quote !== null && (quote.cut || text.length < quote.text.length)
    const said = c.messages.filter((m) => m.sentAt === null).map((m) => m.text.trim())
    parts.push(
      [
        quote?.heading ? `${c.n}. Section: ${quote.heading}` : `${c.n}. Quote:`,
        ...(text ? text.split('\n').map((line) => (line ? `> ${line}` : '>')) : []),
        ...(cut ? [`(The quote is cut at ${COMMENT_QUOTE_MAX.toLocaleString('en-US')} characters.)`] : []),
        `Comment: ${said.join('\n')}`
      ].join('\n')
    )
  }
  if (r.note.trim()) parts.push(`Overall note: ${r.note.trim()}`)
  return parts.join('\n\n')
}

// ── Finding a commented text again ──────────────────────────────────────────────────────────────

/** Line breaks, tabs and no-break spaces differ between the views of one text. Keeps every index. */
const evenSpaces = (text: string): string => text.replace(/\s/g, ' ')

/** Fewer equal characters than this, the text and what stands around it together, name no place. */
const EVIDENCE_MIN = 16

export function describeText(text: string, from: number, to: number, where: TextAnchor['in']): TextAnchor {
  return {
    kind: 'text',
    in: where,
    text: text.slice(from, Math.min(to, from + ANCHOR_TEXT_MAX)),
    length: to - from,
    before: text.slice(Math.max(0, from - ANCHOR_CONTEXT), from),
    after: text.slice(to, to + ANCHOR_CONTEXT),
    at: from / Math.max(1, text.length)
  }
}

function sharedEnd(a: string, b: string): number {
  let i = 0
  while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++
  return i
}

function sharedStart(a: string, b: string): number {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return i
}

/** Where the anchor's text stands in `text`; null when it is not there. Of several equal passages: the one
 *  with the most equal characters around it, then the nearest to where it was. A short text counts only with
 *  something around it that is still the same: any other "the" is not the commented one. */
export function locateText(text: string, anchor: TextAnchor): { from: number; to: number } | null {
  const hay = evenSpaces(text)
  const needle = evenSpaces(anchor.text)
  if (!needle.trim()) return null
  const before = evenSpaces(anchor.before)
  const after = evenSpaces(anchor.after)
  let best: { from: number; score: number; far: number } | null = null
  for (let from = hay.indexOf(needle); from !== -1; from = hay.indexOf(needle, from + 1)) {
    const to = from + anchor.length
    const score = sharedEnd(hay.slice(Math.max(0, from - before.length), from), before) + sharedStart(hay.slice(to, to + after.length), after)
    if (needle.length + score < EVIDENCE_MIN && score < before.length + after.length) continue
    const far = Math.abs(from - anchor.at * hay.length)
    if (!best || score > best.score || (score === best.score && far < best.far)) best = { from, score, far }
  }
  return best && { from: best.from, to: Math.min(text.length, best.from + anchor.length) }
}
