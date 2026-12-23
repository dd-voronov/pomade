// Pomade — git-core: which agents the `pomade-git` command waits for. Two sources: Pomade's answer
// over its socket (`agents.liveIn`; none with Pomade closed) and the agent processes on this Mac.
// The agent that runs the command is left out of both, so it never waits for itself:
//
//   - a process is the caller's when the command descends from it, or when it belongs to the
//     caller's session by that session's root processes;
//   - an entry of Pomade's names processes — the terminal shells behind it, or the session's roots
//     (`pids`). Of all the named ones only the nearest above the command counts: sessions an app runs
//     all descend from that app's backend, which may be a session's root itself. The entry that names
//     it is the caller's — with terminals, when the command descends from every one of them: an entry
//     that also stands for another terminal is kept, as that agent is not the caller;
//   - an entry that names none (a Runner run) is the caller's when it has the folder and the name of
//     a caller's process, unless the caller is known by its roots already. Another `claude` or
//     `codex` with the caller's folder still counts by its own process.

import { isBusyAgent, type LiveAgent } from '@shared/git-branches'

import { isAtOrBelow, type AgentProcess } from './agent-processes'

/** Who can change a folder now — an agent in it, below it, or in a folder that holds it: Pomade's
 *  answer (`agents.liveIn`; null = Pomade is not running), and the agent processes. */
export interface AgentProbe {
  pomade(folder: string): Promise<LiveAgent[] | null>
  processes(folder: string): Promise<AgentProcess[]>
  /** The command's own process and its ancestors, nearest first: what tells the agent that runs it. */
  self?(): Promise<readonly number[]>
  /** The run is over (a socket connection closes). */
  close?(): void
}

export interface OtherAgents {
  entries: LiveAgent[]
  processes: AgentProcess[]
  /** The folders the agent that runs the command works in. */
  callers: string[]
}

/** The entries that name the nearest process of `chain` (a process, then its ancestors, nearest
 *  first) any entry names; none when no entry does. */
function nearestOf(entries: readonly LiveAgent[], chain: readonly number[]): LiveAgent[] {
  for (const pid of chain) {
    const named = entries.filter((e) => e.terminalPids?.includes(pid) || e.pids?.includes(pid))
    if (named.length > 0) return named
  }
  return []
}

/** The entries an agent process belongs to. */
export function entriesOf(entries: readonly LiveAgent[], p: AgentProcess): LiveAgent[] {
  return nearestOf(entries, [p.pid, ...p.ancestors])
}

const namesProcesses = (e: LiveAgent): boolean => (e.terminalPids?.length ?? 0) + (e.pids?.length ?? 0) > 0

/** The agents that reach `folder`, but for the one that runs the command. */
export async function otherAgents(probe: AgentProbe, folder: string): Promise<OtherAgents> {
  const [fromPomade, processes, self] = await Promise.all([
    probe.pomade(folder).catch(() => null),
    probe.processes(folder).catch(() => []),
    probe.self?.().catch(() => []) ?? []
  ])
  const own = new Set(self)
  const mine = processes.filter((p) => own.has(p.pid))
  const entries = fromPomade ?? []
  const nearest = nearestOf(entries, self)
  const knownByRoot = nearest.some((e) => e.pids)
  const isCaller = (e: LiveAgent): boolean =>
    namesProcesses(e)
      ? nearest.includes(e) && (e.terminalPids ?? []).every((pid) => own.has(pid))
      : !knownByRoot && mine.some((p) => p.cwd === e.cwd && (e.agentId === p.agent || e.agentId.startsWith(`${p.agent}-`)))
  const callers = entries.filter(isCaller)
  const isCallers = (p: AgentProcess): boolean => own.has(p.pid) || entriesOf(entries, p).some((e) => e.pids && callers.includes(e))
  return {
    entries: entries.filter((e) => !callers.includes(e)),
    processes: processes.filter((p) => !isCallers(p)),
    callers: [...mine, ...callers].map((a) => a.cwd)
  }
}

/** The other agents live at or below `folder`, as the Git panel counts them (`BranchWorld.liveIn`):
 *  Pomade's entries, and each process none of them stands for — with no state, so it counts as
 *  busy, unless it runs in the terminal of an agent Pomade knows better. A session known by its roots
 *  works where its entry says, wherever its processes stand. */
export async function otherAgentsIn(probe: AgentProbe, folder: string): Promise<LiveAgent[]> {
  const { entries, processes } = await otherAgents(probe, folder)
  const inside = async (a: { cwd: string }): Promise<boolean> => isAtOrBelow(a.cwd, folder)
  const out: LiveAgent[] = []
  for (const e of entries) if (await inside(e)) out.push(e)
  for (const p of processes) {
    if (!(await inside(p))) continue
    const known = entriesOf(entries, p)
    if (known.some((e) => e.pids || out.includes(e))) continue
    const entry = known.find(isBusyAgent) ?? known[0]
    out.push({ agentId: p.agent, cwd: p.cwd, ...(entry?.state ? { state: entry.state } : {}) })
  }
  return out
}
