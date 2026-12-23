// Pomade — T-396: an agent started with words waits for its input box, not for a fixed time; one that never
// shows it gives up after a bound, which a dialog up meanwhile does not use up.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PtyInputState, TerminalTab } from '@shared/types'

let states: PtyInputState[] = []
const inputState = vi.fn(async (): Promise<PtyInputState> => states.shift() ?? 'no-input')
/** The preload API: `pty.inputState` as the test sets it; a subscription answers its unsubscribe, any other
 *  call nothing. */
const api = (path: string): unknown =>
  new Proxy(() => undefined, {
    get: (_t, key: string) => (path === 'pomade.pty' && key === 'inputState' ? inputState : api(`${path}.${key}`)),
    apply: () => (/\.on[A-Z]/.test(path) ? () => undefined : Promise.resolve(undefined))
  })
vi.stubGlobal('window', { pomade: api('pomade') })

const { useTabsStore } = await import('../../stores/tabs-store')
const { awaitAgentInput, START_MAX_MS } = await import('./first-message')

const tab = { id: 'tab-1', projectId: 'p', kind: 'agent', status: 'live', termId: 't-1', title: 'claude', cwd: 'p' } as TerminalTab

type Result = TerminalTab | 'gone' | 'late' | 'waiting'

/** Start `awaitAgentInput`; read what it came to so far with the returned function. */
function start(): () => Result {
  let result: Result = 'waiting'
  void awaitAgentInput('t-1').then((r) => (result = r))
  return () => result
}

describe('awaitAgentInput', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    states = []
    inputState.mockClear()
    useTabsStore.setState({ tabsByProject: { p: [tab] } })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('waits as long as the agent starts, and answers once its box takes text', async () => {
    states = [...Array<PtyInputState>(20).fill('no-agent'), ...Array<PtyInputState>(20).fill('no-input'), 'ready']
    const result = start()
    await vi.advanceTimersByTimeAsync(7000)
    expect(result()).toBe(tab)
    expect(inputState).toHaveBeenCalledTimes(41)
  })

  it('a box with a draft takes text too: the try says whether it can be set aside', async () => {
    states = ['draft']
    const result = start()
    await vi.advanceTimersByTimeAsync(100)
    expect(result()).toBe(tab)
  })

  it('gone: the shell ended', async () => {
    states = ['exited']
    const result = start()
    await vi.advanceTimersByTimeAsync(100)
    expect(result()).toBe('gone')
  })

  it('gone: the agent ended, and its tab is a terminal again', async () => {
    const result = start()
    await vi.advanceTimersByTimeAsync(1000)
    useTabsStore.setState({ tabsByProject: { p: [{ ...tab, kind: 'terminal' }] } })
    await vi.advanceTimersByTimeAsync(300)
    expect(result()).toBe('gone')
  })

  it('late: neither its box nor a dialog for the bound, 30 s', async () => {
    expect(START_MAX_MS).toBe(30_000)
    const result = start()
    await vi.advanceTimersByTimeAsync(START_MAX_MS - 500)
    expect(result()).toBe('waiting')
    await vi.advanceTimersByTimeAsync(1000)
    expect(result()).toBe('late')
  })

  it('the time a dialog is up does not count', async () => {
    states = [...Array<PtyInputState>(150).fill('no-input'), ...Array<PtyInputState>(150).fill('waits')]
    const result = start()
    await vi.advanceTimersByTimeAsync(START_MAX_MS + 10_000)
    expect(result()).toBe('waiting')
    states = ['ready']
    await vi.advanceTimersByTimeAsync(300)
    expect(result()).toBe(tab)
  })
})
