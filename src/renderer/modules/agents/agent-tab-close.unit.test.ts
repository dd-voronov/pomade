// T-393, T-406 — which agents an app's `agentTabs.close` leaves running, by what `pty.agentRest` read and the tab's state.

import { describe, expect, it } from 'vitest'

import type { AgentTabState } from 'pomade-kit/protocol'
import type { AgentRest } from '@shared/types'
import { closeRefusal } from './agent-tab-close'

describe('closeRefusal', () => {
  const states: AgentTabState[] = ['idle', 'working', 'needs-you', 'exited']

  it('closes an agent that rests, whatever state the tab last showed', () => {
    for (const state of states) expect(closeRefusal('rests', state)).toBeNull()
  })

  it("keeps the user's unsent text: draft", () => {
    for (const state of states) expect(closeRefusal('draft', state)).toBe('draft')
  })

  it('keeps work the turn started: working', () => {
    for (const state of states) expect(closeRefusal('background', state)).toBe('working')
  })

  it('with endBackgroundWork, closes an agent whose turn is over and whose background work still goes (T-406)', () => {
    for (const state of states) expect(closeRefusal('background', state, true)).toBeNull()
  })

  it('with endBackgroundWork, still keeps a turn, a wait and a draft', () => {
    const got = states.map((state) => [state, closeRefusal('busy', state, true), closeRefusal('draft', state, true)])
    expect(got).toEqual([
      ['idle', 'working', 'draft'],
      ['working', 'working', 'draft'],
      ['needs-you', 'needs-you', 'draft'],
      ['exited', 'working', 'draft']
    ])
  })

  it('a busy agent: needs-you while it waits for the user, working otherwise', () => {
    const got = states.map((state) => [state, closeRefusal('busy' satisfies AgentRest, state)])
    expect(got).toEqual([
      ['idle', 'working'],
      ['working', 'working'],
      ['needs-you', 'needs-you'],
      ['exited', 'working']
    ])
  })
})
