// Pomade — T-393: `agentTabs.close` (docs/HOST-API.md §4 `agentTabs`). An app ends the agent of a tab
// it opened and closes the tab, the way the user's own close does once confirmed (`closeTab`: the tab
// leaves the strip, the PTY reaper kills its shell and the agent in it), without asking the user.
//
// Who opened a tab is the tab's `startedByApp`, set by `agentTabs.launch` and by a `resume` that opens
// a new tab, and kept with the tab across restarts. A tab the user opened, or another app, is refused.
//
// Nothing of the user's is taken away: an agent that is busy, waits for the user or holds their unsent
// text stays, read the way "Finish and close session" reads it (`pty.agentRest`). An agent whose turn is
// over but whose background work still goes (a shell its turn left running) stays too, unless the app
// asks to end that work (`endBackgroundWork`, T-406): the CLI ends its background shells as its tab's
// shell is killed. An agent that shows idle while its screen does not read as resting yet — it has just
// started, or redraws — gets a moment. An agent that is no longer running (a dead tab, or one restored and
// not revived) closes at once.

import type { AgentRest, AppCallOutcome, Id, TerminalTab } from '@shared/types'
import type { AgentTabCloseRefusal, AgentTabState, MethodParams } from 'pomade-kit/protocol'

import { useTabsStore } from '../../stores/tabs-store'
import { tabsLoaded } from './agent-tab-send'
import { currentAgentTabs } from './agent-tabs'

/** How long the call waits for the workspace's tabs to be restored. */
const LOAD_WAIT_MS = 7000
/** How long an agent that shows idle but whose screen does not read as resting yet (it has just
 *  started, or redraws) gets to settle, and how often it is read again meanwhile. */
const SETTLE_WAIT_MS = 2000
const RETRY_MS = 100

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export function agentTab(tabId: Id): { projectId: Id; tab: TerminalTab } | null {
  for (const [projectId, tabs] of Object.entries(useTabsStore.getState().tabsByProject)) {
    const tab = tabs.find((t): t is TerminalTab => t.id === tabId && t.kind === 'agent')
    if (tab) return { projectId, tab }
  }
  return null
}

/** Why the running agent may not be closed; `null` = it may. `state` tells a wait for the user from
 *  any other busy screen; `endBackgroundWork`: background work after the turn does not keep it. */
export function closeRefusal(rest: AgentRest, state: AgentTabState, endBackgroundWork = false): AgentTabCloseRefusal | null {
  switch (rest) {
    case 'rests':
      return null
    case 'draft':
      return 'draft'
    case 'background':
      return endBackgroundWork ? null : 'working'
    case 'busy':
      return state === 'needs-you' ? 'needs-you' : 'working'
  }
}

const refused = (reason: AgentTabCloseRefusal): AppCallOutcome => ({ ok: true, value: { closed: false, reason } })

/** The agent in the tab runs: its tab is live and its state is not `exited`. */
export function running(tab: TerminalTab): boolean {
  return tab.status === 'live' && stateOf(tab.id) !== 'exited'
}

export function stateOf(tabId: Id): AgentTabState {
  return currentAgentTabs().find((t) => t.tabId === tabId)?.state ?? 'exited'
}

/** Serve `agentTabs.close` for `appId`. */
export async function closeAgentTabForApp({ tabId, endBackgroundWork }: MethodParams<'agentTabs.close'>, appId: string): Promise<AppCallOutcome> {
  if (!(await tabsLoaded(Date.now() + LOAD_WAIT_MS))) {
    return { ok: false, error: { code: 'not-ready', message: 'The tabs are still being restored' } }
  }
  let found = agentTab(tabId)
  if (!found) return refused('unknown-tab')
  if (found.tab.startedByApp !== appId) return refused('not-yours')
  const until = Date.now() + SETTLE_WAIT_MS
  while (running(found.tab)) {
    const { termId } = found.tab
    const rest = await window.pomade.pty.agentRest(termId).catch(() => 'busy' as const)
    // The tab may have changed while main looked: read it again.
    found = agentTab(tabId)
    if (!found) return refused('unknown-tab')
    if (found.tab.startedByApp !== appId) return refused('not-yours')
    if (!running(found.tab)) break
    const state = stateOf(tabId)
    const refusal = found.tab.termId === termId ? closeRefusal(rest, state, endBackgroundWork === true) : 'working'
    if (refusal === null) break
    if (rest !== 'busy' || state !== 'idle' || Date.now() >= until) return refused(refusal)
    await delay(RETRY_MS)
  }
  useTabsStore.getState().closeTab(found.projectId, tabId)
  return { ok: true, value: { closed: true } }
}
