import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentInputBox } from 'pomade-kit/scanners'

import { inputState, submitMessage, TYPED_SETTLE_MS, type SubmitTerm } from './agent-submit'

const EMPTY: AgentInputBox = { typed: false, stash: 'free' }
const DRAFT: AgentInputBox = { typed: true, stash: 'free' }
const PASTED = '\x1b[200~Go\x1b[201~\r'

/** A terminal whose agent sits at `box`; what is written, and whether the user's input is held, is recorded. */
function terminal(over: Partial<SubmitTerm> & { box?: AgentInputBox | null } = {}) {
  const t = { box: over.box === undefined ? EMPTY : over.box, written: [] as string[], held: false, heldAtWrite: [] as boolean[] }
  const term: SubmitTerm = {
    alive: () => true,
    agentRuns: () => true,
    agentInFront: () => Promise.resolve(true),
    settled: () => Promise.resolve(),
    inputBox: () => t.box,
    waits: () => false,
    sinceTyped: () => 60_000,
    sending: () => false,
    write: (data) => {
      t.written.push(data)
      t.heldAtWrite.push(t.held)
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

async function run(term: SubmitTerm): Promise<string> {
  const outcome = submitMessage(term, 'Go')
  await vi.advanceTimersByTimeAsync(3000)
  return outcome
}

describe('submitMessage', () => {
  it('writes the message and its Enter at once into the empty input box, the user\'s input held meanwhile', async () => {
    const { t, term } = terminal()
    expect(await run(term)).toBe('sent')
    expect(t.written).toEqual([PASTED])
    expect(t.heldAtWrite).toEqual([true])
    expect(t.held).toBe(false)
  })

  it.each<[string, Partial<SubmitTerm> & { box?: AgentInputBox | null }]>([
    ['exited', { alive: () => false }],
    ['no-agent', { agentRuns: () => false }],
    ['no-agent', { agentInFront: () => Promise.resolve(false) }],
    ['waits', { box: null, waits: () => true }],
    ['no-input', { box: null }],
    ['no-input', { sending: () => true }],
    ['typing', { sinceTyped: () => TYPED_SETTLE_MS - 1 }],
    ['draft', { box: { typed: true, stash: 'taken' } }],
    ['draft', { box: { typed: true, stash: 'none' } }]
  ])('types nothing: %s', async (outcome, over) => {
    const { t, term } = terminal(over)
    expect(await run(term)).toBe(outcome)
    expect(t.written).toEqual([])
    expect(t.held).toBe(false)
  })

  it('sets a draft aside first, and waits until the box is empty', async () => {
    const { t, term } = terminal({ box: DRAFT })
    setTimeout(() => (t.box = { typed: false, stash: 'taken' }), 200)
    expect(await run(term)).toBe('sent')
    expect(t.written).toEqual(['\x13', PASTED])
  })

  it('a draft that stays after the key is a refusal', async () => {
    const { t, term } = terminal({ box: DRAFT })
    expect(await run(term)).toBe('draft')
    expect(t.written).toEqual(['\x13'])
  })

  it('no key goes to a shell that took over under a draft still on screen', async () => {
    const { t, term } = terminal({ box: DRAFT, agentInFront: () => Promise.resolve(false) })
    expect(await run(term)).toBe('no-agent')
    expect(t.written).toEqual([])
  })

  it('a prompt that comes up during the last wait gets nothing', async () => {
    const { t, term } = terminal({ waits: () => true })
    term.agentInFront = () => {
      t.box = null
      return Promise.resolve(true)
    }
    expect(await run(term)).toBe('waits')
    expect(t.written).toEqual([])
  })

  it('an agent that ends during the last wait gets nothing', async () => {
    let runs = true
    const { t, term } = terminal({ agentRuns: () => runs })
    term.agentInFront = () => {
      runs = false
      return Promise.resolve(true)
    }
    expect(await run(term)).toBe('no-agent')
    expect(t.written).toEqual([])
  })
})

describe('submitMessage, typed and left unsent', () => {
  it('writes the text as one paste without an Enter', async () => {
    const { t, term } = terminal()
    const outcome = submitMessage(term, 'Quote\n> one\n\n', 'type')
    await vi.advanceTimersByTimeAsync(3000)
    expect(await outcome).toBe('sent')
    expect(t.written).toEqual(['\x1b[200~Quote\n> one\n\n\x1b[201~'])
  })

  it('never sets a draft aside: the draft is the user\'s, and nothing would bring it back', async () => {
    const { t, term } = terminal({ box: DRAFT })
    const outcome = submitMessage(term, 'Go', 'type')
    await vi.advanceTimersByTimeAsync(3000)
    expect(await outcome).toBe('draft')
    expect(t.written).toEqual([])
  })
})

describe('inputState — what a try would come to, typing nothing', () => {
  it.each<[string, Partial<SubmitTerm> & { box?: AgentInputBox | null }]>([
    ['ready', {}],
    ['ready', { box: DRAFT }],
    ['draft', { box: { typed: true, stash: 'none' } }],
    ['exited', { alive: () => false }],
    ['no-agent', { agentRuns: () => false }],
    ['waits', { box: null, waits: () => true }],
    ['no-input', { box: null }],
    ['no-input', { sending: () => true }],
    ['typing', { sinceTyped: () => TYPED_SETTLE_MS - 1 }]
  ])('%s', async (state, over) => {
    const { t, term } = terminal(over)
    const read = inputState(term)
    await vi.advanceTimersByTimeAsync(100)
    expect(await read).toBe(state)
    expect(t.written).toEqual([])
    expect(t.held).toBe(false)
  })
})
