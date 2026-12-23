// Pomade — T-423: a session the user goes to, or sends comments to, from Pomade itself. An app that runs
// agents reports its sessions to the agents app (`SessionReport`), and a resume of one would put a second
// agent on it. So, in this order:
//
//   1. a live agent tab shows the session: that tab, whoever runs it;
//   2. an app runs the session: `openUserSession` opens the page the app named for it, and
//      `resumeUserSession`, which carries comments, refuses; without a page that opens, nothing starts;
//   3. it runs now outside agent tabs, as in a Runner run: refused;
//   4. otherwise the session is resumed (`resumeAgentSession`).
//
// 2 and 3 are asked of the agents app at the call: a session that has ended since a row was read resumes.
// An app's own `agentTabs.resume` does not come here: it may resume the sessions it runs.

import type { AgentTabInfo } from 'pomade-kit/protocol'

import { reportingApp, type SessionReport } from '@shared/project-sessions'
import type { AppCallOutcome, Project } from '@shared/types'
import { useAppsStore } from '../../stores/apps-store'
import { openAppPage } from '../apps/delegated-calls'
import { projectRefOf } from '../apps/project-ref'
import { boundTab, resumeAgentSession, returnTab } from './agent-tab-calls'

interface UserSession {
  agentId: string
  sessionId: string
  /** Where it ran (absolute); default the project's folder. */
  cwd?: string
  /** Its tab does not come to the front. */
  background?: boolean
}

/** The live agent tab in a tab strip that shows the session; a group's own session is in none. */
export function shownTab(agentId: string, sessionId: string): Pick<AgentTabInfo, 'tabId' | 'projectId'> | undefined {
  const tab = boundTab(agentId, sessionId)
  return tab?.groupId === undefined ? tab : undefined
}

const refused = (message: string): AppCallOutcome => ({ ok: false, error: { code: 'not-ready', message } })

async function reach(
  project: Project,
  session: UserSession,
  ofApp: (report: SessionReport, name: string) => AppCallOutcome | Promise<AppCallOutcome>
): Promise<AppCallOutcome> {
  const tab = shownTab(session.agentId, session.sessionId)
  if (tab) return returnTab(tab, session.background)
  const { agents } = window.pomade
  const [report, run] = await Promise.all([agents.sessionReport(session.sessionId), agents.sessionRun(session.sessionId)])
  if (report) return ofApp(report, reportingApp(report, useAppsStore.getState().apps))
  if (run) return refused(`it runs now ${run.job === null ? 'outside Pomade' : `in the Runner job “${run.job}”`} and is in no agent tab. Try again when it ends`)
  return resumeAgentSession(project, session)
}

/** Bring the session in front: its tab, the page of the app that runs it, or a resume in `project`. */
export function openUserSession(project: Project, session: UserSession): Promise<AppCallOutcome> {
  return reach(project, session, async ({ app, page }, name) => {
    if (app === null || page === null) return refused(`it belongs to ${name}, which named no page for it. Pomade does not resume it`)
    const opened = await openAppPage(app, page, projectRefOf(project.id))
    return opened.ok ? opened : refused(`it belongs to ${name}, whose page did not open. ${opened.error.message}`)
  })
}

/** The session's tab, or a resume in `project`; refused when no tab shows it and an app runs it, or it runs elsewhere now. */
export function resumeUserSession(project: Project, session: UserSession): Promise<AppCallOutcome> {
  return reach(project, session, (_report, name) => refused(`it belongs to ${name} and is in no agent tab`))
}
