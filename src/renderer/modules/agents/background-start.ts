// Pomade — T-385: an agent started in the background (docs/HOST-API.md §4 `agentTabs`,
// `background: true`): where its tab goes, and how its first prompt reaches an agent nobody looks at.
//
// The pane of a tab that was never shown is mounted all the same, and its PTY runs at the spawn size
// (80×24) until the tab is first shown, so the agent starts and draws as in a tab in front. What a
// background start needs of its own:
//   • the first prompt waits for the AGENT's input, not for the shell's first output: several agents
//     starting at once are slow to come up, and nobody is there to see a prompt that got lost. A
//     folder-trust or permission dialog holds it back — its Enter would answer the dialog.
//   • prompts in one folder are submitted one after another, each once the one before has its
//     session: the session watcher tells sessions of one folder apart only by the order in which they
//     were prompted (docs/modules/agents/session-attribution.md "Disambiguation").

import type { Id, TerminalTab } from '@shared/types'

import { useAgentLiveStore } from '../../stores/agent-live-store'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { agentOutput, inTurn, takesPrompt } from './background-prompt'

/** How often a starting agent is looked at. */
const POLL_MS = 150
/** How long the agent's input must have been ready before the prompt goes in. */
const SETTLE_MS = 700
/** How long the next prompt in a folder waits for the session of the one before. */
const SESSION_WAIT_MS = 10_000

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** The tab of `termId` while its agent is there, or null: the tab was closed, or the agent ended. */
function agentTabOf(termId: string): TerminalTab | null {
  for (const tabs of Object.values(useTabsStore.getState().tabsByProject)) {
    const tab = tabs.find((t) => t.kind === 'agent' && t.termId === termId)
    if (tab) return tab.kind === 'agent' && tab.status === 'live' ? tab : null
  }
  return null
}

const needsYou = (termId: string): boolean => useAgentLiveStore.getState().states[termId] === 'needs-you'

/** Wait until the agent in `termId` takes a prompt; null when its tab closed or it ended first. */
async function awaitInput(termId: string): Promise<TerminalTab | null> {
  let launchedAt: number | null = null
  let outputAt: number | null = null
  let readyAt: number | null = null
  for (;;) {
    const tab = agentTabOf(termId)
    if (!tab) return null
    // `launchedAt` is stamped when the shell runs the agent's command: from then on the tab can be bound.
    if (tab.launchedAt) {
      launchedAt ??= Date.now()
      const output = agentOutput(await window.pomade.pty.buffer(termId))
      const now = Date.now()
      if (output.trim() !== '') outputAt ??= now
      const ready = takesPrompt({
        output,
        sinceLaunch: now - launchedAt,
        sinceOutput: outputAt === null ? null : now - outputAt,
        needsYou: needsYou(termId)
      })
      readyAt = ready ? (readyAt ?? now) : null
      if (readyAt !== null && now - readyAt >= SETTLE_MS) return tab
    }
    await delay(POLL_MS)
  }
}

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
 *  folder's turn. Nothing is typed when the agent never started or ended first: its shell would run it.
 *  A `submit` that typed nothing answers false: no session follows, so the folder's next turn is due. */
export async function submitInBackground(termId: string, submit: () => Promise<boolean | void>): Promise<void> {
  for (;;) {
    const tab = await awaitInput(termId)
    if (!tab) return
    const settled = await inTurn(tab.cwdAtLaunch ?? tab.cwd, async () => {
      if (!agentTabOf(termId)) return true
      if (needsYou(termId)) return false // a dialog came up while others had their turn
      if ((await submit()) !== false) await awaitSession(termId)
      return true
    })
    if (settled) return
  }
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
