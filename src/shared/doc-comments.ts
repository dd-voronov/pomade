// Pomade — T-387 (E-057): the comments the user writes on a document and sends to an agent session. The
// types of a review (kept by main/comments-store.ts, one file per review), the pure steps on it, and
// `commentsMessage`, the one place that writes the text an agent gets.
//
// A quote, a section, and the path and label of a block are the document's own words, so they are untrusted
// and end up in an agent's prompt: they go through the page quote's cleaning, and every quoted line starts
// with `> `, so no line of them can pass for the user's.

import type { PageAnchor, PagePick } from 'pomade-kit/page-comments'

import { cappedText, oneLine, pageQuote, type QuoteSource } from './page-quote'

/** What a review is of: a file (workspace-relative path, or absolute outside the workspace), or a page by
 *  its address without query and hash. */
export type ReviewSubject = { kind: 'file'; path: string } | { kind: 'page'; address: string }

/** "Finish and close session": the tab closes this long after the end of the turn that answers. */
export const SESSION_CLOSE_DELAY_MS = 60_000

/** Where a commented text is in its document: the text itself and what stands around it, so the place is
 *  found again in any view and after a change made elsewhere (`locateText`). `in: 'text'` — the
 *  document's words without markup, which every view can produce; `'source'` — the file's characters, for
 *  what has no such words (frontmatter, a link's target). */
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

/** A place on a rendered html page, as the kit's page script gave it and takes it back. It comes out of a
 *  file: `readPageAnchor` checks it before it goes to a page. */
export interface PagePlace {
  kind: 'page'
  anchor: PageAnchor
}

/** A block of a page: a part that a person means as one thing. */
export interface PagePart {
  /** A CSS path that leads to it alone. The page's words. */
  path: string
  /** What it is, in the kit's words: "section", "chart". */
  role: string
  /** Its heading or label, else its first words; '' for none. The page's words. */
  label: string
}

/** What was picked in comment mode: a block, or an area with the blocks in it. `shot`: the id of the area's
 *  screenshot, a file only main finds (main/comments-store.ts); null without one. */
export type Picked = ({ kind: 'block' } & PagePart) | { kind: 'area'; blocks: PagePart[]; shot: string | null }

/** What a comment hangs on. */
export type CommentAnchor = TextAnchor | PagePlace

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
  /** A comment made in comment mode: `quote` is then the block's text, '' for an area. */
  picked?: Picked
  messages: CommentMessage[]
  resolved: boolean
  /** The session knows that it is resolved: no message names it again. */
  resolvedTold?: boolean
}

/** The session the review's comments went to last. */
export interface ReviewSession {
  tabId: string
  /** null = not known yet. */
  sessionId: string | null
  /** It was started from these comments ("New session"). */
  startedHere: boolean
}

export interface Review {
  subject: ReviewSubject
  /** The highest number given so far. */
  lastNumber: number
  comments: DocComment[]
  /** The overall note, not sent yet. */
  note: string
  /** How many sends got through. */
  rounds: number
  /** Set when a send got through; null before the first. */
  session: ReviewSession | null
}

/** What one send takes, fixed at the press of Send: what is written while it is on its way or waits stays
 *  unsent. */
export interface Take {
  /** The comments with words that go. */
  ns: number[]
  /** For each of `ns`, how many of its messages, sent ones included, there were. */
  counts: number[]
  /** The resolved comments the message names. */
  resolved: number[]
  note: string
}

/** What a document's tab has chosen to send its comments to: a new session of an agent, or a session, which
 *  is in the tab `tabId`, or in none when that tab is gone. Kept on the document's tab. */
export type SessionChoice =
  | { kind: 'new'; agentId: string }
  | { kind: 'session'; tabId: string | null; sessionId: string | null; agentId: string; title: string; cwd: string | null }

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

export const emptyReview = (subject: ReviewSubject): Review => ({ subject, lastNumber: 0, comments: [], note: '', rounds: 0, session: null })

/** Nothing to keep: its file is deleted. */
export const isEmptyReview = (r: Review): boolean => r.comments.length === 0 && r.note.trim() === ''

export const isUnsent = (c: DocComment): boolean => c.messages.some((m) => m.sentAt === null)

export const openComments = (r: Review): DocComment[] => r.comments.filter((c) => !c.resolved)

/** The comments the next Send takes. */
export const unsentComments = (r: Review): DocComment[] => openComments(r).filter(isUnsent)

/** At least one of its messages has gone to a session. */
export const wasSent = (c: DocComment): boolean => c.messages.some((m) => m.sentAt !== null)

/** Every comment is resolved and nothing is left to send: the review can be finished. */
export const isFinishable = (r: Review): boolean => r.comments.length > 0 && openComments(r).length === 0 && !r.note.trim()

/** What a send takes now. */
export function takeOf(r: Review): Take {
  const going = unsentComments(r)
  return {
    ns: going.map((c) => c.n),
    counts: going.map((c) => c.messages.length),
    resolved: r.comments.filter((c) => c.resolved && !c.resolvedTold).map((c) => c.n),
    note: r.note
  }
}

/** The subject after the move, or null when the move does not touch it. */
export function movedSubject(subject: ReviewSubject, { from, to }: ReviewsMoved): ReviewSubject | null {
  if (subject.kind !== 'file') return null
  if (subject.path === from) return { kind: 'file', path: to }
  return subject.path.startsWith(`${from}/`) ? { kind: 'file', path: to + subject.path.slice(from.length) } : null
}

export function addComment(r: Review, what: Pick<DocComment, 'anchor' | 'quote' | 'section' | 'picked'>, text: string): Review {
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

/** The screenshot of comment `n`'s area is taken. */
export function attachShot(r: Review, n: number, shot: string): Review {
  return change(r, n, (c) => (c.picked?.kind === 'area' ? { ...c, picked: { ...c.picked, shot } } : c))
}

/** The ids of the screenshots of these comments. */
export const shotsOf = (comments: readonly DocComment[]): string[] =>
  comments.flatMap((c) => (c.picked?.kind === 'area' && c.picked.shot !== null ? [c.picked.shot] : []))

export function removeComment(r: Review, n: number): Review {
  return { ...r, comments: r.comments.filter((c) => c.n !== n) }
}

/** The document changed around comment `n`. The words of a sent comment stay as they were sent. */
export function followText(r: Review, n: number, now: Pick<DocComment, 'anchor' | 'quote' | 'section'>): Review {
  return change(r, n, (c) => (c.messages.some((m) => m.sentAt !== null) ? { ...c, anchor: now.anchor } : { ...c, ...now }))
}

/** Reply to a sent comment; goes with the next Send. */
export function addReply(r: Review, n: number, text: string): Review {
  return change(r, n, (c) => ({ ...c, messages: [...c.messages, { text, sentAt: null }] }))
}

/** Take back the last reply of comment `n`, unless it is one of the first `keep` messages (on their way). */
export function removeReply(r: Review, n: number, keep = 0): Review {
  return change(r, n, (c) =>
    c.messages.length > keep && c.messages.at(-1)?.sentAt === null ? { ...c, messages: c.messages.slice(0, -1) } : c
  )
}

/** Resolve a sent comment; a reply that has not gone is dropped. */
export function resolveComment(r: Review, n: number): Review {
  return change(r, n, (c) => ({ ...c, messages: c.messages.filter((m) => m.sentAt !== null), resolved: true }))
}

export function reopenComment(r: Review, n: number): Review {
  return change(r, n, (c) => ({ ...c, resolved: false }))
}

/** A send got through: exactly what it took is sent. */
export function markSent(r: Review, take: Take, at: number): Review {
  return {
    ...r,
    rounds: r.rounds + 1,
    note: r.note === take.note ? '' : r.note,
    comments: r.comments.map((c) => {
      const i = take.ns.indexOf(c.n)
      if (i < 0) return c.resolved && take.resolved.includes(c.n) ? { ...c, resolvedTold: true } : c
      const messages = c.messages.map((m, k) => (m.sentAt === null && k < take.counts[i] ? { ...m, sentAt: at } : m))
      return { ...c, messages, resolvedTold: false }
    })
  }
}

/** The session was told that the review is finished. Only the comments that were resolved then go: one
 *  opened again or written meanwhile stays. */
export function finishReview(r: Review, resolved: readonly number[]): Review {
  const comments = r.comments.filter((c) => !(c.resolved && resolved.includes(c.n)))
  return comments.length === 0 ? { ...emptyReview(r.subject), note: r.note } : { ...r, comments }
}

const LABEL_MAX = 200
const PATH_MAX = 1000

const cleanPart = ({ path, role, label }: PagePart): PagePart => ({
  path: cappedText(oneLine(path), PATH_MAX),
  role: oneLine(role),
  label: cappedText(oneLine(label), LABEL_MAX)
})

/** What a comment on `pick` quotes and names, cleaned. */
export function describePick(pick: PagePick): Pick<DocComment, 'quote' | 'section'> & { picked: Picked } {
  if (pick.kind === 'area') return { quote: '', section: null, picked: { kind: 'area', blocks: pick.blocks.map(cleanPart), shot: null } }
  const quote = pageQuote({ text: pick.text, heading: '' }, { kind: 'page', address: pick.address })?.text ?? ''
  return { quote, section: null, picked: { kind: 'block', ...cleanPart(pick) } }
}

const partName = ({ role, label }: PagePart): string => (label ? `${role} "${label}"` : role)

/** What was picked, in a few words: `section "What it costs"`, `Area with 2 blocks`. */
export function pickedName(picked: Picked): string {
  if (picked.kind === 'block') return partName(picked)
  const { length } = picked.blocks
  return length === 0 ? 'Area' : `Area with ${length} ${length === 1 ? 'block' : 'blocks'}`
}

/** An area in the message: its blocks, a quoted line each, and the path of its screenshot. */
function areaLines(area: Picked & { kind: 'area' }, shots: Readonly<Record<string, string>>): string[] {
  const lines: string[] = []
  let length = 0
  for (const part of area.blocks.map(cleanPart)) {
    const line = `> ${part.path}, ${partName(part)}`
    length += line.length
    if (length > COMMENT_QUOTE_MAX && lines.length > 0) break
    lines.push(line)
  }
  const more = area.blocks.length - lines.length
  const shot = area.shot === null ? undefined : shots[area.shot]
  return [
    ...lines,
    ...(more > 0 ? [`(And ${more} more.)`] : []),
    shot ? `Screenshot: ${shot}` : '(There is no screenshot: it could not be taken.)'
  ]
}

/** What a review is about, on one line. */
const aboutOf = (r: Review): string => (r.subject.kind === 'file' ? r.subject.path : r.subject.address).replace(/\s+/g, ' ')

/** The text that ends a review. */
export const finishMessage = (r: Review): string => `Review of ${aboutOf(r)} is finished. No more comments from me.`

/** The first words on a comment, after its number. */
function headOf({ picked }: DocComment, section: string | null): string {
  if (picked?.kind === 'block') {
    const part = cleanPart(picked)
    return `Block: ${part.path}, ${partName(part)}`
  }
  if (picked) return `${pickedName(picked)}${picked.blocks.length > 0 ? ':' : ''}`
  return section ? `Section: ${section}` : 'Quote:'
}

/** The text an agent gets for what a send takes: the file's path (the caller gives the full one) or the page's address and the round, the
 *  numbers resolved since the last message, the new words of each comment with its number, section, quote and
 *  earlier words, then the overall note. A block is named by its path in the html, an area by its blocks and its
 *  screenshot. `unsaved`: the document has edits the file on disk does not. `shots`: the path of each
 *  screenshot that is there, by its id. */
export function commentsMessage(r: Review, take: Take, unsaved: boolean, shots: Readonly<Record<string, string>> = {}): string {
  const source: QuoteSource = r.subject.kind === 'file' ? { ...r.subject, unsaved } : r.subject
  const round = r.rounds > 0 ? `, round ${r.rounds + 1}` : ''
  const head = `Comments on ${aboutOf(r)}${round}${unsaved ? ' (with unsaved edits, not in the file on disk yet)' : ''}`
  const resolved = r.comments.filter((c) => c.resolved && take.resolved.includes(c.n)).map((c) => c.n)
  const parts = [resolved.length > 0 ? `${head}\nResolved: ${resolved.join(', ')}` : head]
  for (const c of r.comments) {
    const i = take.ns.indexOf(c.n)
    if (i < 0) continue
    const quote = pageQuote({ text: c.quote, heading: c.section ?? '' }, source)
    const text = quote ? cappedText(quote.text, COMMENT_QUOTE_MAX).trimEnd() : ''
    const cut = quote !== null && (quote.cut || text.length < quote.text.length)
    const said = c.messages.slice(0, take.counts[i]).filter((m) => m.sentAt === null).map((m) => m.text.trim())
    const before = c.messages.filter((m) => m.sentAt !== null).map((m) => `Before: ${m.text.trim()}`)
    parts.push(
      [
        `${c.n}. ${headOf(c, quote?.heading ?? null)}`,
        ...(text ? text.split('\n').map((line) => (line ? `> ${line}` : '>')) : []),
        ...(cut ? [`(The quote is cut at ${COMMENT_QUOTE_MAX.toLocaleString('en-US')} characters.)`] : []),
        ...(c.picked?.kind === 'area' ? areaLines(c.picked, shots) : []),
        ...before,
        `Comment: ${said.join('\n')}`
      ].join('\n')
    )
  }
  if (take.note.trim()) parts.push(`Overall note: ${take.note.trim()}`)
  return parts.join('\n\n')
}

// ── Finding a commented text again ──────────────────────────────────────────────────────────────

/** Line breaks, tabs and no-break spaces differ between the views of one text. Keeps every index. */
const evenSpaces = (text: string): string => text.replace(/\s/g, ' ')

/** The same words, whatever blanks a view puts between them. */
export const sameWords = (a: string, b: string): boolean => evenSpaces(a) === evenSpaces(b)
export const holdsWords = (text: string, words: string): boolean => evenSpaces(text).includes(evenSpaces(words))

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
