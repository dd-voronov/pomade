// T-388 — a project's sessions out of the agents app's `sessions.list`: which are kept, and how an answer
// with only the changes is applied.
import { describe, expect, it } from 'vitest'

import { applySessionsAnswer, reportingApp, sessionsListParams, sessionsOfProject, type SessionsCopy } from './project-sessions'

const session = (id: string, over: { record?: object | null; summary?: object; projects?: string[]; hidden?: string; reported?: unknown } = {}): object => ({
  id,
  summary: {
    agent: 'claude',
    cwd: '/ws/garden',
    startedAt: '2026-11-01T08:00:00Z',
    lastActiveAt: '2026-11-02T08:00:00Z',
    firstMessage: { text: 'Plan the\n  beds', at: null },
    ...over.summary
  },
  record: over.record === null ? null : { status: 'active', ...over.record },
  attribution: { projects: over.projects ?? ['p'], by: 'folder', sharedFolder: false },
  hidden: over.hidden ?? null,
  ...('reported' in over ? { reported: over.reported } : {})
})

const answer = (sessions: unknown[], over: object = {}): object => ({ epoch: 'e', revision: 1, full: true, sessions, removed: [], ...over })
const read = (...sessions: unknown[]): SessionsCopy => applySessionsAnswer(null, answer(sessions))!
const ids = (copy: SessionsCopy, project = 'p'): string[] => sessionsOfProject(copy, project).map((s) => s.id)

describe('the sessions kept', () => {
  it('what a row and a resume need; the name goes before the first message', () => {
    expect(sessionsOfProject(read(session('a'), session('b', { record: { name: 'Beds', status: 'done' }, summary: { lastActiveAt: null } })), 'p')).toEqual([
      { id: 'a', agentId: 'claude', title: 'Plan the beds', status: 'active', cwd: '/ws/garden', at: Date.parse('2026-11-02T08:00:00Z'), reported: null },
      { id: 'b', agentId: 'claude', title: 'Beds', status: 'done', cwd: '/ws/garden', at: Date.parse('2026-11-01T08:00:00Z'), reported: null }
    ])
  })

  it('none that Runner started, that may be Runner’s, or that holds nothing', () => {
    const copy = read(session('mine'), session('run', { record: { startedByRunner: { job: 'Nightly' } } }), session('unknown', { record: null }), session('empty', { hidden: 'empty' }))
    expect(ids(copy)).toEqual(['mine'])
  })

  it('no id that a command line would read as more than an id', () => {
    expect(ids(read(session('a; rm -rf x'), session('-x'), session('a/b'), { id: 7 }, null, session('ok')))).toEqual(['ok'])
  })

  it('by project, the last active first; without a project they are the Workspace’s', () => {
    const at = (lastActiveAt: string): { summary: object } => ({ summary: { lastActiveAt } })
    const copy = read(
      session('old', at('2026-11-01T00:00:00Z')),
      session('new', { ...at('2026-11-05T00:00:00Z'), projects: ['p', 'q'] }),
      session('ws', { projects: [] })
    )
    expect(ids(copy)).toEqual(['new', 'old'])
    expect(ids(copy, 'q')).toEqual(['new'])
    expect(ids(copy, '__workspace__')).toEqual(['ws'])
  })
})

describe('what the app that runs a session said of it', () => {
  const page = { tab: { route: 'cards/QUIZ-3' } }
  const reportOf = (reported: unknown): unknown => read(session('a', { reported })).reports.get('a') ?? null

  it('its app and its page, a tab or a screen; nothing without a report', () => {
    expect(reportOf({ app: 'harbor', page, member: 'm' })).toEqual({ app: 'harbor', page })
    expect(reportOf({ app: 'harbor', page: { screen: { key: 'g' } } })).toMatchObject({ page: { screen: { key: 'g' } } })
    expect(reportOf({ app: 'harbor', page: null })).toEqual({ app: 'harbor', page: null })
    expect(reportOf(null)).toBeNull()
    expect(read(session('a')).reports.size).toBe(0)
  })

  it('a malformed one still says that an app runs it, with nothing to open', () => {
    for (const bad of [{ app: 'harbor' }, { app: 'harbor', page: 'x' }, { app: 'harbor', page: { tab: {}, screen: {} } }, { app: 'harbor', page: { tab: { route: 7 } } }])
      expect(reportOf(bad)).toEqual({ app: 'harbor', page: null })
    expect(reportOf({ app: 7, page })).toEqual({ app: null, page })
    expect(reportOf('harbor')).toEqual({ app: null, page: null })
  })

  it('stands on the picker’s session, and is known of a session the picker never has', () => {
    const copy = read(session('a', { reported: { app: 'harbor', page } }), session('b', { record: null, reported: { app: 'harbor', page: null } }))
    expect(sessionsOfProject(copy, 'p').map((s) => [s.id, s.reported])).toEqual([['a', { app: 'harbor', page }]])
    expect(copy.reports.has('b')).toBe(true)
  })

  it('comes and goes with the changes', () => {
    const copy = read(session('a', { reported: { app: 'harbor', page } }), session('b', { reported: { app: 'harbor', page } }), session('c'), session('d', { reported: { app: 'harbor', page } }))
    const next = applySessionsAnswer(copy, answer([session('b', { reported: null }), session('c', { reported: { app: 'harbor', page } })], { full: false, removed: ['a'] }))!
    expect([...next.reports.keys()].sort()).toEqual(['c', 'd'])
    expect(applySessionsAnswer(copy, answer([session('a')]))!.reports.size).toBe(0)
  })

  it('its app by name, else by id', () => {
    const apps = [{ id: 'harbor', name: 'Harbor' }]
    expect(reportingApp({ app: 'harbor', page: null }, apps)).toBe('Harbor')
    expect(reportingApp({ app: 'gone', page: null }, apps)).toBe('gone')
    expect(reportingApp({ app: null, page: null }, apps)).toBe('another app')
  })
})

describe('an answer with only the changes', () => {
  const copy = read(session('a'), session('b'), session('c'))

  it('is asked for by the copy’s revision and applied to it', () => {
    expect(sessionsListParams(null)).toEqual({})
    expect(sessionsListParams(copy)).toEqual({ since: { epoch: 'e', revision: 1 } })
    const next = applySessionsAnswer(copy, answer([session('b', { record: { startedByRunner: { job: 'N' } } }), session('d')], { full: false, revision: 2, removed: ['a'] }))!
    expect(ids(next).sort()).toEqual(['c', 'd'])
    expect(next.revision).toBe(2)
  })

  it('is refused without the copy it changes, and so is a malformed one', () => {
    expect(applySessionsAnswer(null, answer([], { full: false }))).toBeNull()
    expect(applySessionsAnswer(copy, answer([], { full: false, epoch: 'other' }))).toBeNull()
    for (const bad of [null, [], {}, { ...answer([]), sessions: 'x' }, { ...answer([]), revision: '1' }]) expect(applySessionsAnswer(copy, bad)).toBeNull()
  })

  it('a full one replaces the copy', () => {
    expect(ids(applySessionsAnswer(copy, answer([session('z')], { epoch: 'other' }))!)).toEqual(['z'])
  })
})
