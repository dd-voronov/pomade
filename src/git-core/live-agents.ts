// Pomade — git-core: which agents the `pomade-git` command waits for. Two sources: Pomade's answer
// over its socket (`agents.liveIn`; none with Pomade closed) and the agent processes on this Mac.
// The agent that runs the command is left out of both, so it never waits for itself:
//
//   - a process is the caller's when the command descends from it;
//   - an entry of Pomade's is the caller's when the command descends from every terminal shell behind
//     it; one with no terminal (a Runner run), when it has the folder and the name of a caller's
//     process. An entry that also stands for another terminal is kept: that agent is not the caller.
//     Another `claude` or `codex` with the caller's folder still counts by its own process.

import type { LiveAgentEntry } from 'pomade-kit/protocol'

import type { LiveAgent } from '@shared/git-branches'

import { isAtOrBelow, type AgentProcess } from './agent-processes'

/** Who can change a folder now — an agent in it, below it, or in a folder that holds it: Pomade's
 *  answer (`agents.liveIn`; null = Pomade is not running), and the agent processes. */
export interface AgentProbe {
  pomade(folder: string): Promise<LiveAgentEntry[] | null>
  processes(folder: string): Promise<AgentProcess[]>
  /** The command's own process and its ancestors: what tells the agent that runs it. */
  self?(): Promise<readonly number[]>
  /** The run is over (a socket connection closes). */
  close?(): void
}

export interface OtherAgents {
  entries: LiveAgentEntry[]
  processes: AgentProcess[]
  /** The folders the agent that runs the command works in. */
  callers: string[]
}

/** The agents that reach `folder`, but for the one that runs the command. */
export async function otherAgents(probe: AgentProbe, folder: string): Promise<OtherAgents> {
  const [fromPomade, processes, self] = await Promise.all([
    probe.pomade(folder).catch(() => null),
    probe.processes(folder).catch(() => []),
    probe.self?.().catch(() => []) ?? []
  ])
  const own = new Set(self)
  const mine = processes.filter((p) => own.has(p.pid))
  const isCaller = (e: LiveAgentEntry): boolean =>
    e.terminalPids && e.terminalPids.length > 0
      ? e.terminalPids.every((pid) => own.has(pid))
      : mine.some((p) => p.cwd === e.cwd && (e.agentId === p.agent || e.agentId.startsWith(`${p.agent}-`)))
  const entries = fromPomade ?? []
  return {
    entries: entries.filter((e) => !isCaller(e)),
    processes: processes.filter((p) => !own.has(p.pid)),
    callers: [...mine, ...entries.filter(isCaller)].map((a) => a.cwd)
  }
}

/** The other agents live at or below `folder`, as the Git panel counts them (`BranchWorld.liveIn`):
 *  Pomade's entries, and each process none of them stands for — with no state, so it counts as
 *  busy, unless it runs in the terminal of an agent Pomade knows better. */
export async function otherAgentsIn(probe: AgentProbe, folder: string): Promise<LiveAgent[]> {
  const { entries, processes } = await otherAgents(probe, folder)
  const inside = async (a: { cwd: string }): Promise<boolean> => isAtOrBelow(a.cwd, folder)
  const out: LiveAgent[] = []
  for (const e of entries) if (await inside(e)) out.push(e)
  for (const p of processes) {
    if (!(await inside(p))) continue
    const entry = entries.find((e) => (e.terminalPids ?? []).some((pid) => pid === p.pid || p.ancestors.includes(pid)))
    if (entry && out.includes(entry)) continue
    out.push({ agentId: p.agent, cwd: p.cwd, ...(entry?.state ? { state: entry.state } : {}) })
  }
  return out
}
