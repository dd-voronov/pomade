// Pomade — T-396: an agent started with words — an app's launch prompt, a review's comments, the file and
// the quote of "New agent chat" — gets them once its input box is on screen and takes text, read the way
// `agentTabs.sendText` reads it (`pty.inputState`, the agent scanner in main). An agent that takes seconds
// to start puts its terminal in raw mode only then: an Enter typed before is a new line, and the message
// sits unsent or arrives broken.
//
// Waiting ends three ways: the box takes text; the agent is gone (its shell is, or it ended and the tab is
// a terminal again); or it has shown neither its box nor a dialog for `START_MAX_MS`. A dialog — folder
// trust, a permission — is the user's to answer, so the time it is up does not count. Nothing is typed into
// a shell under an agent that did not start: the words may be a website's, and at a prompt they would be
// one Enter from running as commands.

import type { TerminalTab } from '@shared/types'
import { useToastStore } from '../../hooks/useToast'
import { useTabsStore } from '../../stores/tabs-store'
import { sendTextToAgent, typeTextToAgent } from './agent-tab-send'

/** How long an agent may show neither its input box nor a dialog before it is taken as not started: a
 *  cold start of claude or codex with a slow login shell takes seconds, rarely ten; a command that is
 *  not found ends at once and is caught by its end, not by this. */
export const START_MAX_MS = 30_000
const POLL_MS = 150

/** The bound in effect: the constant, or the e2e hook's override. */
function startMaxMs(): number {
  return (window as unknown as { __pomadeAgentStartMaxMs?: number }).__pomadeAgentStartMaxMs ?? START_MAX_MS
}

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** The tab of `termId` while its agent is there, or null: the tab was closed, or the agent ended. */
export function agentTabOf(termId: string): TerminalTab | null {
  for (const tabs of Object.values(useTabsStore.getState().tabsByProject)) {
    const tab = tabs.find((t) => (t.kind === 'agent' || t.kind === 'terminal') && t.termId === termId)
    if (tab) return tab.kind === 'agent' && tab.status === 'live' ? tab : null
  }
  return null
}

/** Wait until the agent in `termId` takes text: its tab, or why not — `gone`, or `late` (`START_MAX_MS`). */
export async function awaitAgentInput(termId: string): Promise<TerminalTab | 'gone' | 'late'> {
  let until = Date.now() + startMaxMs()
  for (;;) {
    if (!agentTabOf(termId)) return 'gone'
    const state = await window.pomade.pty.inputState(termId)
    // A box with a draft counts too: the try that follows sets it aside, or says why it cannot.
    if (state === 'ready' || state === 'draft') return agentTabOf(termId) ?? 'gone'
    if (state === 'exited') return 'gone'
    if (state === 'waits') until = Date.now() + startMaxMs()
    else if (Date.now() >= until) return 'late'
    await delay(POLL_MS)
  }
}

const NOT_STARTED = 'The agent did not start, so nothing was handed over to it.'

/** Why the agent took nothing, in the toast's words. */
function refusal(outcome: Awaited<ReturnType<typeof sendTextToAgent>>): string | null {
  if (!outcome.ok) return NOT_STARTED
  const value = outcome.value as { sent: true } | { sent: false; reason: string }
  if (value.sent) return null
  if (value.reason === 'needs-you') return 'The agent waits for you, so nothing was handed over to it.'
  if (value.reason === 'draft') return 'Text is already in the agent’s input box, so nothing was handed over to it.'
  return NOT_STARTED
}

/** Submit `text` to the agent in tab `tabId`, which takes text, as its first message: whether it went in. */
export async function submitFirst(tabId: string, text: string): Promise<boolean> {
  return refusal(await sendTextToAgent({ tabId, text })) === null
}

/** Hand the agent just started in `termId`, in a tab in front, its first words: `send` submitted as its
 *  first message, then `type` left in its input box unsent, for the user to edit and send. What it does not
 *  take, a toast says. */
export async function handOver(termId: string, words: { send?: string; type?: string }): Promise<void> {
  const tab = await awaitAgentInput(termId)
  if (typeof tab === 'string') return void useToastStore.getState().push(NOT_STARTED, 'error')
  for (const [how, text] of [
    ['send', words.send],
    ['type', words.type]
  ] as const) {
    if (!text) continue
    const outcome = how === 'send' ? await sendTextToAgent({ tabId: tab.id, text }) : await typeTextToAgent(tab.id, text)
    const refused = refusal(outcome)
    if (refused) return void useToastStore.getState().push(refused, 'error')
  }
}
