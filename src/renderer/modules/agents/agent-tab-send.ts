// Pomade — T-382: `agentTabs.sendText` (docs/HOST-API.md §4 `agentTabs`). Submits an app's text to the
// agent running in a tab, wherever the tab is: no project or tab is switched, nothing is focused.
//
// Main types it, one try at a time (`pty.submitMessage`, main/agent-submit.ts), only into the agent's
// empty input box. Here is what a try does not know: which session the tab is on — checked right before
// each try — and when to try again. An agent that starts, redraws or was just typed into gets a moment;
// one that waits for the user is reported at once. Sends to one tab go one after another.
//
// A sent text is the tab's prompt like one the user submits: it opens the session binding when one is
// due (`handleSubmit`). An agent's first message and the text left in its input box for the user go
// the same way (`typeTextToAgent`, `first-message.ts`).
//
// S-068 — a tab of an earlier run that waits to come back has no agent running: it is refused as `exited`
// and stays as it is. Only opening its project, a popup that shows it or a resume of its session brings
// it back (`terminals-store.ts`), never a text.

import type { AgentTabSendRefusal, MethodParams } from 'pomade-kit/protocol'

import type { AppCallOutcome, Id, PtySubmitOutcome, TerminalTab } from '@shared/types'
import { useTabsStore } from '../../stores/tabs-store'
import { isSessionUnsure, useTerminalsStore, waitsToComeBack } from '../../stores/terminals-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { tabsRestored } from '../apps/platform-events'

/** How long a try is repeated while the agent is only not ready. */
const READY_WAIT_MS = 3000
const RETRY_MS = 100
/** Nothing is typed later than this after the call: a socket client's call times out at 10 s, and its
 *  text must not arrive after the caller was told it failed. */
const CALL_MAX_MS = 7000

/** The refusal a try that never got through ends as. */
const REFUSAL: Record<Exclude<PtySubmitOutcome, 'sent'>, AgentTabSendRefusal> = {
  exited: 'exited',
  'no-agent': 'exited',
  waits: 'needs-you',
  'no-input': 'needs-you',
  typing: 'draft',
  draft: 'draft'
}
/** Outcomes that a moment later may be another. */
const PASSING: readonly PtySubmitOutcome[] = ['no-agent', 'no-input', 'typing']

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** The last send of each tab, done or not: the next one waits for it. */
const queues = new Map<Id, Promise<unknown>>()

function terminalTab(tabId: Id): { projectId: Id; tab: TerminalTab } | null {
  for (const [projectId, tabs] of Object.entries(useTabsStore.getState().tabsByProject)) {
    const tab = tabs.find((t): t is TerminalTab => t.id === tabId && (t.kind === 'agent' || t.kind === 'terminal'))
    if (tab) return { projectId, tab }
  }
  return null
}

/** Every project's tabs are in the store: a tab that is missing is closed, not still to be loaded. */
export async function tabsLoaded(until: number): Promise<boolean> {
  const loaded = (): boolean => {
    const ws = useWorkspaceStore.getState()
    return ws.hydrated && tabsRestored(ws.projects, ws.groups, useTabsStore.getState().hydratedProjects)
  }
  while (!loaded()) {
    if (Date.now() >= until) return false
    await delay(RETRY_MS)
  }
  return true
}

/** What the tab is, as a try reads it before anything is typed. */
export interface SendTarget {
  tab: TerminalTab
  /** A tab of an earlier run that has not come back yet. */
  waits: boolean
  /** The tab may be on another session than the one it is bound to (`isSessionUnsure`). */
  sessionUnsure: boolean
}

/** Why no try is made at all, in the documented order — `exited`, then `other-session`; null = try. */
export function sendRefusal({ tab, waits, sessionUnsure }: SendTarget, sessionId: string | undefined): 'exited' | 'other-session' | null {
  if (tab.kind !== 'agent' || tab.status !== 'live' || waits) return 'exited'
  if (sessionId !== undefined && (tab.resumeSessionId !== sessionId || tab.bindState === 'unbound' || sessionUnsure)) return 'other-session'
  return null
}

const refused = (reason: AgentTabSendRefusal): AppCallOutcome => ({ ok: true, value: { sent: false, reason } })

type How = 'send' | 'type'

async function send({ tabId, text, sessionId }: MethodParams<'agentTabs.sendText'>, callUntil: number, how: How): Promise<AppCallOutcome> {
  if (!(await tabsLoaded(callUntil))) return { ok: false, error: { code: 'not-ready', message: 'The tabs are still being restored' } }
  const until = Math.min(Date.now() + READY_WAIT_MS, callUntil)
  let last: Exclude<PtySubmitOutcome, 'sent'> = 'no-input'
  for (;;) {
    const found = terminalTab(tabId)
    if (!found) return { ok: false, error: { code: 'not-found', message: `No agent tab ${JSON.stringify(tabId)}` } }
    const { projectId, tab } = found
    const refusal = sendRefusal({ tab, waits: waitsToComeBack(tabId), sessionUnsure: isSessionUnsure(tabId) }, sessionId)
    if (refusal !== null) return refused(refusal)
    if (Date.now() >= until) return refused(REFUSAL[last])
    const outcome = await window.pomade.pty.submitMessage(tab.termId, text, how)
    if (outcome === 'sent') {
      if (how === 'send') useTerminalsStore.getState().handleSubmit(projectId, tabId, text.trim().split(/\r?\n/)[0].trim())
      return { ok: true, value: { sent: true } }
    }
    if (!PASSING.includes(outcome)) return refused(REFUSAL[outcome])
    last = outcome
    await delay(RETRY_MS)
  }
}

function queued(params: MethodParams<'agentTabs.sendText'>, how: How): Promise<AppCallOutcome> {
  const callUntil = Date.now() + CALL_MAX_MS
  const run = (queues.get(params.tabId) ?? Promise.resolve()).then(() => send(params, callUntil, how))
  const settled = run.catch(() => undefined)
  queues.set(params.tabId, settled)
  void settled.then(() => {
    if (queues.get(params.tabId) === settled) queues.delete(params.tabId)
  })
  return run
}

/** Serve `agentTabs.sendText`. */
export function sendTextToAgent(params: MethodParams<'agentTabs.sendText'>): Promise<AppCallOutcome> {
  return queued(params, 'send')
}

/** Type `text` into the input box of the agent in the tab and leave it unsent, for the user to edit and send;
 *  waits and refuses as `sendTextToAgent` does. */
export function typeTextToAgent(tabId: Id, text: string): Promise<AppCallOutcome> {
  return queued({ tabId, text }, 'type')
}
