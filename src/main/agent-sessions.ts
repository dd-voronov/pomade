// Pomade — E-043: what the agents app (`pomade-agents`) tells the platform about agent sessions,
// through the broker (PLATFORM rule 7; contract in `pomade-kit/protocol` agent-sessions):
//
//   appAgentsLiveIn(folder)          `sessions.liveIn` — agent tabs, Runner runs and apps' own
//                                    sessions at or below a folder, asked afresh each time: an app
//                                    ends a session, reports it and merges at once. Null when the
//                                    agents app is absent, not responding or answered malformed
//                                    (agents-live.ts then answers alone)
//   branchSession(folder, branch)    `sessions.forRepo` — the session behind an In progress row, with
//                                    its `sessionReport`
//   projectSessions(projectId)       `sessions.list` — a project's sessions, without Runner's; null
//                                    without an answer (T-388: the picker of the comments)
//   sessionReport(sessionId)         `sessions.list` — what the app that runs a session said of it, asked
//                                    before Pomade resumes one (T-423)
//   sessionRun(sessionId)            `sessions.liveIn` — whether the session runs now outside agent tabs, as in
//                                    a Runner run: asked before a resume too
//
// An app that let a call time out is not asked again for QUIET_MS, so a hung app costs one
// timeout, not one per row. `sessions.list` may be big when it is answered whole: its timeout silences
// only itself, so that "is an agent live here?" is still asked, and no row waits for it longer than
// for `sessions.forRepo` alone.
//
// The first ask opens one watch for the whole panel: the app starting or stopping to serve, or
// publishing `sessions.changed` or `liveNow.changed`, broadcasts `git:sessions` — In progress and
// the branch tab read again.

import { promises as fsp } from 'node:fs'

import {
  PLATFORM_CLIENT_ID,
  SESSIONS_APP_ID,
  SESSIONS_FOR_REPO_METHOD,
  SESSIONS_LIVE_IN_METHOD,
  checkLiveIn,
  checkRepoSessions,
  type JsonValue,
  type LiveSession
} from 'pomade-kit/protocol'

import type { IpcMain } from 'electron'

import { CH, EV } from '@shared/ipc-api'
import { pickBranchSession, type BranchSession } from '@shared/git-branches'
import {
  SESSIONS_LIST_METHOD,
  applySessionsAnswer,
  sessionsListParams,
  sessionsOfProject,
  type ProjectSession,
  type SessionReport,
  type SessionRun,
  type SessionsCopy
} from '@shared/project-sessions'
import type { Id } from '@shared/types'
import { rosterName } from './agent-service'
import { callFromPlatform, isServing, onServingChange } from './app-broker'
import { openBusConnection } from './event-bus'
import { defineHandler } from './ipc'
import { safeBroadcast } from './windows'

/** How long a platform read waits for the agents app. */
const TIMEOUT_MS = 1500
/** How long an app that timed out is left alone. */
const QUIET_MS = 10_000

/** The app's own notices (`<appId>:<event>` on the bus): which sessions exist and what they are
 *  doing, and what is live now — each moves what a row shows. */
const SESSION_EVENTS = [`${SESSIONS_APP_ID}:sessions.changed`, `${SESSIONS_APP_ID}:liveNow.changed`]

let quietUntil = 0
let listQuietUntil = 0
let watching = false

/** One listener for the whole panel. An app that comes back is asked at once, whatever its last
 *  timeout was. */
function startWatching(): void {
  if (watching) return
  watching = true
  const changed = (): void => safeBroadcast(EV.gitSessions)
  openBusConnection({ appId: PLATFORM_CLIENT_ID, deliver: (name) => SESSION_EVENTS.includes(name) && changed() }, SESSION_EVENTS)
  onServingChange((appId) => {
    if (appId !== SESSIONS_APP_ID) return
    quietUntil = 0
    listQuietUntil = 0
    changed()
  })
}

async function ask(method: string, params: JsonValue): Promise<unknown> {
  startWatching()
  const list = method === SESSIONS_LIST_METHOD
  if (!isServing(SESSIONS_APP_ID) || isQuiet(list)) return null
  const outcome = await callFromPlatform({ app: SESSIONS_APP_ID, method, params, timeoutMs: TIMEOUT_MS })
  if (outcome.ok) return outcome.value
  if (outcome.error.code === 'app-not-responding') {
    if (list) listQuietUntil = Date.now() + QUIET_MS
    else quietUntil = Date.now() + QUIET_MS
  }
  return null
}

/** The app is left alone now; `list`: for `sessions.list`. */
const isQuiet = (list: boolean): boolean => Date.now() < Math.max(quietUntil, list ? listQuietUntil : 0)

async function real(path: string): Promise<string> {
  return fsp.realpath(path).catch(() => path)
}

/** `sessions.liveIn`: what the agents app sees running at or below `folder`. */
export async function appAgentsLiveIn(folder: string): Promise<LiveSession[] | null> {
  const answer = await ask(SESSIONS_LIVE_IN_METHOD, { folder: await real(folder) })
  if (answer === null) return null
  const checked = checkLiveIn(answer)
  return checked.ok ? checked.result.sessions : null
}

/** Where the session runs now outside agent tabs (a Runner run, by its job's name; null = not named); null = nowhere,
 *  or no agents app tells. The source tells a run from a tab that closed a moment ago and is still listed. */
export async function sessionRun(sessionId: string): Promise<SessionRun | null> {
  const run = (await appAgentsLiveIn('/'))?.find((s) => s.sessionId === sessionId && s.source !== 'tab')
  return run ? { job: run.job } : null
}

/** `sessions.setStatus`: the session becomes Done; false without the app, or when it did not do it. */
export async function setSessionDone(sessionId: string): Promise<boolean> {
  return (await ask('sessions.setStatus', { ids: [sessionId], status: 'done' })) !== null
}

/** `sessions.forRepo`: the session behind a worktree (its folder) or a branch (the repository's
 *  folder and the branch); null without an answer or a session. */
export async function branchSession(folder: string, branch: string | null): Promise<BranchSession | null> {
  const params: JsonValue = branch === null ? { folder: await real(folder) } : { folder: await real(folder), branch }
  const until = Date.now() + TIMEOUT_MS
  const sessions = checkRepoSessions(await ask(SESSIONS_FOR_REPO_METHOD, params))
  const s = sessions ? pickBranchSession(sessions) : null
  if (!s) return null
  const [agentName, reported] = await Promise.all([rosterName(s.agent), rowReport(s.id, until)])
  return { id: s.id, agentId: s.agent, agentName, name: s.name, live: s.live, cwd: s.cwd, projectId: s.project, reported }
}

/** What the app has told so far: the next ask brings only the changes. */
let copy: SessionsCopy | null = null
let reading: Promise<SessionsCopy | null> | null = null
/** A row was shown without waiting for the first answer. */
let rowsBehind = false

async function readSessions(): Promise<SessionsCopy | null> {
  const answer = await ask(SESSIONS_LIST_METHOD, sessionsListParams(copy))
  if (answer === null) return null
  // A malformed answer drops the copy: the next ask is for everything.
  copy = applySessionsAnswer(copy, answer)
  if (copy && rowsBehind) {
    rowsBehind = false
    safeBroadcast(EV.gitSessions)
  }
  return copy
}

/** The app's sessions now, one ask at a time; null without an answer. */
const currentSessions = (): Promise<SessionsCopy | null> => (reading ??= readSessions().finally(() => (reading = null)))

/** `sessions.list`: the sessions the agents app shows in a project, Runner's left out; null when it is
 *  absent, not responding or answered malformed. */
export async function projectSessions(projectId: Id): Promise<ProjectSession[] | null> {
  const now = await currentSessions()
  return now && sessionsOfProject(now, projectId)
}

/** `sessionReport` for a row, which waits for it until `until` at most. Not known by then: what the last answer
 *  said; without one the row shows as an ordinary one until the answer comes, and its click asks again. */
async function rowReport(sessionId: string, until: number): Promise<SessionReport | null> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), Math.max(0, until - Date.now()))))
  const report = await Promise.race([sessionReport(sessionId).catch(() => null), late])
  clearTimeout(timer)
  if (report !== 'late') return report
  if (!copy) rowsBehind = true
  return copy?.reports.get(sessionId) ?? null
}

/** What the app that runs the session said of it, from the last answer when there is none now; null = no app
 *  is known to run it, or no agents app tells. Throws while an agents app that has told nothing yet does not
 *  respond: a resume then could put a second agent on the session. */
export async function sessionReport(sessionId: string): Promise<SessionReport | null> {
  const known = (await currentSessions()) ?? copy
  if (!known && isServing(SESSIONS_APP_ID) && isQuiet(true)) {
    throw new Error('the Agents app did not answer whether another app runs it. Try again in a moment')
  }
  return known?.reports.get(sessionId) ?? null
}

export function registerAgentSessions(ipc: IpcMain): void {
  defineHandler(ipc, CH.agents.projectSessions, (_e, projectId) => projectSessions(projectId))
  defineHandler(ipc, CH.agents.sessionReport, (_e, sessionId) => sessionReport(sessionId))
  defineHandler(ipc, CH.agents.sessionRun, (_e, sessionId) => sessionRun(sessionId))
}
