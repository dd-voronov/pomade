// Pomade — "is an agent live here?": the one main-side answer, for every caller — the Host API's
// `agents.liveIn` (host-socket.ts, asked by `pomade-git`) and the Git panel's In progress rows and
// merge / rebase / remove blocks (E-041, git-branches.ts). Two sources, joined: the agents app's
// `sessions.liveIn` when it is installed and answering (agent tabs, prompted or not, Runner runs and
// the sessions apps run themselves, without a terminal — agent-sessions.ts, E-043), and Pomade's own terminals (pty-manager: an agent and its
// physical folder at launch), which alone answer when the app is absent or not responding. Each
// agent carries what it is doing when known (T-323): `pomade-git` skips only for one that works or
// waits, while the Git panel counts every live agent, idle or not.
//
// The two callers ask different questions of a folder. The Git panel asks who works in it — at or
// below it (`agentsLiveIn`): an agent in the project above a worktree is not that worktree's.
// `pomade-git` asks who can change it (`agentsReaching`): also an agent whose folder holds it, as a
// project holds the repos nested in it. Both sources are cut to the caller's rule; the agents app
// answers for a folder and what is below it, so for `pomade-git` it is asked about the workspace.
//
// A session that changes no folder (`cwd` null in the app's answer) is no live agent to either. Only
// `pomade-git` hears of it, by its root processes: it finds agent processes by itself, and would
// wait for that session's.

import { joinLiveAgents, type LiveAgent } from '@shared/git-branches'

import { isAtOrBelow, reaches } from '../git-core/agent-processes'
import { appAgentsLiveIn } from './agent-sessions'
import { ptyManager } from './pty-manager'

/** Whether an agent working in `cwd` counts for `folder` (both absolute). */
type Match = (cwd: string, folder: string) => Promise<boolean>

/** Agents running in Pomade's terminals whose folder at launch matches `folder`, with what each is
 *  doing when its scanner has read it and its terminal shell's pid. An agent that `cd`s elsewhere
 *  after it started still counts where it started. */
async function terminalAgents(folder: string, match: Match): Promise<LiveAgent[]> {
  const out: LiveAgent[] = []
  for (const a of ptyManager.liveAgents()) {
    if (!(await match(a.cwd, folder))) continue
    out.push({ agentId: a.agentId, cwd: a.cwd, ...(a.state ? { state: a.state } : {}), terminalPids: [a.pid] })
  }
  return out
}

/** The agents that match `folder`, and the root processes of the sessions that change no folder. */
export interface AgentsLive {
  agents: LiveAgent[]
  noFolderPids: number[]
}

/** `within`: the folder the agents app is asked about; its answer is cut to the sessions that match `folder`. */
async function liveAgents(folder: string, match: Match, within = folder): Promise<AgentsLive> {
  const [own, app] = await Promise.all([terminalAgents(folder, match), appAgentsLiveIn(within)])
  const keep = await Promise.all((app ?? []).map((s) => s.cwd !== null && match(s.cwd, folder)))
  return {
    agents: joinLiveAgents(app && app.filter((_, i) => keep[i]), own),
    noFolderPids: (app ?? []).flatMap((s) => (s.cwd === null ? (s.pids ?? []) : []))
  }
}

/** Every agent live at or below `folder` (absolute): the agents app's answer and Pomade's own
 *  terminals, each agent and folder once (`joinLiveAgents`: the busier state wins), an app's own
 *  sessions one by one. */
export async function agentsLiveIn(folder: string): Promise<LiveAgent[]> {
  return (await liveAgents(folder, isAtOrBelow)).agents
}

/** Every agent live that can change `folder` (absolute) — at or below it, or in a folder that holds
 *  it, up to `workspace`, the open workspace's root — and the sessions that change no folder, by their
 *  root processes: `agents.liveIn`'s answer, for `pomade-git`. */
export async function agentsReaching(folder: string, workspace: string | null): Promise<AgentsLive> {
  const within = workspace !== null && (await isAtOrBelow(folder, workspace)) ? workspace : folder
  return liveAgents(folder, reaches, within)
}
