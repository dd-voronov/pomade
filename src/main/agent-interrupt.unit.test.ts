import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentInputBox, AgentState } from 'pomade-kit/scanners'

import { INTERRUPT_KEY, INTERRUPT_WAIT_MS, interruptAgent, MAX_PRESSES, REPRESS_MS, type InterruptTerm } from './agent-interrupt'

const EMPTY: AgentInputBox = { typed: false, stash: 'free' }
const TYPED: AgentInputBox = { typed: true, stash: 'free' }
const WORKING: AgentState = { kind: 'working' }
const IDLE: AgentState = { kind: 'idle', background: false }
const wait = (prompt: 'permission' | 'question' | 'trust' | 'consent' | 'background' | 'unknown'): AgentState => ({ kind: 'waiting', prompt, lines: [] })

/** What the agent does with each press: its state and input box once the key is read, `ms` later. */
type Reaction = { state: AgentState; box: AgentInputBox | null; ms?: number }

/** A terminal whose agent is at `state` with `box`, and reacts to the presses in order (`reactions`); every
 *  write is recorded with its time, and whether the user's input was held then. */
function terminal(state: AgentState, box: AgentInputBox | null, reactions: Reaction[] = [], over: Partial<InterruptTerm> = {}) {
  const t = { state, box, written: [] as [number, string][], held: false, heldAtWrite: [] as boolean[], untouched: true }
  const start = Date.now()
  const term: InterruptTerm = {
    alive: () => true,
    agentRuns: () => true,
    agentInFront: () => Promise.resolve(true),
    settled: () => Promise.resolve(),
    state: () => t.state,
    inputBox: () => t.box,
    sending: () => false,
    untouchedSincePomadeSent: () => t.untouched,
    write: (data) => {
      t.written.push([Date.now() - start, data])
      t.heldAtWrite.push(t.held)
      const next = reactions.shift()
      if (next) {
        setTimeout(() => {
          t.state = next.state
          t.box = next.box
        }, next.ms ?? 100)
      }
    },
    hold: () => {
      t.held = true
      return () => {
        t.held = false
      }
    },
    ...over
  }
  return { t, term }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

async function run(term: InterruptTerm): Promise<string> {
  const outcome = interruptAgent(term)
  await vi.advanceTimersByTimeAsync(INTERRUPT_WAIT_MS + 3000)
  return outcome
}

const keys = (t: { written: [number, string][] }): string[] => t.written.map(([, k]) => k)

describe('interruptAgent', () => {
  it('a working agent: one Esc, and it answers once the agent rests at its empty prompt', async () => {
    const { t, term } = terminal(WORKING, EMPTY, [{ state: IDLE, box: EMPTY, ms: 560 }])
    expect(await run(term)).toBe('interrupted')
    expect(keys(t)).toEqual([INTERRUPT_KEY])
  })

  it.each([['permission'], ['question']] as const)('an agent at a %s prompt is on a turn: one Esc answers it No and the turn ends', async (prompt) => {
    const { t, term } = terminal(wait(prompt), null, [{ state: IDLE, box: EMPTY, ms: 590 }])
    expect(await run(term)).toBe('interrupted')
    expect(keys(t)).toEqual([INTERRUPT_KEY])
  })

  it('text the user typed during the turn stays: the box held it before the key', async () => {
    const { t, term } = terminal(WORKING, TYPED, [{ state: wait('unknown'), box: TYPED }])
    expect(await run(term)).toBe('interrupted')
    expect(keys(t)).toEqual([INTERRUPT_KEY])
  })

  it.each<[string, AgentState, AgentInputBox | null]>([
    ['idle', IDLE, EMPTY],
    ['idle', { kind: 'idle', background: true }, EMPTY],
    ['idle', wait('unknown'), TYPED],
    ['idle', { kind: 'unknown' }, EMPTY],
    ['waits', wait('trust'), null],
    ['waits', wait('consent'), null],
    ['waits', wait('background'), null],
    ['waits', wait('unknown'), null],
    ['waits', { kind: 'unknown' }, null]
  ])('presses nothing: %s at %j', async (outcome, state, box) => {
    const { t, term } = terminal(state, box)
    expect(await run(term)).toBe(outcome)
    expect(t.written).toEqual([])
  })

  it.each<[string, Partial<InterruptTerm>]>([
    ['exited', { alive: () => false }],
    ['no-agent', { agentRuns: () => false }],
    ['no-agent', { agentInFront: () => Promise.resolve(false) }]
  ])('presses nothing without an agent in front: %s', async (outcome, over) => {
    const { t, term } = terminal(WORKING, EMPTY, [], over)
    expect(await run(term)).toBe(outcome)
    expect(t.written).toEqual([])
  })

  it('a message just handed over is read first: the key waits until the agent has shown it', async () => {
    let sending = true
    setTimeout(() => (sending = false), 400)
    const { t, term } = terminal(WORKING, EMPTY, [{ state: IDLE, box: EMPTY }], { sending: () => sending })
    expect(await run(term)).toBe('interrupted')
    expect(t.written.map(([ms]) => ms >= 400)).toEqual([true])
  })

  it('a queued message that becomes the next turn: one more press, never sooner than REPRESS_MS after the last', async () => {
    const { t, term } = terminal(WORKING, EMPTY, [
      { state: WORKING, box: EMPTY },
      { state: IDLE, box: EMPTY, ms: 300 }
    ])
    expect(await run(term)).toBe('interrupted')
    expect(keys(t)).toEqual([INTERRUPT_KEY, INTERRUPT_KEY])
    expect(t.written[1]![0] - t.written[0]![0]).toBeGreaterThanOrEqual(REPRESS_MS)
  })

  it('a turn that does not end: at most MAX_PRESSES presses, REPRESS_MS apart, then working', async () => {
    const { t, term } = terminal(WORKING, EMPTY)
    expect(await run(term)).toBe('working')
    expect(keys(t)).toEqual(Array(MAX_PRESSES).fill(INTERRUPT_KEY))
    for (let i = 1; i < t.written.length; i++) expect(t.written[i]![0] - t.written[i - 1]![0]).toBeGreaterThanOrEqual(REPRESS_MS)
  })

  it('a turn that turns into a screen outside a turn is never pressed again', async () => {
    const { t, term } = terminal(WORKING, EMPTY, [{ state: wait('trust'), box: null }])
    expect(await run(term)).toBe('waits')
    expect(keys(t)).toEqual([INTERRUPT_KEY])
  })

  it("claude's unanswered message, back in the box, is cleared with its two Esc when Pomade handed it over, the user's input held", async () => {
    const { t, term } = terminal(WORKING, EMPTY, [
      { state: wait('unknown'), box: TYPED, ms: 560 },
      { state: wait('unknown'), box: TYPED, ms: 50 },
      { state: IDLE, box: EMPTY, ms: 100 }
    ])
    expect(await run(term)).toBe('interrupted')
    expect(keys(t)).toEqual([INTERRUPT_KEY, INTERRUPT_KEY, INTERRUPT_KEY])
    expect(t.heldAtWrite).toEqual([false, true, true])
    expect(t.written[2]![0] - t.written[1]![0]).toBeLessThan(800)
    expect(t.held).toBe(false)
    expect(t.box).toEqual(EMPTY)
  })

  it('after a clear it answers once the agent reads as idle, so a close right after finds it at rest', async () => {
    const { t, term } = terminal(WORKING, EMPTY, [
      { state: wait('unknown'), box: TYPED },
      { state: wait('unknown'), box: TYPED, ms: 50 },
      { state: wait('unknown'), box: EMPTY, ms: 50 }
    ])
    // The scanner reports idle once it holds: 500 ms after the box is empty.
    const outcome = interruptAgent(term)
    let answered = false
    void outcome.then(() => (answered = true))
    await vi.advanceTimersByTimeAsync(700)
    expect(t.box).toEqual(EMPTY)
    expect(answered).toBe(false)
    t.state = IDLE
    await vi.advanceTimersByTimeAsync(100)
    expect(answered).toBe(true)
    expect(await outcome).toBe('interrupted')
  })

  it('a message back in the box stays when the user typed into the terminal since Pomade last handed one over', async () => {
    const { t, term } = terminal(WORKING, EMPTY, [{ state: wait('unknown'), box: TYPED }])
    t.untouched = false
    expect(await run(term)).toBe('interrupted')
    expect(keys(t)).toEqual([INTERRUPT_KEY])
  })

  it('a message back in the box stays when the box was out of sight or had a text set aside before the key', async () => {
    for (const before of [null, { typed: false, stash: 'taken' } as const]) {
      const { t, term } = terminal(before === null ? wait('permission') : WORKING, before, [{ state: wait('unknown'), box: TYPED }])
      expect(await run(term)).toBe('interrupted')
      expect(keys(t)).toEqual([INTERRUPT_KEY])
    }
  })

  it('a clear that does not take leaves the box as it is after two presses', async () => {
    const { t, term } = terminal(WORKING, EMPTY, [{ state: wait('unknown'), box: TYPED }])
    expect(await run(term)).toBe('interrupted')
    expect(keys(t)).toEqual([INTERRUPT_KEY, INTERRUPT_KEY, INTERRUPT_KEY])
    expect(t.box).toEqual(TYPED)
  })
})
