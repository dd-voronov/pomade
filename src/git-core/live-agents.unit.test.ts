import { describe, expect, it } from 'vitest'

import type { LiveAgent } from '@shared/git-branches'

import type { AgentProcess } from './agent-processes'
import { otherAgents, otherAgentsIn, type AgentProbe } from './live-agents'

// T-418 — sessions an app runs itself, without a terminal, known by their root processes. All of
// them descend from the app's backend (pid 100): crewmate A is 110, crewmate B 120.

const REPO = '/ws/Projects/quizlab'
const BACKEND = 100
const a: LiveAgent = { agentId: 'crew', cwd: REPO, state: 'working', pids: [110] }
const b: LiveAgent = { agentId: 'crew', cwd: REPO, state: 'working', pids: [120] }
/** The command run by a shell of crewmate A. */
const fromA = [112, 111, 110, BACKEND, 50]

const process = (pid: number, ancestors: number[], cwd = REPO): AgentProcess => ({ pid, agent: 'claude', cwd, ancestors })
const probe = (entries: LiveAgent[] | null, self: number[], processes: AgentProcess[] = [], noFolderPids?: number[]): AgentProbe => ({
  pomade: async () => entries && { agents: entries, ...(noFolderPids ? { noFolderPids } : {}) },
  processes: async () => processes,
  self: async () => self
})

describe('the caller among the sessions of one app', () => {
  it('is the session whose root process is nearest above the command; the other one stays', async () => {
    expect(await otherAgents(probe([a, b], fromA), REPO)).toEqual({ entries: [b], processes: [], callers: [REPO] })
    expect((await otherAgents(probe([a], fromA), REPO)).entries).toEqual([])
    expect((await otherAgents(probe([a, b], [50]), REPO)).entries).toEqual([a, b])
  })

  it('is not the session whose root is the backend they all descend from', async () => {
    const mate: LiveAgent = { agentId: 'crew', cwd: REPO, state: 'working', pids: [BACKEND] }
    expect((await otherAgents(probe([mate, a], fromA), REPO)).entries).toEqual([mate])
    // The backend's own command is the Group Leader's.
    expect((await otherAgents(probe([mate, a], [101, BACKEND, 50]), REPO)).entries).toEqual([a])
  })

  it('is known by one of several roots', async () => {
    expect((await otherAgents(probe([{ ...a, pids: [999, 110] }], fromA), REPO)).entries).toEqual([])
  })

  it('is not the agent of the terminal the app itself was started in', async () => {
    const tab: LiveAgent = { agentId: 'claude', cwd: REPO, state: 'working', terminalPids: [50] }
    expect((await otherAgents(probe([tab, a], fromA), REPO)).entries).toEqual([tab])
  })

  it('known by its root, never takes a Runner run with its folder and name for itself', async () => {
    const own = { ...a, agentId: 'claude' }
    const run: LiveAgent = { agentId: 'claude', cwd: REPO }
    expect((await otherAgents(probe([own, run], fromA, [process(110, [BACKEND, 50])]), REPO)).entries).toEqual([run])
  })

  it('without `pids` or the name of its program, a session cannot tell itself', async () => {
    const nameless: LiveAgent = { agentId: 'crew', cwd: REPO, state: 'working' }
    expect((await otherAgents(probe([nameless], fromA), REPO)).entries).toEqual([nameless])
  })
})

describe('the processes of an app’s session', () => {
  it('the caller’s are its own, also beside the command; another session’s are not', async () => {
    const beside = process(115, [110, BACKEND, 50])
    const others = process(125, [120, BACKEND, 50])
    expect((await otherAgents(probe([a, b], fromA, [process(110, [BACKEND, 50]), beside, others]), REPO)).processes).toEqual([others])
  })

  it('are counted by the session: once, and where it works', async () => {
    const inWorktree: LiveAgent = { ...b, cwd: '/ws/Projects/quizlab/.pomade/worktrees/quizlab/fix' }
    const itsProcess = process(120, [BACKEND, 50])
    expect(await otherAgentsIn(probe([b], fromA, [itsProcess]), REPO)).toEqual([b])
    expect(await otherAgentsIn(probe([inWorktree], fromA, [itsProcess]), inWorktree.cwd)).toEqual([inWorktree])
    expect(await otherAgentsIn(probe([{ ...b, cwd: '/ws/Projects' }], fromA, [itsProcess]), REPO)).toEqual([])
  })

  it('count by themselves, busy, while no answer names them', async () => {
    const others = process(120, [BACKEND, 50])
    expect(await otherAgentsIn(probe(null, fromA, [process(110, [BACKEND, 50]), others]), REPO)).toEqual([{ agentId: 'claude', cwd: REPO }])
  })
})

// A session that changes no folder, with its root process 105 under the same backend: a `claude`
// that stands in a folder above the repo.
describe('a session that changes no folder', () => {
  const MATE = 105
  const above = '/ws'
  const mates = process(MATE, [BACKEND, 50], above)

  it('its processes are not waited for, with other entries or none; an unreported one in the same place is', async () => {
    const stray = process(200, [50], above)
    const tool = process(107, [106, MATE, BACKEND, 50])
    expect(await otherAgents(probe([], [70], [mates, tool, stray], [MATE]), REPO)).toEqual({ entries: [], processes: [stray], callers: [] })
    expect(await otherAgents(probe([b], [70], [mates, stray], [MATE]), REPO)).toEqual({ entries: [b], processes: [stray], callers: [] })
    expect(await otherAgentsIn(probe([], [70], [process(MATE, [BACKEND, 50]), process(200, [50])], [MATE]), REPO)).toEqual([{ agentId: 'claude', cwd: REPO }])
    // Pomade closed: nobody says whose the process is.
    expect((await otherAgents(probe(null, [70], [mates]), REPO)).processes).toEqual([mates])
  })

  it('a session with a folder keeps its own processes, also one started under it', async () => {
    const under: LiveAgent = { ...b, pids: [120] }
    const its = process(120, [MATE, BACKEND, 50])
    expect((await otherAgents(probe([under], [70], [mates, its], [MATE]), REPO)).processes).toEqual([its])
  })

  it('as the caller it leaves out nobody else: not the terminal its app was started in, nor a Runner run of its name', async () => {
    const self = [109, 108, MATE, BACKEND, 50]
    const tab: LiveAgent = { agentId: 'claude', cwd: above, state: 'working', terminalPids: [50] }
    const run: LiveAgent = { agentId: 'claude', cwd: above }
    expect(await otherAgents(probe([a, tab, run], self, [mates], [MATE]), REPO)).toEqual({ entries: [a, tab, run], processes: [], callers: [above] })
    // A session started from it is the caller by its own, nearer root.
    expect((await otherAgents(probe([a, b], [111, 110, MATE, BACKEND, 50], [mates], [MATE]), REPO)).entries).toEqual([b])
  })
})
