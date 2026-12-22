import { describe, expect, it } from 'vitest'

import type { TerminalTab } from '@shared/types'
import { crewmatesPhrase, keepsSession, runningPhrase } from './quit-model'

const agent = (patch: Partial<TerminalTab>): TerminalTab =>
  ({ id: 't1', kind: 'agent', title: 'claude', termId: 'p1', status: 'live', ...patch }) as TerminalTab

describe('keepsSession', () => {
  it('a bound session is kept: the revive resumes it', () => {
    expect(keepsSession(agent({ resumeSessionId: 's1', bindState: 'bound' }))).toBe(true)
    expect(keepsSession(agent({ resumeSessionId: 's1' }))).toBe(true)
  })
  it('no session id, or an unbound one, is lost', () => {
    expect(keepsSession(agent({}))).toBe(false)
    expect(keepsSession(agent({ resumeSessionId: 's1', bindState: 'unbound' }))).toBe(false)
  })
})

describe('runningPhrase', () => {
  it('names agents and terminals, with the verb and pronouns of the count', () => {
    expect(runningPhrase({ agents: 2, terminals: 3, crewByProject: [], groupsAtWork: [] })).toBe(
      '2 agents and 3 terminals are still running. Quitting ends them and loses their context.'
    )
    expect(runningPhrase({ agents: 0, terminals: 1, crewByProject: [], groupsAtWork: [] })).toBe(
      '1 terminal is still running. Quitting ends it and loses its context.'
    )
  })
})

describe('crewmatesPhrase', () => {
  it('is empty when no crewmate is at work', () => {
    expect(crewmatesPhrase({ crewByProject: [], groupsAtWork: [] })).toBe('')
  })
  it('counts crewmates per project, then each group session as the first mate of its group', () => {
    expect(
      crewmatesPhrase({ crewByProject: [{ name: 'QuizLab', count: 2 }, { name: 'Notes', count: 1 }], groupsAtWork: ['Tools'] })
    ).toBe('4 crewmates are in the middle of work: 2 in QuizLab, 1 in Notes, the first mate of Tools. They are cut off, and you can continue them after the next start.')
  })
  it('speaks of one crewmate in the singular', () => {
    expect(crewmatesPhrase({ crewByProject: [{ name: 'QuizLab', count: 1 }], groupsAtWork: [] })).toBe(
      '1 crewmate is in the middle of work: 1 in QuizLab. It is cut off, and you can continue it after the next start.'
    )
  })
})
