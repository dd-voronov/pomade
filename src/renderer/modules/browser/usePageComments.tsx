// Pomade — T-390 (E-057): the comments of the page in this browser tab. It joins the review (`useReviewView`)
// to the kit's script in the page, through `PageView`: the script says what is selected and which marks it
// found, and is told the marks to draw. Everything it says is the page's word: the text and the heading go
// through the page quote's cleaning, ids are looked up among the marks sent, and what belongs to another
// address than the one the tab shows is dropped (a single-page app changes it under the marks).
//
// Rendered and Raw of one html file share its review. A comment made in Raw hangs on the source; its place on
// the page is worked out from the Editor's text, which is what the page shows.

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  PAGE_MARKS_MAX,
  readPageAnchor,
  type PageAnchor,
  type PageMark,
  type PageMessage,
  type PageSelection,
  type SelectionPlace
} from 'pomade-kit/page-comments'

import { addComment, editComment, locateText, subjectKey, wasSent, type DocComment, type ReviewSubject } from '@shared/doc-comments'
import { commentedPage } from '@shared/page-comments'
import { pageQuote } from '@shared/page-quote'
import type { Id } from '@shared/types'
import { useToast } from '../../hooks/useToast'
import { CommentBox, CommentButton } from '../comments/CommentBox'
import { reviewEntry, updateReview } from '../comments/review-store'
import type { Spot } from '../comments/use-beside'
import { useCommentKey } from '../comments/use-comment-key'
import { unsentText, useReviewView } from '../comments/useReviewView'
import { plainDocText, quoteIsGone } from '../editor/comment-text'
import { docChannelOf, onDocChannels } from '../editor/doc-buffers'
import { useDocPanelStore } from '../editor/doc-panel-store'
import { pageAnchorAt } from '../editor/html-words'
import type { PageHandle } from './PageView'

/** A text the page does not show for this long has changed: a page draws itself bit by bit, and some fetch
 *  their text first. */
const LOST_MS = 1500

const DRAFT = 'draft'

type Box =
  | { kind: 'new'; spot: Spot; key: string; what: Pick<DocComment, 'quote' | 'section'>; anchor: PageAnchor }
  | { kind: 'edit'; spot: Spot; key: string; n: number; text: string }

export interface PageComments {
  /** The page takes comments. */
  available: boolean
  /** The open comments. */
  count: number
  open: boolean
  toggle: () => void
  /** Comment on the text selected on the page; null when there is none. */
  commentOnSelection: (() => void) | null
  /** For `PageView`: the script in the page says something. */
  onMessage: (message: PageMessage) => void
  /** Another document is on the page. */
  onLeft: () => void
  /** A menu opens over the page. */
  hideButton: () => void
  strip: React.ReactNode
  panel: React.ReactNode
  /** The floating button and the box. */
  overlay: React.ReactNode
}

/** The Editor's text of the tab's html file, live; null without one. */
function useEditorText(tabId: Id, on: boolean): string | null {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (!on) return setText(null)
    let off: (() => void) | null = null
    const read = (): void => {
      const channel = docChannelOf(tabId)
      setText(channel?.state().loaded ? channel.read() : null)
    }
    const follow = (): void => {
      off?.()
      off = docChannelOf(tabId)?.subscribe(read) ?? null
      read()
    }
    const offChannels = onDocChannels(follow)
    follow()
    return () => {
      offChannels()
      off?.()
    }
  }, [tabId, on])
  return text
}

/** Where a comment is on the page, as far as Pomade can tell; `gone`: the file no longer has its text as it was
 *  quoted. The page itself says so of a comment made on it. */
function placeOnPage(comment: DocComment, source: string | null): { anchor: PageAnchor | null; gone: boolean } {
  const { anchor } = comment
  if (anchor.kind === 'page') return { anchor: readPageAnchor(anchor.anchor), gone: false }
  if (source === null) return { anchor: null, gone: false }
  const range = locateText(source, anchor)
  const gone = quoteIsGone(plainDocText(source), comment, range ?? undefined)
  return { anchor: range && !(gone && wasSent(comment)) ? pageAnchorAt(source, range) : null, gone }
}

export function usePageComments(params: {
  projectId: Id
  tabId: Id
  /** The address the page is on, as Pomade shows it. */
  address: string
  /** The tab's path of the html file on the page; null on the web. */
  file: string | null
  /** The tab shows the page, not its Raw view. */
  shown: boolean
  /** The page is on screen. */
  visible: boolean
  page: RefObject<PageHandle | null>
}): PageComments {
  const { projectId, tabId, address, file, shown, visible, page } = params
  const toast = useToast()
  const at = useMemo(() => (shown ? commentedPage(address) : null), [address, shown])
  const subject = useMemo<ReviewSubject | null>(
    () => (at?.kind === 'file' ? (file === null ? null : { kind: 'file', path: file }) : at),
    [at, file]
  )
  const available = subject !== null
  /** What the script says of `said` is about the page the tab shows. */
  const isHere = (said: string): boolean => {
    const there = commentedPage(said)
    return at !== null && there !== null && subjectKey(there) === subjectKey(at)
  }
  const refocus = (): void => page.current?.focus()
  useEffect(() => () => useDocPanelStore.getState().hide(tabId), [tabId])

  const [box, setBox] = useState<Box | null>(null)
  const [selection, setSelection] = useState<PageSelection | null>(null)
  /** The button beside the selection was used or put away. */
  const [buttonOff, setButtonOff] = useState(false)
  /** The comments whose text the page has not shown for `LOST_MS`. */
  const [lost, setLost] = useState<ReadonlySet<number>>(new Set())
  const source = useEditorText(tabId, subject?.kind === 'file')

  const view = useReviewView({
    projectId,
    tabId,
    subject,
    emptyHint: 'Select text on the page to comment on it.',
    isChanged: (c) => lost.has(c.n) || placeOnPage(c, source).gone,
    reveal: (n) => page.current?.comments({ type: 'reveal', id: String(n) }),
    onEdit: (comment, card) => {
      if (subject) setBox({ kind: 'edit', spot: card, key: subjectKey(subject), n: comment.n, text: unsentText(comment) })
    },
    onClosed: refocus
  })
  const { key, review, comments, active, setActive } = view

  // ── The marks ──
  /** Counts the documents in which the script runs: each starts without marks. */
  const [scripts, setScripts] = useState(0)
  const draft = box?.kind === 'new' && box.key === key ? box.anchor : null
  const marks = useMemo(() => {
    const drawn = comments.flatMap((c): PageMark[] => {
      const { anchor } = placeOnPage(c, source)
      return anchor ? [{ id: String(c.n), anchor, look: c.n === active ? 'active' : 'comment' }] : []
    })
    if (draft) drawn.push({ id: DRAFT, anchor: draft, look: 'draft' })
    return JSON.stringify(drawn.slice(-PAGE_MARKS_MAX))
  }, [comments, active, draft, source])
  useEffect(() => {
    if (key !== null) page.current?.comments({ type: 'marks', marks: JSON.parse(marks) as PageMark[] })
  }, [marks, key, scripts, page])

  // ── The text that is gone ──
  const losing = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const forgetLosing = useCallback((n?: number): void => {
    for (const [m, timer] of losing.current) {
      if (n !== undefined && m !== n) continue
      clearTimeout(timer)
      losing.current.delete(m)
    }
  }, [])
  useEffect(
    () => () => {
      forgetLosing()
      setLost(new Set())
      setActive(null)
    },
    [key, forgetLosing, setActive]
  )
  const judge = (n: number, found: boolean): void => {
    // The words of a comment made in Raw may be markup: the file says whether they are gone.
    if (comments.find((c) => c.n === n)?.anchor.kind !== 'page') return
    if (found) {
      forgetLosing(n)
      setLost((l) => (l.has(n) ? new Set([...l].filter((m) => m !== n)) : l))
    } else if (!losing.current.has(n)) {
      const timer = setTimeout(() => {
        losing.current.delete(n)
        setLost((l) => new Set(l).add(n))
      }, LOST_MS)
      losing.current.set(n, timer)
    }
  }

  const onMessage = (message: PageMessage): void => {
    switch (message.type) {
      case 'ready':
        forgetLosing()
        setSelection(null)
        return setScripts((n) => n + 1)
      case 'selection':
        setButtonOff(false)
        return setSelection(message.selection)
      case 'moved':
        return setSelection((s) => s && { ...s, place: message.place })
      case 'marks':
        if (isHere(message.address)) for (const { id, found } of message.marks) judge(Number(id), found)
        return
      case 'click': {
        const n = Number(message.id)
        if (!comments.some((c) => c.n === n)) return
        setActive(n)
        view.show()
      }
    }
  }

  // ── The button beside the selection ──
  const selected = selection && isHere(selection.address) && review ? selection : null
  /** Where a place on the page is in Pomade's window: the page has its own zoom. */
  const spotOf = ({ box, view }: SelectionPlace): Spot | null => {
    const el = page.current?.bounds()
    if (!el || !box || view.width === 0) return null
    const zoom = el.width / view.width
    return { left: el.left + (box.x + box.width) * zoom, top: el.top + box.y * zoom, bottom: el.top + (box.y + box.height) * zoom }
  }
  const place = selected?.place
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `spotOf` reads the page's place on screen; the script reports every change of it
  const spot = useMemo(() => (place ? spotOf(place) : null), [place])
  const buttonAt = visible && !buttonOff && !box ? spot : null
  const showsButton = buttonAt !== null
  useEffect(() => {
    if (!showsButton) return
    const hide = (e: Event): void => {
      if (e.type === 'mousedown' && (e.target as Element).closest('[data-testid="comment-selection"]')) return
      setButtonOff(true)
    }
    window.addEventListener('mousedown', hide, true)
    window.addEventListener('keydown', hide, true)
    return () => {
      window.removeEventListener('mousedown', hide, true)
      window.removeEventListener('keydown', hide, true)
    }
  }, [showsButton])

  // ── Writing ──
  const commentOn = ({ text, heading, anchor, place, address }: PageSelection): void => {
    if (!subject) return
    setButtonOff(true)
    const quote = pageQuote({ text, heading }, subject.kind === 'file' ? { ...subject, unsaved: false } : { kind: 'page', address })
    if (!quote) return toast('There is no text in this selection to comment on.', 'info')
    // The selection may be out of sight: then the top of the page.
    const el = page.current?.bounds()
    const spot = spotOf(place) ?? (el && { left: el.left, top: el.top, bottom: el.top })
    if (spot) setBox({ kind: 'new', spot, key: subjectKey(subject), what: { quote: quote.text, section: quote.heading }, anchor })
  }
  const closeBox = (): void => {
    setBox(null)
    refocus()
  }
  /** To the review the box was opened for: the page may have gone on to another address since. */
  const saveBox = (text: string): void => {
    if (box?.kind === 'edit') updateReview(box.key, (r) => editComment(r, box.n, text))
    if (box?.kind === 'new') {
      updateReview(box.key, (r) => addComment(r, { ...box.what, anchor: { kind: 'page', anchor: box.anchor } }, text))
      page.current?.unselect()
      if (box.key === key) {
        setActive(reviewEntry(box.key)?.review.lastNumber ?? null)
        view.show()
      }
    }
    closeBox()
  }
  const toggle = (): void => {
    setButtonOff(true)
    view.toggle()
  }
  useCommentKey(visible && available, () => {
    if (box) return
    if (selected) commentOn(selected)
    else toggle()
  })

  return {
    available,
    count: comments.length,
    open: view.open,
    toggle,
    commentOnSelection: selected ? () => commentOn(selected) : null,
    onMessage,
    onLeft: () => {
      forgetLosing()
      setSelection(null)
    },
    hideButton: () => setButtonOff(true),
    strip: view.strip,
    panel: view.panel,
    overlay: (
      <>
        {buttonAt && selected && <CommentButton spot={buttonAt} onClick={() => commentOn(selected)} />}
        {box && <CommentBox spot={box.spot} initial={box.kind === 'edit' ? box.text : null} onDone={saveBox} onCancel={closeBox} />}
      </>
    )
  }
}
