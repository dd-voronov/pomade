import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

// T-339 — a Runner agent run reaches "is an agent live here?": the agents app's `sessions.liveIn`
// answer, in the shape `pomade-agents` gives it (no state for a run), goes through the broker read
// (agent-sessions.ts) and the join with Pomade's own terminals (agents-live.ts) as a busy agent.

const h = vi.hoisted(() => ({
  serving: true,
  servingChanged: (() => undefined) as (appId: string) => void,
  answer: null as unknown,
  asked: [] as unknown[],
  late: false,
  gate: Promise.resolve(),
  terminals: [] as { termId: string; agentId: string; cwd: string; state?: 'working' | 'needs-you' | 'idle'; pid: number }[]
}))

vi.mock('./app-broker', () => ({
  isServing: () => h.serving,
  onServingChange: (fn: (appId: string) => void) => {
    h.servingChanged = fn
    return () => undefined
  },
  callFromPlatform: async (params: { params: unknown }) => {
    h.asked.push(params.params)
    if (h.late) return { ok: false, error: { code: 'app-not-responding', message: 'late' } }
    const value = h.answer
    await h.gate
    return { ok: true, value }
  }
}))
vi.mock('./event-bus', () => ({ openBusConnection: () => undefined }))
vi.mock('./windows', () => ({ safeBroadcast: () => undefined }))
vi.mock('./agent-service', () => ({ rosterName: async (id: string) => id }))
vi.mock('./pty-manager', () => ({ ptyManager: { liveAgents: () => h.terminals } }))

const { agentsLiveIn, agentsReaching } = await import('./agents-live')
const { isBusyAgent } = await import('@shared/git-branches')
type LiveAgent = import('@shared/git-branches').LiveAgent

const root = realpathSync(mkdtempSync(join(tmpdir(), 'pomade-t339-')))
const repo = join(root, 'alpha')

afterAll(() => rmSync(root, { recursive: true, force: true }))

beforeEach(() => {
  h.serving = true
  h.answer = null
  h.asked = []
  h.late = false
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

// T-354 — `agents.liveIn` (agentsReaching, for `pomade-git`) also counts an agent whose folder holds
// the folder asked about; the Git panel's question (agentsLiveIn) stays at or below.
describe('agentsReaching — an agent above a nested repo', () => {
  const project = join(root, 'delta')
  const nested = join(project, 'delta-notes')
  const reaching = async (folder: string): Promise<LiveAgent[]> => (await agentsReaching(folder, root)).agents

  it("counts a Pomade terminal's agent working in the project that holds the repo; the panel's answer does not", async () => {
    h.serving = false
    h.terminals = [
      { termId: 't1', agentId: 'claude', cwd: project, state: 'working', pid: 4242 },
      { termId: 't2', agentId: 'codex', cwd: join(project, 'other'), state: 'working', pid: 4343 }
    ]
    expect(await reaching(nested)).toEqual([{ agentId: 'claude', cwd: project, state: 'working', terminalPids: [4242] }])
    expect(await agentsLiveIn(nested)).toEqual([])
  })

  it('keeps the idle state of an agent above the repo (T-323)', async () => {
    h.serving = false
    h.terminals = [{ termId: 't1', agentId: 'claude', cwd: project, state: 'idle', pid: 4242 }]
    const agents = await reaching(nested)
    expect(agents).toEqual([{ agentId: 'claude', cwd: project, state: 'idle', terminalPids: [4242] }])
    expect(agents.some(isBusyAgent)).toBe(false)
  })

  it("cuts the agents app's answer to each caller's rule: a run above the repo reaches it, and is not in it", async () => {
    h.answer = {
      live: true,
      sessions: [
        { sessionId: 'r1', agent: 'claude', cwd: project, source: 'run', job: 'Nightly' },
        { sessionId: 'r2', agent: 'codex', cwd: join(project, 'other'), source: 'run', job: 'Docs' }
      ]
    }
    expect(await reaching(nested)).toEqual([{ agentId: 'claude', cwd: project }])
    expect(await agentsLiveIn(nested)).toEqual([])
    // The app answers for a folder and below it: an agent above the repo is in the workspace's answer.
    expect(h.asked).toEqual([{ folder: root }, { folder: nested }])
    h.asked = []
    await agentsReaching(nested, null)
    await agentsReaching(nested, join(root, 'elsewhere'))
    expect(h.asked).toEqual([{ folder: nested }, { folder: nested }])
  })
})

// T-418 — the sessions an app runs itself, as the agents app answers with them.
describe("agentsLiveIn — an app's own sessions", () => {
  const session = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ sessionId: 's1', agent: 'crew', cwd: repo, source: 'provider', job: null, state: 'working', pids: [710], ...over })
  const say = (...sessions: unknown[]): void => {
    h.answer = { live: sessions.length > 0, sessions }
  }

  it('each is an entry with its state and root processes; no state is busy, idle is not', async () => {
    say(session(), session({ sessionId: 's2', state: 'idle', pids: [720] }), session({ sessionId: 's3', state: undefined, pids: undefined }))
    const agents = await agentsLiveIn(repo)
    expect(agents).toEqual([{ agentId: 'crew', cwd: repo, state: 'working', pids: [710] }, { agentId: 'crew', cwd: repo, state: 'idle', pids: [720] }, { agentId: 'crew', cwd: repo }])
    expect(agents.map(isBusyAgent)).toEqual([true, false, true])
  })

  it('one that changes no folder is no live agent, idle or working: only its root processes are told, for any folder', async () => {
    const mates = [session({ cwd: null }), session({ sessionId: 's2', cwd: null, state: 'idle', pids: [720, 721] })]
    h.answer = { live: false, sessions: mates }
    expect(await agentsLiveIn(repo)).toEqual([])
    expect(await agentsReaching(repo, root)).toEqual({ agents: [], noFolderPids: [710, 720, 721] })
    h.answer = { live: true, sessions: [...mates, session({ sessionId: 's3', pids: [730] })] }
    const crew = [{ agentId: 'crew', cwd: repo, state: 'working', pids: [730] }]
    expect(await agentsLiveIn(repo)).toEqual(crew)
    expect(await agentsReaching(repo, root)).toEqual({ agents: crew, noFolderPids: [710, 720, 721] })
  })

  it('a source this Pomade does not know counts as working', async () => {
    say(session({ source: 'cloud', state: 'resting' }))
    expect(await agentsLiveIn(repo)).toEqual([{ agentId: 'crew', cwd: repo, state: 'working', pids: [710] }])
  })

  it('a session reported as ended is gone from the next answer, also with an older question still open', async () => {
    say(session())
    let answerOlder = (): void => undefined
    h.gate = new Promise((done) => (answerOlder = done))
    const older = agentsLiveIn(repo)
    await vi.waitFor(() => expect(h.asked).toHaveLength(1))
    h.gate = Promise.resolve()
    say()
    expect(await agentsLiveIn(repo)).toEqual([])
    expect(h.asked).toHaveLength(2)
    answerOlder()
    expect(await older).toHaveLength(1)
  })

  it('after a timeout the app is left alone: no session of an app is known, an ended one holds nothing', async () => {
    say(session())
    h.late = true
    expect(await agentsLiveIn(repo)).toEqual([])
    h.late = false
    expect(await agentsLiveIn(repo)).toEqual([])
    expect(h.asked).toHaveLength(1)
    // Serving again ends the quiet at once.
    h.servingChanged('pomade-agents')
    expect(await agentsLiveIn(repo)).toHaveLength(1)
  })
})
