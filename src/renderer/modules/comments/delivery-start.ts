// Pomade — T-388 (E-057): sends a review's comments to a session that is in no tab yet: a new one, or one to
// resume. The tab opens through the code of `agentTabs.launch` / `agentTabs.resume` with `background`, so
// the document stays in front, and is the user's own, not an app's; the comments then go in as to any open tab (`delivery-engine.ts`), once the
// agent takes a prompt (`submitInBackground`). A folder-trust or permission dialog holds them back: the
// strip then says that the session needs the user. A start that fails keeps the comments unsent, and so does
// a session that an app runs and no tab shows (T-423): it is never resumed.

import type { AgentTabInfo } from 'pomade-kit/protocol'

import type { ReviewSubject } from '@shared/doc-comments'
import type { AppCallOutcome, Id, Project } from '@shared/types'
import { cleanIpcError } from '../../lib/ipc-errors'
import { useTabsStore } from '../../stores/tabs-store'
import { launchAgentTab } from '../agents/agent-tab-calls'
import { currentAgentTabs } from '../agents/agent-tabs'
import { submitInBackground } from '../agents/background-start'
import { resumeUserSession } from '../agents/user-session'
import { attempt, beginDelivery, changeDelivery, refuse } from './delivery-engine'
import { isFollowed } from './delivery'
import type { Target } from './session-choice'

const agentTab = (tabId: Id): AgentTabInfo | undefined => currentAgentTabs().find((t) => t.tabId === tabId)

function termOf(tabId: Id): string | null {
  for (const tabs of Object.values(useTabsStore.getState().tabsByProject)) {
    const tab = tabs.find((t) => t.id === tabId)
    if (tab) return tab.kind === 'agent' || tab.kind === 'terminal' ? tab.termId : null
  }
  return null
}

async function startAndSend(
  subject: ReviewSubject,
  what: { title: string; sessionId: string | null },
  open: () => Promise<AppCallOutcome>,
  onTab: (tab: AgentTabInfo) => void
): Promise<void> {
  const id = beginDelivery(subject, { ...what, tabId: '', phase: 'starting', startedHere: what.sessionId === null })
  if (id === null) return
  const running = new Set(currentAgentTabs().flatMap((t) => (t.state === 'exited' ? [] : [t.tabId])))
  const outcome = await open().catch((err: unknown) => ({ ok: false as const, error: { code: 'failed', message: cleanIpcError(err) } }))
  if (!outcome.ok) return void changeDelivery(id, (d) => refuse(d, 'not-started', outcome.error.message))
  const { tabId } = outcome.value as { tabId: Id }
  const tab = agentTab(tabId)
  if (tab) onTab(tab)
  changeDelivery(id, (d) => ({ ...d, tabId }))
  // The session was in a tab all along: nothing starts.
  if (running.has(tabId)) return attempt(id)

  let asked = false
  const termId = termOf(tabId)
  if (termId !== null) {
    await submitInBackground(termId, async () => {
      asked = true
      await attempt(id)
      const now = changeDelivery(id, (d) => d)
      return now !== null && isFollowed(now)
    })
  }
  if (!asked) changeDelivery(id, (d) => refuse(d, termOf(tabId) === null ? 'closed' : 'not-started'))
}

/** Start a session of `agentId` in the project's folder, with the comments as its first message. `onTab`: its
 *  tab is open. */
export function sendToNewSession(subject: ReviewSubject, project: Project, agentId: string, onTab: (tab: AgentTabInfo) => void): void {
  void startAndSend(
    subject,
    { title: agentId, sessionId: null },
    () => launchAgentTab(project, { agentId, background: true }),
    onTab
  )
}

/** Resume a session in a tab of its own, or find the tab it is in, and send it the comments. */
export function sendToResumedSession(
  subject: ReviewSubject,
  project: Project,
  session: Extract<Target, { kind: 'session' }>,
  onTab: (tab: AgentTabInfo) => void
): void {
  const { agentId, id: sessionId, title, cwd } = session
  void startAndSend(
    subject,
    { title, sessionId },
    () => resumeUserSession(project, { agentId, sessionId, ...(cwd === null ? {} : { cwd }), background: true }),
    onTab
  )
}
