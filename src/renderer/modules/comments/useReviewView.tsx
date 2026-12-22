// Pomade — T-390 (E-057): a review beside the view it is of, a document or a page in the browser: the open
// comments, the one that stands out, the Comments panel with the session it sends to, and the strip. What a
// comment hangs on, its marks and the place of the box are the view's own (`useDocComments`,
// `usePageComments`).

import { useEffect, useMemo, useState } from 'react'

import { isEmptyReview, openComments, removeComment, subjectKey, wasSent, type DocComment, type Review, type ReviewSubject } from '@shared/doc-comments'
import type { Id } from '@shared/types'
import { useDocPanelStore } from '../editor/doc-panel-store'
import { CommentsPanel } from './CommentsPanel'
import { isClosing, isPending, isWaiting, stripView } from './delivery'
import { cancelDelivery, dismissDelivery, keepSessionOpen, openSession } from './delivery-engine'
import { DeliveryStrip } from './DeliveryStrip'
import { updateReview, useReview } from './review-store'
import { useRounds } from './use-rounds'
import { useSessionChoice } from './use-sessions'

export interface ReviewView {
  /** `subjectKey`; null without a subject. */
  key: string | null
  /** Null until it is read. */
  review: Review | null
  /** The open comments. */
  comments: DocComment[]
  active: number | null
  setActive: (n: number | null) => void
  open: boolean
  show: () => void
  toggle: () => void
  strip: React.ReactNode
  panel: React.ReactNode
}

export function useReviewView(params: {
  projectId: Id
  tabId: Id
  subject: ReviewSubject | null
  /** What the panel says without comments. */
  emptyHint: string
  /** The comment's text is known not to be here any more as it was quoted, or its block or area has no outline.
   *  Asked about sent comments, and about blocks and areas. */
  isChanged: (comment: DocComment) => boolean
  /** Bring the comment's mark into sight. */
  reveal: (n: number) => void
  /** Open the box to edit a comment; `at`: its card. */
  onEdit: (comment: DocComment, at: DOMRect) => void
  /** Before the comments are sent: the view hands over what it still holds. */
  beforeSend?: () => void
  /** The panel was closed with its own button. */
  onClosed: () => void
}): ReviewView {
  const { projectId, tabId, subject, emptyHint, isChanged, reveal, onEdit, beforeSend, onClosed } = params
  const key = subject ? subjectKey(subject) : null
  const entry = useReview(subject)
  const review = entry?.review ?? null
  const comments = useMemo(() => (review ? openComments(review) : []), [review])
  const open = useDocPanelStore((s) => s.open[tabId] === 'comments')
  const [active, setActive] = useState<number | null>(null)
  useEffect(() => {
    if (active !== null && !comments.some((c) => c.n === active)) setActive(null)
  }, [active, comments])

  // ── Sending ──
  const { picker, send } = useSessionChoice({ projectId, tabId, open })
  const delivery = entry?.delivery ?? null
  const strip = stripView(delivery)
  const changed = new Set(comments.filter((c) => (wasSent(c) || c.picked) && isChanged(c)).map((c) => c.n))
  const rounds = useRounds(subject, entry, picker.tabs, changed)

  const activate = (n: number): void => {
    setActive(n)
    reveal(n)
  }

  return {
    key,
    review,
    comments,
    active,
    setActive,
    open,
    show: () => useDocPanelStore.getState().show(tabId, 'comments'),
    toggle: () => useDocPanelStore.getState().toggle(tabId, 'comments'),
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
        emptyHint={emptyHint}
        picker={picker}
        rounds={rounds}
        waiting={isWaiting(delivery) || (isClosing(delivery) && isEmptyReview(review))}
        sending={isPending(delivery)}
        onActivate={activate}
        onEdit={(n, at) => {
          const comment = review.comments.find((c) => c.n === n)
          if (!comment) return
          activate(n)
          onEdit(comment, at)
        }}
        onDelete={(n) => updateReview(key, (r) => removeComment(r, n))}
        onNote={(note) => updateReview(key, (r) => ({ ...r, note }), true)}
        onSend={() => {
          beforeSend?.()
          send(subject)
        }}
        onClose={() => {
          useDocPanelStore.getState().hide(tabId)
          onClosed()
        }}
      />
    )
  }
}

/** The words of a comment that are not sent yet, as the box edits them. */
export const unsentText = (c: DocComment): string => c.messages.find((m) => m.sentAt === null)?.text ?? ''
