// T-423 — `sessionReport`: what the app that runs a session said of it, from the agents app's answer now, the
// last one, or none.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const broker = vi.hoisted(() => ({ call: vi.fn(), serving: true }))
vi.mock('./app-broker', () => ({ callFromPlatform: broker.call, isServing: () => broker.serving, onServingChange: () => () => {} }))
vi.mock('./event-bus', () => ({ openBusConnection: () => ({}) }))
vi.mock('./ipc', () => ({ defineHandler: () => {} }))
vi.mock('./windows', () => ({ safeBroadcast: () => {} }))
vi.mock('./agent-service', () => ({ rosterName: (id: string) => Promise.resolve(id) }))

const REPORT = { app: 'harbor', page: { tab: { route: 'cards/QUIZ-3' } } }
const answer = { ok: true, value: { epoch: 'e', revision: 1, full: true, removed: [], sessions: [{ id: 'mate', reported: REPORT }, { id: 'own', reported: null }] } }
const failed = (code: string): object => ({ ok: false, error: { code, message: code } })

let agentSessions: typeof import('./agent-sessions')
beforeEach(async () => {
  vi.resetModules()
  broker.call.mockReset()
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
