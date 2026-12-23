import { describe, expect, it } from 'vitest'

import type { WorkingAgent } from 'pomade-kit/protocol'

import type { TerminalTab } from '@shared/types'
import { atWorkPhrase, CREWMATE, FIRST_MATE, groupAtWork, keepsSession, runningPhrase } from './quit-model'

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
    expect(runningPhrase({ agents: 2, terminals: 3 })).toBe(
      '2 agents and 3 terminals are still running. Quitting ends them and loses their context.'
    )
    expect(runningPhrase({ agents: 0, terminals: 1 })).toBe(
      '1 terminal is still running. Quitting ends it and loses its context.'
    )
  })
})

/** The workspace of the examples, in its order. */
const PROJECTS = ['Workspace', 'QuizLab', 'Notes', 'Recipes'].map((name) => ({ id: name.toLowerCase(), name }))
const GROUPS = ['Tools', 'Study', 'Notes'].map((name) => ({ id: name.toLowerCase(), name }))

type Words = Pick<WorkingAgent, 'label' | 'labelMany'>
const inProject = (id: string, words: Words = CREWMATE): WorkingAgent => ({ place: { project: id }, ...words })
const ofGroup = (id: string, words: Words = FIRST_MATE): WorkingAgent => ({ place: { group: id }, ...words })
const phrase = (...agents: WorkingAgent[]): string => atWorkPhrase(groupAtWork(agents, PROJECTS, GROUPS))

describe('atWorkPhrase', () => {
  it('is empty when nobody is at work', () => {
    expect(phrase()).toBe('')
  })
  it('names one crewmate and one first mate apart', () => {
    expect(phrase(inProject('quizlab'), ofGroup('tools'))).toBe(
      '1 crewmate is in the middle of work: 1 in QuizLab. So is the first mate of Tools. They are cut off, and you can continue them after the next start.'
    )
  })
  it('names several crewmates and several first mates apart, the groups in the order given', () => {
    expect(
      phrase(inProject('quizlab'), inProject('quizlab'), inProject('notes'), ofGroup('tools'), ofGroup('study'))
    ).toBe(
      '3 crewmates are in the middle of work: 2 in QuizLab, 1 in Notes. So are the first mates of Tools and Study. They are cut off, and you can continue them after the next start.'
    )
  })
  it('names a lone first mate without counting it as a crewmate', () => {
    expect(phrase(ofGroup('tools'))).toBe(
      'The first mate of Tools is in the middle of work. It is cut off, and you can continue it after the next start.'
    )
  })
  it('names several first mates with no crewmate, three or more as a list', () => {
    expect(phrase(ofGroup('tools'), ofGroup('study'))).toBe(
      'The first mates of Tools and Study are in the middle of work. They are cut off, and you can continue them after the next start.'
    )
    expect(phrase(ofGroup('tools'), ofGroup('study'), ofGroup('notes'))).toBe(
      'The first mates of Tools, Study and Notes are in the middle of work. They are cut off, and you can continue them after the next start.'
    )
  })
  it('counts crewmates per project when no first mate is at work', () => {
    expect(
      phrase(inProject('quizlab'), inProject('quizlab'), inProject('notes'))
    ).toBe('3 crewmates are in the middle of work: 2 in QuizLab, 1 in Notes. They are cut off, and you can continue them after the next start.')
  })
  it('speaks of one crewmate in the singular', () => {
    expect(phrase(inProject('quizlab'))).toBe(
      '1 crewmate is in the middle of work: 1 in QuizLab. It is cut off, and you can continue it after the next start.'
    )
  })
  it('agents an app reports join those of the tabs: the same words are one count, the places in workspace order', () => {
    // 3 + 1 crewmates and a first mate in tabs; the rest reported.
    expect(
      phrase(
        inProject('notes'), inProject('notes'), inProject('notes'), inProject('quizlab'), ofGroup('study'),
        ...Array.from({ length: 4 }, () => inProject('quizlab', { label: 'crewmate', labelMany: 'crewmates' })),
        ofGroup('tools', { label: 'first mate', labelMany: 'first mates' })
      )
    ).toBe(
      '8 crewmates are in the middle of work: 5 in QuizLab, 3 in Notes. So are the first mates of Tools and Study. They are cut off, and you can continue them after the next start.'
    )
  })
  it('gives other words a sentence of the same shape', () => {
    const reviewer = { label: 'reviewer', labelMany: 'reviewers' }
    expect(phrase(inProject('notes', reviewer))).toBe(
      '1 reviewer is in the middle of work: 1 in Notes. It is cut off, and you can continue it after the next start.'
    )
    expect(phrase(inProject('quizlab'), ofGroup('tools'), inProject('notes', reviewer), inProject('notes', reviewer), ofGroup('study', reviewer))).toBe(
      '1 crewmate is in the middle of work: 1 in QuizLab. So are 2 reviewers: 2 in Notes. So is the first mate of Tools. So is the reviewer of Study. They are cut off, and you can continue them after the next start.'
    )
  })
  it('two of one kind in one group are plural, the group named once', () => {
    expect(phrase(ofGroup('tools'), ofGroup('tools'))).toBe(
      'The first mates of Tools are in the middle of work. They are cut off, and you can continue them after the next start.'
    )
  })
  it('counts an agent whose project or group is gone, with no place', () => {
    expect(phrase(inProject('quizlab'), inProject('gone'))).toBe(
      '2 crewmates are in the middle of work: 1 in QuizLab. They are cut off, and you can continue them after the next start.'
    )
    expect(phrase(ofGroup('gone'))).toBe(
      '1 first mate is in the middle of work. It is cut off, and you can continue it after the next start.'
    )
  })
  it('names the Workspace project like any other', () => {
    expect(phrase(inProject('workspace'))).toContain('1 crewmate is in the middle of work: 1 in Workspace.')
  })
})
