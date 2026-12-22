// Pomade — T-389 (E-057): "Finish and close session": the tab of a finished review closes a minute after
// the end of the turn that answers the last message. Pure: `delivery-engine.ts` feeds it.
//
// The rule is to close only when nothing can be lost and the answer is known to be over. Whatever else
// happens (the session works again, needs the user, holds a text of theirs, or its turns cannot be told
// apart) the tab stays open for good, and the strip says why. The user opening the tab ends it without a word.

import type { AgentTabState } from 'pomade-kit/protocol'

import type { AgentRest } from '@shared/types'
import type { Delivery, StaysReason } from './delivery'

export const stay = (d: Delivery, stays: StaysReason): Delivery => ({ ...d, phase: 'stays', stays, closesAt: undefined })

/** What the followed end of a review comes to: `d` is its delivery after `follow`. */
export function closingAfter(d: Delivery, now: number, delay: number): Delivery {
  if (d.end !== 'close') return d
  switch (d.phase) {
    case 'replied':
      return { ...d, phase: 'closing', closesAt: now + delay }
    case 'finished':
      return stay(d, 'unsure')
    case 'asks':
      return stay(d, 'needs-you')
    case 'ended':
      return stay(d, 'ended')
    default:
      return d
  }
}

/** The minute runs and the session is in `state`. */
export function whileClosing(d: Delivery, state: AgentTabState): Delivery {
  if (d.phase !== 'closing' || state === 'idle') return d
  return stay(d, state === 'needs-you' ? 'needs-you' : state === 'working' ? 'working' : 'ended')
}

/** Why a tab whose agent is so may not close; null = it may. */
export function restRefusal(rest: AgentRest): StaysReason | null {
  return rest === 'rests' ? null : rest === 'busy' ? 'working' : rest
}
