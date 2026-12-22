// Pomade — T-389 (E-057): what the Comments panel needs beyond the first send, for any view a review
// belongs to: replies, resolved comments, and the end of the review.

import { useMemo, useState } from 'react'
import type { AgentTabInfo } from 'pomade-kit/protocol'

import { addReply, removeReply, reopenComment, resolveComment, subjectKey, type ReviewSubject } from '@shared/doc-comments'
import { isPending } from './delivery'
import { finish, isAppsTab, sessionTab } from './delivery-engine'
import type { ReviewEnd } from './FinishFooter'
import { updateReview, type ReviewEntry } from './review-store'

/** A reply being written. */
export interface ReplyDraft {
  n: number
  text: string
}

export interface ReviewRounds {
  /** The comments that are on their way or wait, with how many of their messages: these cannot change. */
  taken: ReadonlyMap<number, number>
  /** The sent comments whose text is not in the document any more as it was quoted, and the comments on a block or
   *  an area that has no outline on the page. */
  changed: ReadonlySet<number>
  reply: ReplyDraft | null
  end: ReviewEnd
  onReply: (reply: ReplyDraft | null) => void
  onAddReply: (n: number, text: string) => void
  onRemoveReply: (n: number) => void
  onResolve: (n: number) => void
  onReopen: (n: number) => void
  onFinish: (close: boolean) => void
}

const NONE: ReadonlyMap<number, number> = new Map()

export function useRounds(
  subject: ReviewSubject | null,
  entry: ReviewEntry | null,
  sessions: readonly AgentTabInfo[],
  changed: ReadonlySet<number>
): ReviewRounds {
  const key = subject && subjectKey(subject)
  // With its review: a browser tab goes from one to another.
  const [written, setWritten] = useState<{ key: string | null; reply: ReplyDraft | null }>({ key, reply: null })
  const reply = written.key === key ? written.reply : null
  const setReply = (next: ReplyDraft | null): void => setWritten({ key, reply: next })
  const delivery = entry?.delivery ?? null
  const taken = useMemo(
    () => (delivery && isPending(delivery) ? new Map(delivery.ns.map((n, i) => [n, delivery.counts[i]])) : NONE),
    [delivery]
  )
  const tab = entry && sessionTab(entry.review, sessions)
  const change = (step: Parameters<typeof updateReview>[1]): void => {
    if (key !== null) updateReview(key, step)
  }
  return {
    taken,
    changed,
    reply,
    end: { told: tab !== null, close: tab && isAppsTab(tab) ? 'app' : 'yes', closeFirst: entry?.review.session?.startedHere ?? false },
    onReply: setReply,
    onAddReply: (n, text) => {
      change((r) => addReply(r, n, text))
      setReply(null)
    },
    onRemoveReply: (n) => change((r) => removeReply(r, n, taken.get(n))),
    onResolve: (n) => change((r) => resolveComment(r, n)),
    onReopen: (n) => change((r) => reopenComment(r, n)),
    onFinish: (close) => {
      if (subject) finish(subject, close)
    }
  }
}
