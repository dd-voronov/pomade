// Pomade — T-388 (E-057): the choice of a session for a document's comments, without stores: what the choice
// leads to now, the sessions the picker lists and finds, and the agent a new session starts with.

import type { AgentTabInfo } from 'pomade-kit/protocol'

import type { SessionChoice } from '@shared/doc-comments'
import type { ProjectSession } from '@shared/project-sessions'

/** The project's sessions as last read: from the agents app, or from Pomade's own session history, which
 *  knows no status and no names. */
export interface SessionList {
  from: 'app' | 'history'
  sessions: readonly ProjectSession[]
}

/** The rows under "Other active sessions". */
export const OTHER_SESSIONS_MAX = 10
/** The rows of a search; more are only counted. */
export const FOUND_SESSIONS_MAX = 50

/** Where the comments go. */
export type Target =
  | { kind: 'new'; agentId: string | null }
  | { kind: 'tab'; tab: AgentTabInfo }
  /** Its agent runs in no tab: it is resumed first. */
  | { kind: 'session'; id: string; agentId: string; title: string; cwd: string | null }

export function targetOf(choice: SessionChoice | null, tabs: readonly AgentTabInfo[], agentId: string | null): Target {
  if (choice === null) return { kind: 'new', agentId }
  if (choice.kind === 'new') return choice
  const running = tabs.filter((t) => t.state !== 'exited')
  const tab =
    running.find((t) => t.tabId === choice.tabId) ??
    running.find((t) => choice.sessionId !== null && t.sessionId === choice.sessionId && t.agentId === choice.agentId)
  if (tab) return { kind: 'tab', tab }
  if (choice.sessionId === null) return { kind: 'new', agentId }
  return { kind: 'session', id: choice.sessionId, agentId: choice.agentId, title: choice.title, cwd: choice.cwd }
}

/** The choice of the session in `tab`. `before`: what is known of it while the tab does not say. */
export function tabChoice(tab: AgentTabInfo, before: SessionChoice | null = null): SessionChoice {
  const known = before?.kind === 'session' && before.tabId === tab.tabId ? before : null
  return {
    kind: 'session',
    tabId: tab.tabId,
    sessionId: tab.sessionId ?? known?.sessionId ?? null,
    agentId: tab.agentId,
    title: tab.title,
    cwd: tab.cwd ?? known?.cwd ?? null
  }
}

export const sessionName = (s: ProjectSession): string => s.title ?? 'Unnamed session'

export const sessionChoice = (s: ProjectSession): SessionChoice => ({
  kind: 'session',
  tabId: null,
  sessionId: s.id,
  agentId: s.agentId,
  title: sessionName(s),
  cwd: s.cwd
})

const newestFirst = (a: ProjectSession, b: ProjectSession): number => b.at - a.at

/** The sessions without an open tab, the last active first: the Active ones, or all of a history. None that an
 *  app runs: only its open tab takes comments. */
export function otherSessions(list: SessionList, tabs: readonly AgentTabInfo[]): ProjectSession[] {
  const open = new Set(tabs.map((t) => t.sessionId))
  return list.sessions
    .filter((s) => !open.has(s.id) && s.reported === null && (list.from === 'history' || s.status === 'active'))
    .sort(newestFirst)
    .slice(0, OTHER_SESSIONS_MAX)
}

/** Every session with all the words of `query` in its name or agent, the last active first; one that an app
 *  runs only while an agent tab shows it. */
export function findSessions(list: SessionList, query: string, tabs: readonly AgentTabInfo[]): ProjectSession[] {
  const shown = (s: ProjectSession): boolean =>
    tabs.some((t) => t.state !== 'exited' && t.groupId === undefined && t.sessionId === s.id && t.agentId === s.agentId)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return list.sessions
    .filter((s) => {
      if (s.reported !== null && !shown(s)) return false
      const text = `${sessionName(s)} ${s.agentId}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
    .sort(newestFirst)
}

/** The agent used last in a project, of `agentIds`, the ones it shows; else the first of them. A tab counts by its
 *  launch only when its session is not listed: a restart launches every tab again. */
export function lastUsedAgent(agentIds: readonly string[], tabs: readonly AgentTabInfo[], list: SessionList | null): string | null {
  const listed = new Set(list?.sessions.map((s) => s.id))
  const uses = [
    ...(list?.sessions ?? []).map((s) => ({ agentId: s.agentId, at: s.at })),
    ...tabs
      .filter((t) => t.launchedAt !== null && !(t.sessionId !== null && listed.has(t.sessionId)))
      .map((t) => ({ agentId: t.agentId, at: Date.parse(t.launchedAt ?? '') || 0 }))
  ].filter((u) => agentIds.includes(u.agentId))
  const last = uses.reduce<{ agentId: string; at: number } | null>((best, u) => (best && best.at >= u.at ? best : u), null)
  return last?.agentId ?? agentIds[0] ?? null
}
