// T-389 — when the tab of a finished review closes, and when it stays, from the session's states alone.
import type { AgentTabState } from 'pomade-kit/protocol'
import { describe, expect, it } from 'vitest'

import { closingAfter, restRefusal, whileClosing } from './closing'
import { follow, sent, stripView, type Delivery } from './delivery'

const END: Delivery = {
  id: 'd',
  tabId: 't',
  sessionId: 's',
  title: 'Watering',
  phase: 'sending',
  ns: [],
  counts: [],
  resolved: [1],
  note: '',
  end: 'close',
  ours: false,
  lull: false,
  waited: false,
  cancelled: false
}

function after(at: AgentTabState, ...then: (AgentTabState | 'lull-over')[]): Delivery {
  return then.reduce((d, now) => closingAfter(follow(d, now), 1000, 60_000), sent(END, at))
}
const words = (d: Delivery): string => {
  const view = stripView(d)
  return view ? `${view.before}${view.title}${view.after}` : ''
}

describe('the minute', () => {
  it('starts at the end of the turn that answers', () => {
    expect(after('idle').phase).toBe('sent')
    expect(after('idle', 'working').phase).toBe('working')
    expect(after('idle', 'working', 'idle')).toMatchObject({ phase: 'closing', closesAt: 61_000 })
    expect(after('working', 'idle', 'working', 'idle').phase).toBe('closing')
  })

  it('never starts when the end of that turn cannot be known, or the session needs the user', () => {
    expect(after('working', 'idle', 'lull-over')).toMatchObject({ phase: 'stays', stays: 'unsure' })
    expect(after('idle', 'working', 'needs-you')).toMatchObject({ phase: 'stays', stays: 'needs-you' })
    expect(after('idle', 'working', 'exited')).toMatchObject({ phase: 'stays', stays: 'ended' })
  })

  it.each([
    ['working', 'working'],
    ['needs-you', 'needs-you'],
    ['exited', 'ended']
  ] as const)('ends for good when the session is %s', (state, stays) => {
    const closing = after('idle', 'working', 'idle')
    expect(whileClosing(closing, 'idle')).toBe(closing)
    const now = whileClosing(closing, state)
    expect(now).toMatchObject({ phase: 'stays', stays })
    expect(whileClosing(now, 'idle')).toBe(now)
  })

  it('belongs to "Finish and close session" alone', () => {
    const d = follow(follow(sent({ ...END, end: null }, 'idle'), 'working'), 'idle')
    expect(closingAfter(d, 0, 1).phase).toBe('replied')
  })
})

it('only an agent at rest with an empty input box lets its tab close', () => {
  expect(restRefusal('rests')).toBeNull()
  expect(restRefusal('draft')).toBe('draft')
  expect(restRefusal('background')).toBe('background')
  expect(restRefusal('busy')).toBe('working')
})

describe('the strip', () => {
  it('says what the design says', () => {
    expect(words(after('idle', 'working'))).toBe('Review finished. Watering closes after its last answer.')
    const closing = stripView(after('idle', 'working', 'idle'))
    expect(closing).toMatchObject({ before: 'Review finished. ', after: ' closes in ', until: 61_000, keep: true, open: 'plain' })
  })
  it.each(['unsure', 'needs-you', 'working', 'draft', 'background', 'ended'] as const)('says why the tab stays open: %s', (stays) => {
    const view = stripView({ ...END, phase: 'stays', stays })
    expect(view).toMatchObject({ dismiss: true, keep: false })
    expect(view?.after).toMatch(/^ stays open: .+\.$/)
  })
  it.each(['exited', 'draft', 'other-session', 'closed', 'not-ready', 'failed'] as const)('does not speak of comments when the end did not go: %s', (reason) => {
    const view = stripView({ ...END, phase: 'refused', reason })
    expect(view?.after).not.toContain('comments')
    expect(view?.after).toContain('review')
  })
})
