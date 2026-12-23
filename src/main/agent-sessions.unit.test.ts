// T-423 — `sessionReport`: what the app that runs a session said of it, from the agents app's answer now, the
// last one, or none; `sessionRun`; and a slow `sessions.list`, which holds up nothing else.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const broker = vi.hoisted(() => ({ call: vi.fn(), serving: true, onServing: (_app: string): void => {}, broadcast: vi.fn() }))
vi.mock('./app-broker', () => ({ callFromPlatform: broker.call, isServing: () => broker.serving, onServingChange: (l: (app: string) => void) => (broker.onServing = l) }))
vi.mock('./event-bus', () => ({ openBusConnection: () => ({}) }))
vi.mock('./ipc', () => ({ defineHandler: () => {} }))
vi.mock('./windows', () => ({ safeBroadcast: broker.broadcast }))
vi.mock('./agent-service', () => ({ rosterName: (id: string) => Promise.resolve(id) }))

const REPORT = { app: 'harbor', page: { tab: { route: 'cards/QUIZ-3' } } }
const answer = { ok: true, value: { epoch: 'e', revision: 1, full: true, removed: [], sessions: [{ id: 'mate', reported: REPORT }, { id: 'own', reported: null }] } }
const failed = (code: string): object => ({ ok: false, error: { code, message: code } })

let agentSessions: typeof import('./agent-sessions')
beforeEach(async () => {
  vi.resetModules()
  broker.call.mockReset()
  broker.broadcast.mockReset()
  broker.serving = true
  agentSessions = await import('./agent-sessions')
})

describe('sessionReport', () => {
  it('from the answer now, and from the last one when there is none', async () => {
    broker.call.mockResolvedValue(answer)
    expect(await agentSessions.sessionReport('mate')).toEqual(REPORT)
    expect(await agentSessions.sessionReport('own')).toBeNull()
    broker.call.mockResolvedValue(failed('app-not-responding'))
    expect(await agentSessions.sessionReport('mate')).toEqual(REPORT)
    broker.serving = false
    expect(await agentSessions.sessionReport('mate')).toEqual(REPORT)
  })

  it('null without an agents app, and from one that does not answer the method', async () => {
    broker.call.mockResolvedValue(failed('unknown-method'))
    expect(await agentSessions.sessionReport('mate')).toBeNull()
    broker.serving = false
    expect(await agentSessions.sessionReport('mate')).toBeNull()
  })

  it('unknown, not null, while an agents app that has told nothing does not respond', async () => {
    broker.call.mockResolvedValue(failed('app-not-responding'))
    await expect(agentSessions.sessionReport('mate')).rejects.toThrow('did not answer')
    await expect(agentSessions.sessionReport('mate')).rejects.toThrow('did not answer')
    expect(broker.call).toHaveBeenCalledTimes(1)
  })

  it('goes with the session behind a row; one that is unknown leaves the row as it is', async () => {
    const row = { id: 'mate', agent: 'claude', name: null, status: 'active', live: 'closed', cwd: '/ws/garden', branch: 'b', project: null, startedAt: '2026-11-01T08:00:00Z', lastActiveAt: '2026-11-01T09:00:00Z' }
    let list: object = failed('app-not-responding')
    broker.call.mockImplementation(({ method }: { method: string }) => Promise.resolve(method === 'sessions.list' ? list : { ok: true, value: { sessions: [row] } }))
    expect(await agentSessions.branchSession('/ws/garden', 'b')).toMatchObject({ id: 'mate', reported: null })
    vi.resetModules()
    list = answer
    agentSessions = await import('./agent-sessions')
    expect(await agentSessions.branchSession('/ws/garden', 'b')).toMatchObject({ id: 'mate', reported: REPORT })
  })
})

const LIVE = { live: true, sessions: [
  { sessionId: 'night', agent: 'claude', cwd: '/ws/garden', source: 'run', job: 'Nightly notes' },
  { sessionId: 'tabbed', agent: 'claude', cwd: '/ws/garden', source: 'tab', job: null, state: 'idle' },
  { sessionId: 'mate', agent: 'claude', cwd: '/ws/garden', source: 'provider', job: null, state: 'working' }
] }

describe('sessionRun', () => {
  it('a Runner run by its job, an app’s own by none; not a tab, which may have closed a moment ago', async () => {
    broker.call.mockResolvedValue({ ok: true, value: LIVE })
    expect(await agentSessions.sessionRun('night')).toEqual({ job: 'Nightly notes' })
    expect(await agentSessions.sessionRun('mate')).toEqual({ job: null })
    expect(await agentSessions.sessionRun('tabbed')).toBeNull()
    expect(await agentSessions.sessionRun('ended')).toBeNull()
    broker.call.mockResolvedValue(failed('app-error'))
    expect(await agentSessions.sessionRun('night')).toBeNull()
  })
})

describe('a slow sessions.list', () => {
  const row = { id: 'mate', agent: 'claude', name: null, status: 'active', live: 'closed', cwd: '/ws/garden', branch: 'b', project: null, startedAt: '2026-11-01T08:00:00Z', lastActiveAt: '2026-11-01T09:00:00Z' }
  let list: () => Promise<object>
  const asked = (method: string): number => broker.call.mock.calls.filter(([c]) => (c as { method: string }).method === method).length
  beforeEach(() => {
    broker.call.mockImplementation(({ method }: { method: string }) =>
      method === 'sessions.list' ? list() : Promise.resolve({ ok: true, value: method === 'sessions.liveIn' ? LIVE : { sessions: [row] } })
    )
  })
  afterEach(() => void vi.useRealTimers())

  it('its timeout silences only itself, until the app serves again', async () => {
    list = () => Promise.resolve(failed('app-not-responding'))
    await expect(agentSessions.sessionReport('mate')).rejects.toThrow('did not answer')
    expect(await agentSessions.appAgentsLiveIn('/ws/garden')).toHaveLength(3)
    await expect(agentSessions.sessionReport('mate')).rejects.toThrow('did not answer')
    expect(asked('sessions.list')).toBe(1)
    list = () => Promise.resolve(answer)
    broker.onServing('pomade-agents')
    expect(await agentSessions.sessionReport('mate')).toEqual(REPORT)
  })

  it('a timeout of a small call silences it too', async () => {
    broker.call.mockResolvedValue(failed('app-not-responding'))
    expect(await agentSessions.appAgentsLiveIn('/ws/garden')).toBeNull()
    await expect(agentSessions.sessionReport('mate')).rejects.toThrow('did not answer')
    expect(broker.call).toHaveBeenCalledTimes(1)
  })

  it('a row waits for it 1.5 s at most, and is read again once it answers', async () => {
    vi.useFakeTimers()
    let answerNow = (_: object): void => {}
    list = () => new Promise((resolve) => (answerNow = resolve))
    let shown: unknown
    void agentSessions.branchSession('/ws/garden', 'b').then((s) => (shown = s))
    await vi.waitFor(() => expect(asked('sessions.list')).toBe(1))
    await vi.advanceTimersByTimeAsync(1400)
    expect(shown).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    expect(shown).toMatchObject({ id: 'mate', reported: null })
    expect(broker.broadcast).not.toHaveBeenCalled()
    answerNow(answer)
    await vi.advanceTimersByTimeAsync(0)
    expect(broker.broadcast).toHaveBeenCalledTimes(1)
    list = () => Promise.resolve(answer)
    expect(await agentSessions.branchSession('/ws/garden', 'b')).toMatchObject({ reported: REPORT })
    expect(broker.broadcast).toHaveBeenCalledTimes(1)
  })
})
