// Pomade — T-385: an agent started in the background (docs/HOST-API.md §4 `agentTabs`,
// `background: true`): where its tab goes, and how its first prompt reaches an agent nobody looks at.
//
// The pane of a tab that was never shown is mounted all the same, and its PTY runs at the spawn size
// (80×24) until the tab is first shown, so the agent starts and draws as in a tab in front. What a
// background start needs of its own:
//   • the first prompt waits for the agent's input box (`awaitAgentInput`, first-message.ts), as one in
//     front does; nobody is there to see a prompt that got lost. A folder-trust or permission dialog
//     holds it back — its Enter would answer the dialog. A prompt dropped because the agent showed
//     neither within the bound (`late`) is told: to the person by a toast that can show the tab, and
//     to the app whose launch opened the tab by `agentTab.promptDropped` (`tellPromptDropped`). One
//     dropped because the agent ended needs no word: the tab leaves the list (`agentTab.changed`
//     `closed`).
//   • prompts in one folder are submitted one after another, each once the one before has its
//     session: the session watcher tells sessions of one folder apart only by the order in which they
//     were prompted (docs/modules/agents/session-attribution.md "Disambiguation").

import { groupOfTabsKey, publicProjectId } from '@shared/group-sessions'
import type { Id, TerminalTab } from '@shared/types'

import { useToastStore } from '../../hooks/useToast'
import { useAgentLiveStore } from '../../stores/agent-live-store'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { inTurn } from './background-prompt'
import { agentTabOf, awaitAgentInput } from './first-message'

/** How often a starting agent is looked at. */
const POLL_MS = 150
/** How long the next prompt in a folder waits for the session of the one before. */
const SESSION_WAIT_MS = 10_000

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const needsYou = (termId: string): boolean => useAgentLiveStore.getState().states[termId] === 'needs-you'

/** Wait until the tab's session is known, or known to be unsure, or its agent is gone. */
async function awaitSession(termId: string): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < SESSION_WAIT_MS) {
    const tab = agentTabOf(termId)
    if (!tab || tab.bindState !== undefined) return
    await delay(POLL_MS)
  }
}

/** Submit a background agent's first prompt with `submit`, when the agent takes it and it is its
 *  folder's turn. Nothing is typed when the agent did not start or ended first: its shell would run it.
 *  A `submit` that typed nothing answers false: no session follows, so the folder's next turn is due.
 *  Answers how it ended: `submit` ran (`asked`), the agent is `gone`, or it showed neither its input box
 *  nor a dialog within `START_MAX_MS` (`late`). */
export async function submitInBackground(termId: string, submit: () => Promise<boolean | void>): Promise<'asked' | 'gone' | 'late'> {
  for (;;) {
    const tab = await awaitAgentInput(termId)
    if (typeof tab === 'string') return tab
    let asked = false
    const settled = await inTurn(tab.cwdAtLaunch ?? tab.cwd, async () => {
      if (!agentTabOf(termId)) return true
      if (needsYou(termId)) return false // a dialog came up while others had their turn
      asked = true
      if ((await submit()) !== false) await awaitSession(termId)
      return true
    })
    if (settled) return asked ? 'asked' : 'gone'
  }
}

/** The toast's words for a background tab's prompt that was dropped as late. */
export const promptDroppedMessage = (title: string): string =>
  `The agent in the background tab “${title}” did not start, so nothing was handed over to it.`

/** The launch prompt of `tab`, an agent tab opened in the background, was dropped as late: a toast tells the
 *  person, with a button that shows the tab, and the app whose launch opened it hears `agentTab.promptDropped`.
 *  T-403 — a group's session is in no strip: its toast shows no button, and the app hears it as the
 *  Workspace project's. */
export function tellPromptDropped(tab: TerminalTab): void {
  const inStrip = groupOfTabsKey(tab.projectId) === null
  useToastStore.getState().push(promptDroppedMessage(tab.title), 'error', {
    testId: 'prompt-dropped-toast',
    ...(inStrip
      ? {
          action: {
            label: 'Show tab',
            testId: 'prompt-dropped-show',
            run: () => {
              useWorkspaceStore.getState().setActiveProject(tab.projectId)
              useTabsStore.getState().setActive(tab.projectId, tab.id)
            }
          }
        }
      : {})
  })
  if (tab.startedByApp === undefined || tab.agentId === undefined) return
  void window.pomade.events.platform(
    'agentTab.promptDropped',
    { tabId: tab.id, projectId: publicProjectId(tab.projectId), agentId: tab.agentId },
    tab.startedByApp
  )
}

/** The places background tabs take, in the order their calls arrived: the counter is read
 *  synchronously when a call reaches the renderer, before anything it awaits (the roster, the
 *  project's tabs, the PTY), so two starts that come back in another order still stand in the order
 *  they were made. */
let lastPlace = 0

/** Take the next place in a row of background tabs. Take it where the call arrives, before any await. */
export function takeBackgroundPlace(): number {
  return ++lastPlace
}

/** project → the row of tabs opened in its background right of `activeId`, the tab active then. */
const rows = new Map<Id, { activeId: Id | undefined; opened: Array<{ place: number; tabId: Id }> }>()

/** Open `tab` without bringing it to the front: right of its project's active tab, after the ones
 *  opened there the same way, so a row of them stands in the order it was started — by `place`
 *  (`takeBackgroundPlace`), not by the order the tabs came to be opened. In a project that is not in
 *  front and has no active tab, it becomes the active one: that is the tab to see there. */
export function openTabInBackground(tab: TerminalTab, place: number = takeBackgroundPlace()): void {
  const { activeTabByProject, tabsByProject, openTab } = useTabsStore.getState()
  const pid = tab.projectId
  const activeId = activeTabByProject[pid]
  if (activeId === undefined && useWorkspaceStore.getState().activeProjectId !== pid) {
    openTab(tab)
    return
  }
  const known = rows.get(pid)
  const row = known && known.activeId === activeId ? known : { activeId, opened: [] }
  rows.set(pid, row)
  // The tab goes right after the one of its row started just before it, or right of the active tab
  // when none of those is open: then it stands before the row's later ones too.
  const present = new Set((tabsByProject[pid] ?? []).map((t) => t.id))
  const before = row.opened.filter((o) => o.place < place && present.has(o.tabId)).sort((a, b) => b.place - a.place)[0]
  openTab(tab, { background: true, ...(before ? { afterTabId: before.tabId } : {}) })
  row.opened = [...row.opened.filter((o) => present.has(o.tabId)), { place, tabId: tab.id }]
}
