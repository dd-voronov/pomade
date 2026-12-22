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

import { addComment, editComment, followText, openComments, wasSent, type DocComment, type ReviewSubject } from '@shared/doc-comments'
import type { Id } from '@shared/types'
import { useToast } from '../../hooks/useToast'
import { CommentBox, CommentButton } from '../comments/CommentBox'
import { reviewEntry, updateReview } from '../comments/review-store'
import type { Spot } from '../comments/use-beside'
import { useCommentKey } from '../comments/use-comment-key'
import { unsentText, useReviewView } from '../comments/useReviewView'
import type { CommentSurface } from './comment-marks'
import { describeAgain, describeRange, locateAnchor, quoteIsGone, type TextRange } from './comment-text'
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
  /** The sent comments whose text is not here any more as it was quoted. */
  const [changed, setChanged] = useState<ReadonlySet<number>>(new Set())
  const view = useReviewView({
    projectId,
    tabId,
    subject,
    emptyHint: 'Select text in the document to comment on it.',
    isChanged: (c) => changed.has(c.n),
    reveal: (n) => surfaceRef.current?.reveal(n),
    onEdit: (comment, at) => {
      const surface = surfaceRef.current
      const range = surface?.marks().ranges.get(comment.n)
      setBox({ kind: 'edit', spot: spotOf((range && surface?.endOf(range)) || at), n: comment.n, text: unsentText(comment) })
    },
    beforeSend: () => {
      controllerRef.current?.flushPendingEdits?.()
      followNow()
    },
    onClosed: refocus
  })
  const { key, review, comments, active, setActive } = view
  const keyRef = useRef(key)
  keyRef.current = key

  const [button, setButton] = useState<Spot | null>(null)
  const [box, setBox] = useState<Box | null>(null)
  const boxRef = useRef(box)
  boxRef.current = box

  // ── The marks ──
  const surfaceRef = useRef<CommentSurface | null>(null)
  const offEditRef = useRef<(() => void) | null>(null)
  const followTimerRef = useRef<ReturnType<typeof setTimeout>>()
  const [surfaceNonce, setSurfaceNonce] = useState(0)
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
      const what = range && describeAgain(text, range, c)
      return what ? [[c.n, what]] : []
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
      view.show()
    }
    closeBox()
  }
  const toggle = (): void => {
    setButton(null)
    view.toggle()
  }

  // ── Cmd+Shift+M ──
  useCommentKey(visible && available, () => {
    if (boxRef.current) return
    const sel = controllerRef.current?.getSelection()
    if (sel && !sel.empty && sel.text.trim()) commentOn(sel)
    else toggle()
  })

  return {
    available: available && subject !== null,
    count: comments.length,
    open: view.open,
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
      view.show()
    },
    strip: view.strip,
    panel: view.panel,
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
