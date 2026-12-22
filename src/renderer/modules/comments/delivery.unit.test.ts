// T-387 — what the strip says about comments that were sent, from the session's states alone.
import type { AgentTabState } from 'pomade-kit/protocol'
import { describe, expect, it } from 'vitest'

import { follow, isPending, isWaiting, sent, stripView, type Delivery, type DeliveryPhase } from './delivery'
import { placeBeside } from './use-beside'

const SENDING: Delivery = {
  id: 'd',
  tabId: 't',
  sessionId: 's',
  title: 'Watering',
  phase: 'sending',
  ns: [1],
  counts: [1],
  resolved: [],
  note: '',
  end: null,
  ours: false,
  lull: false,
  waited: false,
  cancelled: false
}

function phases(at: AgentTabState, ...then: (AgentTabState | 'lull-over')[]): DeliveryPhase[] {
  let d = sent(SENDING, at)
  const seen = [d.phase]
  for (const now of then) {
    d = follow(d, now)
    seen.push(d.phase)
  }
  return seen
}

const words = (d: Delivery): string => {
  const view = stripView(d)
  return view ? `${view.before}${view.title}${view.after}` : ''
}

describe('after a send to an idle session', () => {
  it('the turn that begins is the comments’, and its end the reply', () => {
    expect(phases('idle', 'idle', 'working', 'idle')).toEqual(['sent', 'sent', 'working', 'replied'])
  })
  it('a question in the middle is not the end', () => {
    expect(phases('idle', 'working', 'needs-you', 'working', 'idle')).toEqual(['sent', 'working', 'asks', 'working', 'replied'])
  })
  it('a reply stays one, whatever the session does later', () => {
    expect(phases('idle', 'working', 'idle', 'working', 'exited').at(-1)).toBe('replied')
  })
})

describe('after a send to a working session', () => {
  it('the end of the turn in progress is not called a reply', () => {
    expect(phases('working', 'idle', 'lull-over')).toEqual(['queued', 'queued', 'finished'])
  })
  it('work again after a short pause is the comments’ turn', () => {
    expect(phases('working', 'idle', 'working', 'lull-over', 'idle')).toEqual(['queued', 'queued', 'working', 'working', 'replied'])
  })
  it('a question belongs to the turn in progress', () => {
    expect(phases('working', 'needs-you', 'working', 'idle', 'lull-over')).toEqual(['queued', 'asks', 'queued', 'queued', 'finished'])
  })
})

it('a session that ends is said to have ended, never to have replied', () => {
  expect(phases('idle', 'working', 'exited').at(-1)).toBe('ended')
  expect(phases('working', 'exited').at(-1)).toBe('ended')
})

describe('the strip', () => {
  it('says what the design says', () => {
    expect(words({ ...SENDING, phase: 'working' })).toBe('Watering is working on your comments.')
    expect(words({ ...SENDING, phase: 'replied' })).toBe('Watering replied. Read its answer first, it may have questions.')
    expect(words({ ...SENDING, phase: 'waiting' })).toBe('Watering needs you. Your comments go after you answer it.')
  })
  it('stays while a waiting delivery is tried again, and goes with "Don’t send"', () => {
    const again: Delivery = { ...SENDING, waited: true }
    expect(stripView(SENDING)).toBeNull()
    expect(stripView(again)?.cancel).toBe(true)
    expect(isWaiting(again)).toBe(true)
    const cancelled = { ...again, cancelled: true }
    expect(stripView(cancelled)).toBeNull()
    expect(isPending(cancelled)).toBe(true)
  })
  it.each(['exited', 'draft', 'other-session', 'closed', 'not-ready', 'too-long', 'failed'] as const)('gives a reason for %s', (reason) => {
    const view = stripView({ ...SENDING, phase: 'refused', reason, detail: 'x' })
    expect(view?.dismiss).toBe(true)
    expect(`${view?.before}${view?.after}`).toMatch(/not sent|did not get|send your comments again/)
  })
})

describe('placeBeside', () => {
  const view = { width: 800, height: 600 }
  const size = { width: 320, height: 100 }
  it('goes under the spot, above it without room, and stays in the window', () => {
    expect(placeBeside({ left: 100, top: 80, bottom: 100 }, size, view)).toEqual({ left: 100, top: 106 })
    expect(placeBeside({ left: 100, top: 560, bottom: 580 }, size, view)).toEqual({ left: 100, top: 454 })
    expect(placeBeside({ left: 790, top: 80, bottom: 100 }, size, view).left).toBe(472)
  })
})

describe('a session that is started or resumed for the comments (T-388)', () => {
  const starting: Delivery = { ...SENDING, phase: 'starting', tabId: '' }

  it('is on its way: it can be called off, and opened once it has a tab', () => {
    expect(isPending(starting)).toBe(true)
    expect(words(starting)).toBe('Watering is starting. Your comments go as soon as it is ready.')
    expect(stripView(starting)).toMatchObject({ cancel: true, open: null })
    expect(stripView({ ...starting, tabId: 't' })).toMatchObject({ open: 'plain' })
  })

  it('needs the user while it asks', () => {
    const asks = { ...starting, tabId: 't', waited: true }
    expect(isWaiting(asks)).toBe(true)
    expect(words(asks)).toBe('Watering needs you. Your comments go after you answer it.')
  })

  it('says why it did not start', () => {
    const failed: Delivery = { ...starting, phase: 'refused', reason: 'not-started' }
    expect(words(failed)).toBe('Watering did not start. Your comments were not sent.')
    expect(words({ ...failed, detail: 'No agent.' })).toBe('Watering did not start: No agent. Your comments were not sent.')
  })
})
