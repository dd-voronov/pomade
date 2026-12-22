// Pomade — T-390 (E-057): the comments of the page in this browser tab. It joins the review (`useReviewView`)
// to the kit's script in the page, through `PageView`: the script says what is selected and which marks it
// found, and is told the marks to draw. Everything it says is the page's word: the text and the heading go
// through the page quote's cleaning, ids are looked up among the marks sent, and what belongs to another
// address than the one the tab shows is dropped (a single-page app changes it under the marks).
//
// Rendered and Raw of one html file share its review. A comment made in Raw hangs on the source; its place on
// the page is worked out from the Editor's text, which is what the page shows.
//
// Comment mode is the tab's: each document starts without it and is told of it when its script says `ready`, so it
// stays on over a reload. The picture of an area is taken while its box is open; it is dropped with the box, or
// joins the comment when it is there.

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  PAGE_MARKS_MAX,
  readPageAnchor,
  type PageAnchor,
  type PageMark,
  type PageMessage,
  type PagePick,
  type PageSelection,
  type SelectionPlace
} from 'pomade-kit/page-comments'

import {
  addComment,
  attachShot,
  describePick,
  editComment,
  locateText,
  shotsOf,
  subjectKey,
  wasSent,
  type DocComment,
  type ReviewSubject
} from '@shared/doc-comments'
import { commentedPage } from '@shared/page-comments'
import { pageQuote } from '@shared/page-quote'
import type { Id } from '@shared/types'
import { useToast } from '../../hooks/useToast'
import { CommentBox, CommentButton } from '../comments/CommentBox'
import { ModeStrip } from '../comments/DeliveryStrip'
import { reviewEntry, updateReview } from '../comments/review-store'
import type { Spot } from '../comments/use-beside'
import { useCommentKey } from '../comments/use-comment-key'
import { unsentText, useReviewView } from '../comments/useReviewView'
import { plainDocText, quoteIsGone } from '../editor/comment-text'
import { docChannelOf, onDocChannels } from '../editor/doc-buffers'
import { useDocPanelStore } from '../editor/doc-panel-store'
import { pageAnchorAt } from '../editor/html-words'
import { isToldSelection } from './page-menu'
import type { PageHandle } from './PageView'

/** A text the page does not show for this long has changed: a page draws itself bit by bit, and some fetch
 *  their text first. */
const LOST_MS = 1500

const DRAFT = 'draft'

type Box =
  | {
      kind: 'new'
      spot: Spot
      key: string
      what: Pick<DocComment, 'quote' | 'section' | 'picked'>
      anchor: PageAnchor
      /** The picture of an area, on its way: its id, or null when it cannot be taken. */
      shot?: Promise<string | null>
    }
  | { kind: 'edit'; spot: Spot; key: string; n: number; text: string }

/** A box that is not saved leaves no picture behind. */
function dropShot(box: Box | null): void {
  if (box?.kind !== 'new') return
  void box.shot?.then((id) => (id === null ? undefined : window.pomade.comments.dropShot(id))).catch(() => undefined)
}

/** Whether a menu or a dialog of Pomade's is open: Esc is its own. */
const isOverlayOpen = (): boolean =>
  [...document.querySelectorAll('[role="menu"], [role="dialog"]')].some((el) => el.getClientRects().length > 0)

export interface PageComments {
  /** The page takes comments. */
  available: boolean
  /** The open comments. */
  count: number
  open: boolean
  toggle: () => void
  /** Comment mode is on. */
  mode: boolean
  toggleMode: () => void
  /** For a menu opened over the page's selection `text`: comment on it, when it is the selection the page told of;
   *  null otherwise. */
  commentOnMenuSelection: (text: string) => (() => void) | null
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
  const boxRef = useRef(box)
  boxRef.current = box
  useEffect(() => () => dropShot(boxRef.current), [])
  const [mode, setMode] = useState(false)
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
    emptyHint: 'Turn on Comment mode, or select text on the page.',
    isChanged: (c) => lost.has(c.n) || placeOnPage(c, source).gone,
    reveal: (n) => page.current?.comments({ type: 'reveal', id: String(n) }),
    onEdit: (comment, card) => {
      if (subject) setBox({ kind: 'edit', spot: card, key: subjectKey(subject), n: comment.n, text: unsentText(comment) })
    },
    beforeSend: () => setMode(false),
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

  // ── Comment mode ──
  const modeOn = mode && available
  /** What the script of this document was told last. */
  const told = useRef(false)
  useEffect(() => {
    if (told.current === modeOn) return
    told.current = modeOn
    page.current?.comments({ type: 'mode', on: modeOn })
  }, [modeOn, scripts, page])
  useEffect(() => {
    if (!available) setMode(false)
  }, [available])
  const boxOpen = box !== null
  useEffect(() => {
    if (!modeOn || !visible || boxOpen) return
    // A menu closes itself at the same key, maybe before the key gets here: looked up on the way in.
    let taken = false
    const look = (): void => {
      taken = isOverlayOpen()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || taken || e.defaultPrevented || e.isComposing) return
      e.preventDefault()
      setMode(false)
    }
    window.addEventListener('keydown', look, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', look, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [modeOn, visible, boxOpen])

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
        told.current = false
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
        return view.show()
      }
      case 'mode':
        // Off though it was told to be on: Esc in the page. A page that was busy answers late, and only once for
        // several presses of the button, so an answer to an earlier press looks the same. Either way the mode goes
        // off here, and the script is told so again: the two never stay apart.
        if (!message.on && told.current) setMode(false)
        return
      case 'pick':
        return commentOnPick(message.pick)
      case 'pick-moved': {
        const spot = startOf(message.place)
        if (spot) setBox((b) => (b?.kind === 'new' && b.what.picked ? { ...b, spot } : b))
      }
    }
  }

  // ── The button beside the selection ──
  const selected = selection && isHere(selection.address) && review ? selection : null
  /** Where a place on the page is in Pomade's window, from its left (0) or its right (1) edge: the page has its
   *  own zoom. */
  const spotAt = ({ box, view }: SelectionPlace, edge: 0 | 1): Spot | null => {
    const el = page.current?.bounds()
    if (!el || !box || view.width === 0) return null
    const zoom = el.width / view.width
    return { left: el.left + (box.x + edge * box.width) * zoom, top: el.top + box.y * zoom, bottom: el.top + (box.y + box.height) * zoom }
  }
  /** A selection ends at its right; a block or an area is taken as a whole. */
  const spotOf = (place: SelectionPlace): Spot | null => spotAt(place, 1)
  const startOf = (place: SelectionPlace): Spot | null => spotAt(place, 0)
  /** For a place that is out of sight. */
  const topOfPage = (): Spot | null => {
    const el = page.current?.bounds()
    return el ? { left: el.left, top: el.top, bottom: el.top } : null
  }
  const place = selected?.place
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `spotOf` reads the page's place on screen; the script reports every change of it
  const spot = useMemo(() => (place ? spotOf(place) : null), [place])
  const buttonAt = visible && !buttonOff && !box && !modeOn ? spot : null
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
    const spot = spotOf(place) ?? topOfPage()
    if (spot) setBox({ kind: 'new', spot, key: subjectKey(subject), what: { quote: quote.text, section: quote.heading }, anchor })
  }
  const commentOnPick = (pick: PagePick): void => {
    if (!subject || !review || !modeOn || box || !isHere(pick.address)) return
    const spot = startOf(pick.place) ?? topOfPage()
    if (!spot) return
    // At once: the picture is of the moment the area was drawn.
    const shot = pick.kind === 'area' ? page.current?.shootArea() : undefined
    setBox({ kind: 'new', spot, key: subjectKey(subject), what: describePick(pick), anchor: pick.anchor, shot })
  }
  /** The picture of comment `n` in the review `key`, once it is there. */
  const joinShot = async (key: string, n: number, shot: Promise<string | null>): Promise<void> => {
    const id = await shot
    if (id === null) return toast('Could not take a picture of the area. The comment goes without it.', 'info')
    updateReview(key, (r) => attachShot(r, n, id))
    // Deleted meanwhile.
    if (!shotsOf(reviewEntry(key)?.review.comments ?? []).includes(id)) await window.pomade.comments.dropShot(id)
  }
  /** In comment mode the keyboard stays in Pomade: given back now, the page would hear the release of the key that
   *  closed the box. */
  const closeBox = (): void => {
    setBox(null)
    if (!modeOn) refocus()
  }
  const cancelBox = (): void => {
    dropShot(box)
    closeBox()
  }
  /** To the review the box was opened for: the page may have gone on to another address since. */
  const saveBox = (text: string): void => {
    if (box?.kind === 'edit') updateReview(box.key, (r) => editComment(r, box.n, text))
    if (box?.kind === 'new') {
      updateReview(box.key, (r) => addComment(r, { ...box.what, anchor: { kind: 'page', anchor: box.anchor } }, text))
      const n = reviewEntry(box.key)?.review.lastNumber ?? null
      if (n === null) dropShot(box)
      else if (box.shot) void joinShot(box.key, n, box.shot).catch(() => undefined)
      page.current?.unselect()
      if (box.key === key) {
        setActive(n)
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
    mode: modeOn,
    toggleMode: () => {
      setButtonOff(true)
      setMode(!modeOn)
    },
    commentOnMenuSelection: (text) => (selected && isToldSelection(text, selected.text) ? () => commentOn(selected) : null),
    onMessage,
    onLeft: () => {
      forgetLosing()
      setSelection(null)
    },
    hideButton: () => setButtonOff(true),
    strip:
      view.strip ||
      (modeOn && (
        <ModeStrip
          onLeave={() => {
            setMode(false)
            refocus()
          }}
        />
      )),
    panel: view.panel,
    overlay: (
      <>
        {buttonAt && selected && <CommentButton spot={buttonAt} onClick={() => commentOn(selected)} />}
        {box && <CommentBox spot={box.spot} initial={box.kind === 'edit' ? box.text : null} onDone={saveBox} onCancel={cancelBox} />}
      </>
    )
  }
}
