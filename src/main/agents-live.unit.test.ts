import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

// T-339 — a Runner agent run reaches "is an agent live here?": the agents app's `sessions.liveIn`
// answer, in the shape `pomade-agents` gives it (no state for a run), goes through the broker read
// (agent-sessions.ts) and the join with Pomade's own terminals (agents-live.ts) as a busy agent.

const h = vi.hoisted(() => ({
  serving: true,
  answer: null as unknown,
  asked: [] as unknown[],
  terminals: [] as { termId: string; agentId: string; cwd: string; state?: 'working' | 'needs-you' | 'idle'; pid: number }[]
}))

vi.mock('./app-broker', () => ({
  isServing: () => h.serving,
  onServingChange: () => () => undefined,
  callFromPlatform: async (params: { params: unknown }) => {
    h.asked.push(params.params)
    return { ok: true, value: h.answer }
  }
}))
vi.mock('./event-bus', () => ({ openBusConnection: () => undefined }))
vi.mock('./windows', () => ({ safeBroadcast: () => undefined }))
vi.mock('./agent-service', () => ({ rosterName: async (id: string) => id }))
vi.mock('./pty-manager', () => ({ ptyManager: { liveAgents: () => h.terminals } }))

const { agentsLiveIn } = await import('./agents-live')
const { isBusyAgent } = await import('@shared/git-branches')

const root = realpathSync(mkdtempSync(join(tmpdir(), 'pomade-t339-')))
const repo = join(root, 'alpha')

afterAll(() => rmSync(root, { recursive: true, force: true }))

beforeEach(() => {
  h.serving = true
  h.answer = null
  h.asked = []
  h.terminals = []
})

describe('agentsLiveIn — a Runner run (T-339)', () => {
  it("lists a Runner run the agents app reports in the folder, busy (a run's missing state is not known)", async () => {
    h.answer = { live: true, sessions: [{ sessionId: 'r1', agent: 'claude', cwd: repo, source: 'run', job: 'Nightly' }] }
    const agents = await agentsLiveIn(repo)
    expect(h.asked).toEqual([{ folder: repo }])
    expect(agents).toEqual([{ agentId: 'claude', cwd: repo }])
    expect(agents.every(isBusyAgent)).toBe(true)
  })

  it('an idle agent tab at its prompt is not busy: its terminal reading stands for the app', async () => {
    h.answer = { live: true, sessions: [{ sessionId: null, agent: 'claude', cwd: repo, source: 'tab', job: null }] }
    h.terminals = [{ termId: 't1', agentId: 'claude', cwd: repo, state: 'idle', pid: 4242 }]
    const agents = await agentsLiveIn(repo)
    expect(agents).toEqual([{ agentId: 'claude', cwd: repo, state: 'idle', terminalPids: [4242] }])
    expect(agents.some(isBusyAgent)).toBe(false)
  })

  it('without the agents app a run is not seen — Pomade answers from its own terminals alone', async () => {
    h.serving = false
    h.answer = { live: true, sessions: [{ sessionId: 'r1', agent: 'claude', cwd: repo, source: 'run', job: 'Nightly' }] }
    expect(await agentsLiveIn(repo)).toEqual([])
    expect(h.asked).toEqual([])
  })
})
