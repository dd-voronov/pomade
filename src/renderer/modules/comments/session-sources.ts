// Pomade — T-388 (E-057): what the session picker chooses from, per project: its agents and its sessions.
// Read when the panel opens and again when the picker does; the last answer stays on screen meanwhile. The
// sessions come from the agents app (`agents.projectSessions`), or, without an answer, from Pomade's own
// session history (PLATFORM rule 7), which cannot tell Runner's sessions from the user's.

import { create } from 'zustand'

import type { ProjectSession } from '@shared/project-sessions'
import type { AgentInfo, Id, Project } from '@shared/types'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { visibleAgentsFor } from '../terminal/agent-chat'
import type { SessionList } from './session-choice'

interface Sources {
  /** The project's agents; null until read. */
  agents: AgentInfo[] | null
  sessions: SessionList | null
}

export const useSessionSources = create<{ byProject: Record<Id, Sources | undefined> }>(() => ({ byProject: {} }))

const NOTHING: Sources = { agents: null, sessions: null }
export const sourcesOf = (byProject: Record<Id, Sources | undefined>, projectId: Id): Sources => byProject[projectId] ?? NOTHING

function put(projectId: Id, part: Partial<Sources>): void {
  useSessionSources.setState((s) => ({ byProject: { ...s.byProject, [projectId]: { ...sourcesOf(s.byProject, projectId), ...part } } }))
}

/** What the history scan says for a session without a first message. */
const NO_PREVIEW = '(no preview)'

async function historyOf(project: Project, agents: readonly AgentInfo[]): Promise<ProjectSession[]> {
  const root = useWorkspaceStore.getState().root
  if (!root) return []
  const cwd = project.rootPath ? `${root.replace(/\/$/, '')}/${project.rootPath}` : root
  const lists = await Promise.all(agents.map((a) => window.pomade.agents.sessions(a.id, cwd).catch(() => [])))
  return lists.flat().map((r) => ({
    id: r.sessionId,
    agentId: r.agentId,
    title: r.preview === NO_PREVIEW ? null : r.preview.replace(/\s+/g, ' ').trim() || null,
    status: null,
    cwd: r.cwd,
    at: Date.parse(r.startedAt) || 0,
    reported: null
  }))
}

const reading = new Map<Id, Promise<void>>()

/** Read the project's agents and sessions again. */
export function readSessionSources(project: Project): Promise<void> {
  const running = reading.get(project.id)
  if (running) return running
  const read = (async () => {
    const roster = await window.pomade.agents.roster().catch(() => [])
    const agents = visibleAgentsFor(project, roster)
    put(project.id, { agents })
    const fromApp = await window.pomade.agents.projectSessions(project.id).catch(() => null)
    put(project.id, {
      sessions: fromApp ? { from: 'app', sessions: fromApp } : { from: 'history', sessions: await historyOf(project, agents) }
    })
  })().finally(() => reading.delete(project.id))
  reading.set(project.id, read)
  return read
}
