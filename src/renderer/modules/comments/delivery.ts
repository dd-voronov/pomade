// Pomade — T-387 (E-057): one send of a review's comments, from the press of Send to the end of the turn
// that answers it, and the words the strip says about it. Pure: `delivery-engine.ts` does the sending and
// feeds the session's live state in.
//
// Pomade knows a session's state (idle, working, needs you, ended), not which message a turn belongs to.
// Sent to an idle session, the next turn is the comments'. A working session takes them as its next
// message: the end of the turn in progress is not the answer. Claude Code mostly goes from one to the next
// without a pause, and then only the end of both is seen. So for a session that was working:
//   - a short pause and work again: the comments' turn has begun, and its end is the reply;
//   - a pause that stays: the session has "finished its turn", which holds in either case.

import type { AgentTabSendRefusal, AgentTabState } from 'pomade-kit/protocol'

import type { Take } from '@shared/doc-comments'

/** Why comments did not go. */
export type RefusalReason = Exclude<AgentTabSendRefusal, 'needs-you'> | 'closed' | 'not-ready' | 'too-long' | 'not-started' | 'failed'

export type DeliveryPhase =
  /** Its session is being started or resumed, and does not take a message yet. */
  | 'starting'
  /** Being typed into the session. */
  | 'sending'
  /** The session needs the user; tried again when it does not any more. */
  | 'waiting'
  /** Sent to an idle session that has not begun. */
  | 'sent'
  /** Sent to a working session. */
  | 'queued'
  | 'working'
  | 'replied'
  /** Idle after a send to a working session: the reply, as far as can be known. */
  | 'finished'
  /** Sent, and the session needs the user before it goes on. */
  | 'asks'
  /** Sent, and the session ended, or its tab closed or went on to another session. */
  | 'ended'
  | 'refused'
  /** The review is finished and its session has answered: the tab closes at `closesAt` (`closing.ts`). */
  | 'closing'
  /** The review is finished, and the tab that was to close stays open (`stays`). */
  | 'stays'

/** Why a tab that was to close stays open. */
export type StaysReason = 'unsure' | 'needs-you' | 'working' | 'draft' | 'background' | 'ended'

/** One send. What it takes (`Take`) stays as it was at the press of Send. */
export interface Delivery extends Take {
  id: string
  /** '' until the tab of a session that is being started is open. */
  tabId: string
  /** The session at the press of Send; null = none known yet. */
  sessionId: string | null
  /** The session's title, as last seen. */
  title: string
  phase: DeliveryPhase
  /** It ends the review: "Finish review", or "Finish and close session"; null = it carries comments. */
  end: 'finish' | 'close' | null
  /** The turn that runs is known to be the comments'. */
  ours: boolean
  /** Idle for a moment after a send to a working session (`LULL_MS`). */
  lull: boolean
  /** It waits, or has waited, for the user to answer the session. */
  waited: boolean
  /** "Don't send" came while a try ran. */
  cancelled: boolean
  /** The session was started for these comments. */
  startedHere?: boolean
  reason?: RefusalReason
  /** What the refusal says more: an error's words, the text's length. */
  detail?: string
  /** With phase `closing`: when the tab closes, ms. */
  closesAt?: number
  /** With phase `stays`. */
  stays?: StaysReason
}

/** A pause this long after a send to a working session is no pause between two turns. */
export const LULL_MS = 2000

const FOLLOWED: readonly DeliveryPhase[] = ['sent', 'queued', 'working', 'asks']

/** The session's state still changes what the strip says. */
export const isFollowed = (d: Delivery): boolean => FOLLOWED.includes(d.phase)

/** The comments are on their way: they cannot be edited, and no other send starts. */
export const isPending = (d: Delivery | null): boolean =>
  d?.phase === 'starting' || d?.phase === 'sending' || d?.phase === 'waiting'

/** It goes by itself once the session does not need the user, also while a try runs. */
export const isWaiting = (d: Delivery | null): boolean => isPending(d) && !!d?.waited && !d.cancelled

/** The review is finished and its tab is about to close. */
export const isClosing = (d: Delivery | null): boolean => d?.end === 'close' && (isFollowed(d) || d.phase === 'closing')

/** The text is in; `before` is the session's state as the try began. Only an idle one starts a turn with it. */
export function sent(d: Delivery, before: AgentTabState): Delivery {
  const ours = before === 'idle'
  return { ...d, phase: ours ? 'sent' : 'queued', ours, lull: false }
}

/** The session is in `state` now, or the pause lasted (`lull-over`). */
export function follow(d: Delivery, now: AgentTabState | 'lull-over'): Delivery {
  if (!isFollowed(d)) return d
  if (now === 'lull-over') return d.lull ? { ...d, phase: 'finished', lull: false } : d
  if (now === 'exited') return { ...d, phase: 'ended', lull: false }
  if (now === 'needs-you') return { ...d, phase: 'asks', lull: false }
  if (now === 'working') return d.ours || d.lull ? { ...d, phase: 'working', ours: true, lull: false } : { ...d, phase: 'queued' }
  if (!d.ours) return { ...d, phase: 'queued', lull: true }
  return d.phase === 'sent' ? d : { ...d, phase: 'replied' }
}

/** What the strip above the document shows. */
export interface StripView {
  phase: DeliveryPhase
  title: string
  /** The words before and after the session's title. */
  before: string
  after: string
  tone: 'info' | 'warning'
  /** "Open session": absent, or the main button. */
  open: 'main' | 'plain' | null
  /** "Don't send". */
  cancel: boolean
  dismiss: boolean
  /** "Keep open". */
  keep: boolean
  /** The time left until then goes between `after` and a full stop. */
  until: number | null
}

const STAYS: Record<StaysReason, string> = {
  unsure: 'Pomade cannot tell whether it has answered',
  'needs-you': 'it needs you',
  working: 'it is busy',
  draft: 'its input box has a text of yours',
  background: 'work it started is still running',
  ended: 'it is not on this session any more'
}

/** The end of a review that did not go. */
const END_REFUSED: Record<Exclude<RefusalReason, 'not-started'>, string> = {
  exited: ' is not running, so it was not told that the review is finished.',
  draft: ' has a text of yours in its input box. Send or delete it there, then finish the review again.',
  'other-session': ' is on another session now, so it was not told that the review is finished.',
  closed: ' is closed, so it was not told that the review is finished.',
  'not-ready': ' is still being restored. Finish the review again in a moment.',
  'too-long': '',
  failed: ' was not told that the review is finished'
}

const REFUSED: Record<RefusalReason, string> = {
  exited: ' is not running. Your comments were not sent.',
  draft: ' has a text of yours in its input box. Send or delete it there, then send your comments again.',
  'other-session': ' is on another session now. Your comments were not sent.',
  closed: ' is closed. Your comments were not sent.',
  'not-ready': ' is still being restored. Your comments were not sent; try again in a moment.',
  'too-long': '',
  'not-started': ' did not start',
  failed: ' did not get your comments'
}

/** The strip for `d`; null = none. */
export function stripView(d: Delivery | null): StripView | null {
  if (!d || (d.phase === 'sending' && !isWaiting(d))) return null
  const view = (after: string, rest: Partial<StripView> = {}): StripView => ({
    phase: d.phase,
    title: d.title,
    before: '',
    after,
    tone: 'info',
    open: 'plain',
    cancel: false,
    dismiss: false,
    keep: false,
    until: null,
    ...rest
  })
  const finished = (after: string, rest: Partial<StripView>): StripView => view(after, { before: 'Review finished. ', ...rest })
  if (d.end === 'close' && isFollowed(d)) return finished(' closes after its last answer.', { open: null, keep: true })
  if (d.phase === 'starting' && !isWaiting(d)) {
    return view(' is starting. Your comments go as soon as it is ready.', { open: d.tabId ? 'plain' : null, cancel: true })
  }
  switch (d.phase) {
    case 'starting':
    case 'sending':
    case 'waiting':
      return view(d.end ? ' needs you. It is told that the review is finished after you answer it.' : ' needs you. Your comments go after you answer it.', { tone: 'warning', open: 'main', cancel: true })
    case 'sent':
      return view('.', { before: 'Your comments are sent to ' })
    case 'queued':
      return view(' was working when you sent your comments. They are its next message.')
    case 'working':
      return view(' is working on your comments.')
    case 'replied':
      return view(' replied. Read its answer first, it may have questions.', { open: 'main' })
    case 'finished':
      return view(' finished its turn. Read its answer first, it may have questions.', { open: 'main' })
    case 'asks':
      return view(' has your comments and needs you before it goes on.', { tone: 'warning', open: 'main' })
    case 'ended':
      return view(' got your comments, but the session is no longer open in its tab.', { open: null, dismiss: true })
    case 'closing':
      return finished(' closes in ', { keep: true, until: d.closesAt ?? null })
    case 'stays':
      return finished(` stays open: ${STAYS[d.stays ?? 'unsure']}.`, {
        tone: d.stays === 'needs-you' ? 'warning' : 'info',
        open: d.stays === 'needs-you' ? 'main' : 'plain',
        dismiss: true
      })
    case 'refused': {
      const reason = d.reason ?? 'failed'
      if (reason === 'too-long') {
        const before = `Your comments are too long for one message (${d.detail ?? ''}). Shorten or delete some. They were not sent to `
        return view('.', { before, tone: 'warning', open: null, dismiss: true })
      }
      if (reason === 'not-started') {
        const after = `${REFUSED[reason]}${d.detail ? `: ${d.detail.replace(/\.$/, '')}` : ''}. Your comments were not sent.`
        return view(after, { tone: 'warning', open: d.tabId ? 'plain' : null, dismiss: true })
      }
      const words = d.end ? END_REFUSED : REFUSED
      const after = reason === 'failed' ? `${words.failed}${d.detail ? `: ${d.detail}` : '.'}` : words[reason]
      return view(after, { tone: 'warning', open: reason === 'closed' ? null : 'plain', dismiss: true })
    }
  }
}
