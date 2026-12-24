// Pomade — T-399: `agentTabs.interrupt` (docs/HOST-API.md §4 `agentTabs`). An app ends the current turn of
// the agent in a tab it opened; the agent and its tab stay. Who opened a tab is the tab's `startedByApp`,
// as for `agentTabs.close` (`agent-tab-close.ts`).
//
// Main presses the key and waits for the turn to end (`pty.interruptAgent`, main/agent-interrupt.ts). Here
// the call also waits until the tab's state has caught up with it, so the app's next call — `close` after a
// stop, `sendText` after a change of course — finds the agent at rest.

import type { AgentTabInterruptRefusal, MethodParams } from 'pomade-kit/protocol'

import type { AppCallOutcome, PtyInterruptOutcome } from '@shared/types'
import { agentTab, running, stateOf } from './agent-tab-close'
import { tabsLoaded } from './agent-tab-send'

/** How long the call waits for the workspace's tabs to be restored. */
const LOAD_WAIT_MS = 7000
/** How long the tab's state may take to show the end of the turn main saw. */
const STATE_WAIT_MS = 1000
const RETRY_MS = 50

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const REFUSAL: Record<Exclude<PtyInterruptOutcome, 'interrupted'>, AgentTabInterruptRefusal> = {
  idle: 'idle',
  waits: 'needs-you',
  exited: 'exited',
  'no-agent': 'exited',
  working: 'working'
}

const refused = (reason: AgentTabInterruptRefusal): AppCallOutcome => ({ ok: true, value: { interrupted: false, reason } })

/** Serve `agentTabs.interrupt` for `appId`. */
export async function interruptAgentTabForApp({ tabId }: MethodParams<'agentTabs.interrupt'>, appId: string): Promise<AppCallOutcome> {
  if (!(await tabsLoaded(Date.now() + LOAD_WAIT_MS))) {
    return { ok: false, error: { code: 'not-ready', message: 'The tabs are still being restored' } }
  }
  const found = agentTab(tabId)
  if (!found) return refused('unknown-tab')
  if (found.tab.startedByApp !== appId) return refused('not-yours')
  if (!running(found.tab)) return refused('exited')
  const outcome = await window.pomade.pty.interruptAgent(found.tab.termId).catch((): PtyInterruptOutcome => 'exited')
  if (outcome !== 'interrupted') return refused(REFUSAL[outcome])
  // The tab's state follows main's: idle, or a wait while the input box holds a text that reads like a dialog's option.
  const until = Date.now() + STATE_WAIT_MS
  while (Date.now() < until) {
    const state = stateOf(tabId)
    if (state === 'idle' || state === 'exited') break
    if (state === 'needs-you' && (await window.pomade.pty.agentRest(found.tab.termId).catch(() => 'busy')) === 'draft') break
    await delay(RETRY_MS)
  }
  return { ok: true, value: { interrupted: true } }
}
