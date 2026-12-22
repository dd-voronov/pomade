// Pomade — T-388 (E-057): the sessions of a project that comments can be sent to, read from the agents
// app's `sessions.list` (`pomade-agents`' docs/CONTRACTS.md "Sessions"). Pure: `main/agent-sessions.ts`
// asks, keeps the copy and hands the renderer one project's sessions.
//
// The app answers every session once, then only what changed since the caller's copy. Of each session
// this keeps what a row of the picker shows and what a resume needs. A session Runner started, one whose
// record does not say who started it, and one with nothing in it to resume are left out here, so no
// surface can offer them.

import { SESSION_STATUSES, type JsonValue, type SessionStatus } from 'pomade-kit/protocol'

import { WORKSPACE_PROJECT_ID, type Id } from './types'

export const SESSIONS_LIST_METHOD = 'sessions.list'

/** A session of a project, open in a tab or not. */
export interface ProjectSession {
  /** The provider's session id. */
  id: string
  agentId: string
  /** Its name, else its first message; null = neither. */
  title: string | null
  /** The label the user gave it, which says nothing about a running process; null = not known. */
  status: SessionStatus | null
  /** The start folder, absolute; null = not recorded. */
  cwd: string | null
  /** When it was last active, in ms; 0 = not known. */
  at: number
}

/** Pomade's copy of the app's sessions. */
export interface SessionsCopy {
  epoch: string
  revision: number
  sessions: ReadonlyMap<string, { session: ProjectSession; projects: readonly string[] }>
}

const TITLE_MAX = 200
/** It ends up in the command line of a resume. */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/

type Shape = Record<string, unknown>
const isObj = (v: unknown): v is Shape => typeof v === 'object' && v !== null && !Array.isArray(v)

/** One line of at most `TITLE_MAX` characters; null when there is none. */
export function sessionTitle(text: unknown): string | null {
  const line = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
  return line === '' ? null : line.slice(0, TITLE_MAX)
}

const timeOf = (v: unknown): number => (typeof v === 'string' ? Date.parse(v) || 0 : 0)

function readSession(v: unknown): { session: ProjectSession; projects: string[] } | null {
  if (!isObj(v) || typeof v.id !== 'string' || !SESSION_ID.test(v.id)) return null
  const { summary, record, attribution } = v
  if (!isObj(summary) || !isObj(record) || !isObj(attribution) || !Array.isArray(attribution.projects)) return null
  if (record.startedByRunner !== undefined || (v.hidden ?? null) !== null) return null
  if (typeof summary.agent !== 'string' || summary.agent === '') return null
  const cwd = summary.cwd ?? record.cwd
  return {
    session: {
      id: v.id,
      agentId: summary.agent,
      title: sessionTitle(record.name) ?? sessionTitle(isObj(summary.firstMessage) ? summary.firstMessage.text : null),
      status: SESSION_STATUSES.find((s) => s === record.status) ?? null,
      cwd: typeof cwd === 'string' && cwd.startsWith('/') ? cwd : null,
      at: timeOf(summary.lastActiveAt) || timeOf(summary.startedAt)
    },
    projects: attribution.projects.filter((p): p is string => typeof p === 'string')
  }
}

/** What to ask: everything, or the changes since `copy`. */
export const sessionsListParams = (copy: SessionsCopy | null): JsonValue =>
  copy ? { since: { epoch: copy.epoch, revision: copy.revision } } : {}

/** `copy` with the app's answer applied; null when the answer is malformed, or holds only changes to a copy
 *  Pomade does not have. */
export function applySessionsAnswer(copy: SessionsCopy | null, answer: unknown): SessionsCopy | null {
  if (!isObj(answer) || typeof answer.epoch !== 'string' || typeof answer.revision !== 'number') return null
  if (!Array.isArray(answer.sessions) || !Array.isArray(answer.removed)) return null
  if (answer.full !== true && copy?.epoch !== answer.epoch) return null
  const sessions = new Map(answer.full === true ? [] : copy?.sessions)
  for (const id of answer.removed as unknown[]) if (typeof id === 'string') sessions.delete(id)
  for (const v of answer.sessions as unknown[]) {
    const read = readSession(v)
    if (read) sessions.set(read.session.id, read)
    else if (isObj(v) && typeof v.id === 'string') sessions.delete(v.id)
  }
  return { epoch: answer.epoch, revision: answer.revision, sessions }
}

/** The sessions the app shows in `projectId`, the last active first. */
export function sessionsOfProject(copy: SessionsCopy, projectId: Id): ProjectSession[] {
  return [...copy.sessions.values()]
    .filter(({ projects }) => (projectId === WORKSPACE_PROJECT_ID ? projects.length === 0 : projects.includes(projectId)))
    .map(({ session }) => session)
    .sort((a, b) => b.at - a.at)
}
