// Pomade — T-387 (E-057): the comments of the document in this pane. It joins the review (review-store),
// the marks in whichever engine is mounted (comment-marks), the floating button and box, the Comments panel
// and the strip; the components themselves know nothing of the editor.
//
// Marks and anchors. Each engine moves its marks with the text. A moment after an edit the marks are read
// back: the anchor and, until it is sent, the quote of each comment follow the document. A mark that is
// gone (its text deleted, the file reloaded with other text) is looked for by its last anchor, so an undo or
// a reload brings it back; while it is not found the comment stays with its quote. The mark of a sent comment
// also goes when other words stand in the place of the quoted ones. A new engine (a view
// switch, a reload) starts from the anchors.

import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'

import {
  addComment,
  editComment,
  followText,
  isEmptyReview,
  openComments,
  removeComment,
  subjectKey,
  wasSent,
  type DocComment,
  type ReviewSubject
} from '@shared/doc-comments'
import type { Id } from '@shared/types'
import { useToast } from '../../hooks/useToast'
import { CommentBox, CommentButton } from '../comments/CommentBox'
import { CommentsPanel } from '../comments/CommentsPanel'
import { DeliveryStrip } from '../comments/DeliveryStrip'
import { isClosing, isPending, isWaiting, stripView } from '../comments/delivery'
import { cancelDelivery, dismissDelivery, keepSessionOpen, openSession, sendComments } from '../comments/delivery-engine'
import { reviewEntry, updateReview, useReview } from '../comments/review-store'
import type { Spot } from '../comments/use-beside'
import { useRounds } from '../comments/use-rounds'
import { useProjectSessions } from '../comments/use-sessions'
import type { CommentSurface } from './comment-marks'
import { describeRange, locateAnchor, quoteIsGone, type TextRange } from './comment-text'
import { useDocPanelStore } from './doc-panel-store'
import type { EditorController } from './editor-controller'

/** After the last edit, the marks are read back this much later. */
const FOLLOW_DELAY_MS = 250
/** The engines take over the browser's selection a moment after the mouse button is up. */
const SELECTION_SETTLE_MS = 50

type Described = Pick<DocComment, 'anchor' | 'quote' | 'section'>

type Box =
  /** `what`: the commented text as it was when the box opened. */
  { kind: 'new'; spot: Spot; what: Described } | { kind: 'edit'; spot: Spot; n: number; text: string }

export interface DocComments {
  /** This view of the document takes comments. */
  available: boolean
  /** The open comments. */
  count: number
  open: boolean
  toggle: () => void
  /** Open the box for a range of the engine on screen (the right-click menu's). */
  commentOn: (range: TextRange) => void
  /** For the pane's `onController`, after its own. */
  onController: (c: EditorController | null) => void
  onBodyMouseDown: () => void
  onBodyClick: (e: React.MouseEvent) => void
  strip: React.ReactNode
  panel: React.ReactNode
  /** The floating button and the box. */
  overlay: React.ReactNode
}

const spotOf = (r: Spot): Spot => ({ left: r.left, top: r.top, bottom: r.bottom })

export function useDocComments(params: {
  projectId: Id
  tabId: Id
  path: string
  /** The pane shows the document as text that can be selected. */
  available: boolean
  visible: boolean
  controllerRef: MutableRefObject<EditorController | null>
  bodyRef: MutableRefObject<HTMLElement | null>
  refocus: () => void
}): DocComments {
  const { projectId, tabId, path, available, visible, controllerRef, bodyRef, refocus } = params
  const toast = useToast()
  const subject = useMemo<ReviewSubject | null>(() => (path && available ? { kind: 'file', path } : null), [path, available])
  const key = subject ? subjectKey(subject) : null
  const keyRef = useRef(key)
  keyRef.current = key
  const entry = useReview(subject)
  const review = entry?.review ?? null
  const comments = useMemo(() => (review ? openComments(review) : []), [review])

  const open = useDocPanelStore((s) => s.open[tabId] === 'comments')
  const [active, setActive] = useState<number | null>(null)
  const [button, setButton] = useState<Spot | null>(null)
  const [box, setBox] = useState<Box | null>(null)
  const boxRef = useRef(box)
  boxRef.current = box

  // ── The marks ──
  const surfaceRef = useRef<CommentSurface | null>(null)
  const offEditRef = useRef<(() => void) | null>(null)
  const followTimerRef = useRef<ReturnType<typeof setTimeout>>()
  const [surfaceNonce, setSurfaceNonce] = useState(0)
  /** The sent comments whose text is not here any more as it was quoted. */
  const [changed, setChanged] = useState<ReadonlySet<number>>(new Set())
  const activeRef = useRef(active)
  activeRef.current = active

  /** Draw the marks of the open comments: where they are now, else where their anchors lead. */
  const place = (): void => {
    const surface = surfaceRef.current
    const now = keyRef.current === null ? null : reviewEntry(keyRef.current)
    if (!surface || !now) return
    const drawn = surface.marks()
    const wanted = openComments(now.review)
    const missing = wanted.filter((c) => !drawn.ranges.has(c.n))
    const text = missing.length > 0 || wanted.some(wasSent) ? surface.text() : null
    const ranges = new Map<number, TextRange>()
    for (const c of wanted) {
      let range = drawn.ranges.get(c.n)
      // A sent comment is on the words it quotes: with other words in their place it has no mark.
      if (range && text && wasSent(c) && quoteIsGone(text, c, range)) range = undefined
      range ??= (text && locateAnchor(text, c.anchor)) || undefined
      if (range && !(text && wasSent(c) && quoteIsGone(text, c, range))) ranges.set(c.n, range)
    }
    const gone = text ? wanted.filter((c) => wasSent(c) && quoteIsGone(text, c, ranges.get(c.n))).map((c) => c.n) : []
    setChanged((was) => (was.size === gone.length && gone.every((n) => was.has(n)) ? was : new Set(gone)))
    const same = ranges.size === drawn.ranges.size && [...ranges].every(([n, r]) => drawn.ranges.get(n) === r)
    if (!same || drawn.active !== activeRef.current) surface.draw({ ...drawn, ranges, active: activeRef.current })
  }

  /** The document changed: the comments follow their marks. */
  const followNow = (): void => {
    clearTimeout(followTimerRef.current)
    followTimerRef.current = undefined
    const surface = surfaceRef.current
    const reviewKey = keyRef.current
    const now = reviewKey === null ? null : reviewEntry(reviewKey)
    if (!surface || !now || reviewKey === null || now.review.comments.length === 0) return
    const { ranges } = surface.marks()
    const text = surface.text()
    const changed = openComments(now.review).flatMap((c): [number, Described][] => {
      const range = ranges.get(c.n)
      // The anchor of a sent comment stays with the words it quotes, so an undo brings its mark back.
      if (range && wasSent(c) && quoteIsGone(text, c, range)) return []
      const what = range && describeRange(text, range)
      return what && JSON.stringify(what.anchor) !== JSON.stringify(c.anchor) ? [[c.n, what]] : []
    })
    if (changed.length > 0) updateReview(reviewKey, (r) => changed.reduce((acc, [n, what]) => followText(acc, n, what), r), true)
    place()
  }
  const followRef = useRef(followNow)
  followRef.current = followNow

  const onController = (c: EditorController | null): void => {
    // The engine before this one may have edits that are not read back yet. Its state outlives its view.
    if (c === null || c.comments === surfaceRef.current) return
    if (followTimerRef.current !== undefined) followRef.current()
    offEditRef.current?.()
    surfaceRef.current = c.comments ?? null
    offEditRef.current =
      c.comments?.onEdit(() => {
        clearTimeout(followTimerRef.current)
        followTimerRef.current = setTimeout(() => followRef.current(), FOLLOW_DELAY_MS)
      }) ?? null
    setSurfaceNonce((n) => n + 1)
  }
  useEffect(
    () => () => {
      if (followTimerRef.current !== undefined) followRef.current()
      offEditRef.current?.()
    },
    []
  )
  useEffect(() => {
    place()
  }, [comments, active, surfaceNonce, key])
  useEffect(() => {
    if (active !== null && !comments.some((c) => c.n === active)) setActive(null)
  }, [active, comments])

  // ── The button beside a selection ──
  const pressedRef = useRef(false)
  const commentableRef = useRef(false)
  commentableRef.current = review !== null && visible && box === null
  useEffect(() => {
    if (!available) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const onUp = (e: MouseEvent): void => {
      const pressed = pressedRef.current
      pressedRef.current = false
      if (!pressed || e.button !== 0 || e.ctrlKey) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        const surface = surfaceRef.current
        const sel = controllerRef.current?.getSelection()
        if (!commentableRef.current || !surface || !sel || sel.empty || !sel.text.trim()) return
        const end = surface.endOf(sel)
        const view = bodyRef.current?.getBoundingClientRect()
        if (end && view && end.bottom > view.top && end.top < view.bottom) setButton(spotOf(end))
      }, SELECTION_SETTLE_MS)
    }
    window.addEventListener('mouseup', onUp, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('mouseup', onUp, true)
    }
  }, [available, controllerRef, bodyRef])
  useEffect(() => {
    if (!button) return
    const hide = (e: Event): void => {
      if (e.type === 'mousedown' && (e.target as Element).closest('[data-testid="comment-selection"]')) return
      setButton(null)
    }
    const events = ['keydown', 'mousedown', 'scroll', 'resize', 'blur'] as const
    for (const name of events) window.addEventListener(name, hide, true)
    return () => {
      for (const name of events) window.removeEventListener(name, hide, true)
    }
  }, [button])
  useEffect(() => {
    if (!visible || !available) setButton(null)
  }, [visible, available])

  // ── Writing ──
  const draft = (range: TextRange | null): void => {
    const surface = surfaceRef.current
    if (surface) surface.draw({ ...surface.marks(), draft: range })
  }
  const commentOn = (range: TextRange): void => {
    const surface = surfaceRef.current
    setButton(null)
    if (!surface || !review) return
    const what = describeRange(surface.text(), range)
    if (!what) return toast('There is no text in this selection to comment on.', 'info')
    // The end of a long selection may be out of sight: then the top of the document.
    const view = bodyRef.current?.getBoundingClientRect()
    const end = surface.endOf(range) ?? (view && { left: view.left, top: view.top, bottom: view.top })
    if (!end) return
    draft(range)
    setBox({ kind: 'new', spot: spotOf(end), what })
  }
  const closeBox = (): void => {
    draft(null)
    setBox(null)
    refocus()
  }
  const saveBox = (text: string): void => {
    const surface = surfaceRef.current
    if (box?.kind === 'edit' && key !== null) updateReview(key, (r) => editComment(r, box.n, text))
    if (box?.kind === 'new' && key !== null && review) {
      const range = surface?.marks().draft ?? null
      const what = (surface && range && describeRange(surface.text(), range)) || box.what
      const n = review.lastNumber + 1
      if (surface && range) surface.draw({ ranges: new Map(surface.marks().ranges).set(n, range), active: n, draft: null })
      surface?.collapseSelection()
      updateReview(key, (r) => addComment(r, what, text))
      setActive(n)
      useDocPanelStore.getState().show(tabId, 'comments')
    }
    closeBox()
  }
  const toggle = (): void => {
    setButton(null)
    useDocPanelStore.getState().toggle(tabId, 'comments')
  }

  // ── Cmd+Shift+M ──
  const onShortcutRef = useRef<() => void>(() => {})
  onShortcutRef.current = () => {
    if (boxRef.current) return
    const sel = controllerRef.current?.getSelection()
    if (sel && !sel.empty && sel.text.trim()) commentOn(sel)
    else toggle()
  }
  useEffect(() => {
    if (!visible || !available) return
    const onKey = (e: KeyboardEvent): void => {
      const mod = navigator.platform.startsWith('Mac') ? e.metaKey : e.ctrlKey
      if (!mod || !e.shiftKey || e.altKey || e.code !== 'KeyM') return
      e.preventDefault()
      e.stopPropagation()
      onShortcutRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [visible, available])

  // ── Sending ──
  const sessions = useProjectSessions(projectId)
  const [pickedTab, setPickedTab] = useState<Id | null>(null)
  const picked = sessions.find((s) => s.tabId === pickedTab && s.state !== 'exited') ?? null
  const delivery = entry?.delivery ?? null
  const strip = stripView(delivery)
  const rounds = useRounds(subject, entry, sessions, changed)

  const activate = (n: number): void => {
    setActive(n)
    surfaceRef.current?.reveal(n)
  }

  return {
    available: available && subject !== null,
    count: comments.length,
    open,
    toggle,
    commentOn,
    onController,
    onBodyMouseDown: () => {
      pressedRef.current = true
    },
    onBodyClick: (e) => {
      const mark = (e.target as Element).closest<HTMLElement>('[data-comment-id]')
      if (!mark || e.metaKey || e.ctrlKey || controllerRef.current?.getSelection().empty === false) return
      setActive(Number(mark.dataset.commentId))
      useDocPanelStore.getState().show(tabId, 'comments')
    },
    strip: subject && strip && delivery && (
      <DeliveryStrip
        view={strip}
        onOpenSession={() => openSession(delivery.tabId)}
        onDontSend={() => cancelDelivery(subject)}
        onDismiss={() => dismissDelivery(subject)}
        onKeepOpen={() => keepSessionOpen(subject)}
      />
    ),
    panel: open && subject && key !== null && review && (
      <CommentsPanel
        review={review}
        active={active}
        emptyHint="Select text in the document to comment on it."
        sessions={sessions}
        picked={picked}
        rounds={rounds}
        waiting={isWaiting(delivery) || (isClosing(delivery) && isEmptyReview(review))}
        sending={isPending(delivery)}
        onActivate={activate}
        onEdit={(n, at) => {
          const comment = review.comments.find((c) => c.n === n)
          const surface = surfaceRef.current
          if (!comment) return
          activate(n)
          const range = surface?.marks().ranges.get(n)
          setBox({
            kind: 'edit',
            spot: spotOf((range && surface?.endOf(range)) || at),
            n,
            text: comment.messages.find((m) => m.sentAt === null)?.text ?? ''
          })
        }}
        onDelete={(n) => updateReview(key, (r) => removeComment(r, n))}
        onNote={(note) => updateReview(key, (r) => ({ ...r, note }), true)}
        onPick={setPickedTab}
        onSend={() => {
          const tab = sessions.find((s) => s.tabId === picked?.tabId)
          if (!tab) return
          controllerRef.current?.flushPendingEdits?.()
          followNow()
          sendComments(subject, tab)
        }}
        onClose={() => {
          useDocPanelStore.getState().hide(tabId)
          refocus()
        }}
      />
    ),
    overlay: (
      <>
        {button && !box && (
          <CommentButton
            spot={button}
            onClick={() => {
              const sel = controllerRef.current?.getSelection()
              if (sel && !sel.empty) commentOn(sel)
              else setButton(null)
            }}
          />
        )}
        {box && (
          <CommentBox spot={box.spot} initial={box.kind === 'edit' ? box.text : null} onDone={saveBox} onCancel={closeBox} />
        )}
      </>
    )
  }
}
