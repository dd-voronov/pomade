// T-388 — the choice of a session for comments: where it leads, what the picker lists and finds, and the
// agent of a new session.
import type { AgentTabInfo } from 'pomade-kit/protocol'
import { describe, expect, it } from 'vitest'

import type { ProjectSession } from '@shared/project-sessions'
import { findSessions, lastUsedAgent, otherSessions, tabChoice, targetOf, type SessionList } from './session-choice'

const tab = (tabId: string, over: Partial<AgentTabInfo> = {}): AgentTabInfo => ({
  tabId,
  projectId: 'p',
  agentId: 'claude',
  cwd: '/ws/garden',
  launchedAt: null,
  sessionId: null,
  title: tabId,
  titleSource: 'default',
  unnamed: false,
  state: 'idle',
  ...over
})
const session = (id: string, over: Partial<ProjectSession> = {}): ProjectSession => ({
  id,
  agentId: 'claude',
  title: id,
  status: 'active',
  cwd: '/ws/garden',
  at: 1,
  reported: null,
  ...over
})
const app = (...sessions: ProjectSession[]): SessionList => ({ from: 'app', sessions })
const ids = (sessions: ProjectSession[]): string[] => sessions.map((s) => s.id)

describe('where a choice leads', () => {
  it('nothing chosen: a new session of the agent filled in', () => {
    expect(targetOf(null, [], 'codex')).toEqual({ kind: 'new', agentId: 'codex' })
    expect(targetOf({ kind: 'new', agentId: 'claude' }, [], 'codex')).toEqual({ kind: 'new', agentId: 'claude' })
  })

  it('a session: its tab, wherever the session is open now, else the session itself', () => {
    const choice = tabChoice(tab('t', { sessionId: 's' }))
    expect(targetOf(choice, [tab('t', { sessionId: 's' })], null)).toMatchObject({ kind: 'tab', tab: { tabId: 't' } })
    expect(targetOf(choice, [tab('u', { sessionId: 's' })], null)).toMatchObject({ kind: 'tab', tab: { tabId: 'u' } })
    expect(targetOf(choice, [tab('t', { sessionId: 's', state: 'exited' })], null)).toMatchObject({ kind: 'session', id: 's' })
    expect(targetOf(choice, [], null)).toEqual({ kind: 'session', id: 's', agentId: 'claude', title: 't', cwd: '/ws/garden' })
  })

  it('a tab that closed before its session was known: a new session again', () => {
    expect(targetOf(tabChoice(tab('t')), [tab('other')], 'claude')).toEqual({ kind: 'new', agentId: 'claude' })
  })

  it('keeps the session known of a tab that does not say it now', () => {
    const before = tabChoice(tab('t', { sessionId: 's' }))
    expect(tabChoice(tab('t'), before)).toMatchObject({ sessionId: 's' })
    expect(tabChoice(tab('u'), before)).toMatchObject({ sessionId: null })
  })
})

describe('the other sessions', () => {
  it('the Active ones without an open tab, the last active first, 10 at most', () => {
    const list = app(session('open', { at: 99 }), session('held', { status: 'on-hold' }), session('old', { at: 1 }), session('new', { at: 5 }))
    expect(ids(otherSessions(list, [tab('t', { sessionId: 'open' })]))).toEqual(['new', 'old'])
    expect(otherSessions(app(...Array.from({ length: 12 }, (_, i) => session(`s${i}`))), [])).toHaveLength(10)
  })

  it('all of a history, which knows no status', () => {
    expect(ids(otherSessions({ from: 'history', sessions: [session('a', { status: null })] }, []))).toEqual(['a'])
  })

  it('a search looks in all of them, by every word, in the name and the agent', () => {
    const list = app(session('Drip line', { status: 'done', at: 1 }), session('Drip valves', { status: 'on-hold', at: 2, agentId: 'codex' }), session('Beds'))
    expect(ids(findSessions(list, ' drip ', []))).toEqual(['Drip valves', 'Drip line'])
    expect(ids(findSessions(list, 'codex DRIP', []))).toEqual(['Drip valves'])
    expect(findSessions(list, 'frost', [])).toEqual([])
  })

  it('one that an app runs only by its search, and only while a live tab shows it', () => {
    const list = app(session('mate', { reported: { app: 'harbor', page: null } }), session('own'))
    const found = (...tabs: AgentTabInfo[]): string[] => ids(findSessions(list, 'claude', tabs)).sort()
    expect(ids(otherSessions(list, []))).toEqual(['own'])
    expect(found()).toEqual(['own'])
    expect(found(tab('t', { sessionId: 'mate' }))).toEqual(['mate', 'own'])
    expect(found(tab('t', { sessionId: 'mate', state: 'exited' }))).toEqual(['own'])
    expect(found(tab('t', { sessionId: 'mate', groupId: 'g' }))).toEqual(['own'])
  })
})

describe('the agent filled in', () => {
  const agents = ['claude', 'codex', 'garden']

  it('the one used last, of those the project shows', () => {
    expect(lastUsedAgent(agents, [], app(session('a', { at: 5, agentId: 'codex' }), session('b', { at: 9, agentId: 'gone' })))).toBe('codex')
    expect(lastUsedAgent(agents, [], null)).toBe('claude')
    expect(lastUsedAgent([], [], null)).toBeNull()
  })

  it('a tab counts by its launch only while its session is not listed', () => {
    const list = app(session('a', { at: 5, agentId: 'codex' }), session('b', { at: 3 }))
    const launchedAt = '2026-11-02T08:00:00Z'
    expect(lastUsedAgent(agents, [tab('t', { sessionId: 'b', launchedAt })], list)).toBe('codex')
    expect(lastUsedAgent(agents, [tab('t', { agentId: 'garden', launchedAt })], list)).toBe('garden')
  })
})
