// Pomade — T-068: whether the person saw the end of an agent's last turn (docs/HOST-API.md §4 `agentTabs`,
// `seen`). A turn that ends in a tab nobody looks at leaves `turnUnseen` on the tab; looking at the tab, or
// typing into its agent (`clearTabAttention`), takes it off. Looked at is the tab in front — the active tab of
// the active project, no app's screen over it (`tab-in-front.ts`) — while Pomade's window has the focus.
//
// It is kept apart from the tab's red dot. The dot also stands for a permission prompt, a bell or "Mark
// unread", does not ask for the window's focus, and stays on a tab that came in front with its project.
//
// A group's session is in no tab strip and never in front: nothing is noted for it.

import { groupOfTabsKey } from '@shared/group-sessions'

import { useScreenStore } from '../../stores/screen-store'
import { isTabInFront, tabInFront } from '../../stores/tab-in-front'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'

let windowFocused = true

/** The turn of the agent in `termId` ended: unseen, unless the person looks at its tab. */
export function noteTurnEnd(termId: string): void {
  const { tabsByProject, updateTab } = useTabsStore.getState()
  for (const [projectId, tabs] of Object.entries(tabsByProject)) {
    const tab = tabs.find((t) => t.kind === 'agent' && t.termId === termId)
    if (tab?.kind !== 'agent') continue
    if (groupOfTabsKey(projectId) !== null || tab.turnUnseen) return
    if (!(windowFocused && isTabInFront(projectId, tab.id))) updateTab(projectId, tab.id, { turnUnseen: true })
    return
  }
}

/** Take the mark off each tab the person comes to look at. Returns the stop function; mounted once, in `App`. */
export function startTurnSeen(): () => void {
  let queued = false
  const look = (): void => {
    queued = false
    const front = windowFocused ? tabInFront() : null
    if (!front) return
    const tabs = useTabsStore.getState()
    const tab = tabs.tabsFor(front.projectId).find((t) => t.id === front.tabId)
    if (tab?.kind === 'agent' && tab.turnUnseen) tabs.updateTab(front.projectId, tab.id, { turnUnseen: undefined })
  }
  // Once the whole move is done: a project and its tab brought in front together pass by the tab that was
  // active there.
  const later = (): void => {
    if (queued) return
    queued = true
    queueMicrotask(look)
  }
  let told = false
  const setFocused = (focused: boolean): void => {
    windowFocused = focused
    later()
  }
  const offs = [
    window.pomade.app.onWindowFocused((focused) => {
      told = true
      setFocused(focused)
    }),
    useScreenStore.subscribe(later),
    useWorkspaceStore.subscribe(later),
    useTabsStore.subscribe(later)
  ]
  // A change that came while the answer was on its way is the later word.
  void window.pomade.app.windowFocused().then((focused) => {
    if (!told) setFocused(focused)
  })
  return () => offs.forEach((off) => off())
}
