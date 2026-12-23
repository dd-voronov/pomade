// Pomade — the tab in front: the active tab of the active project, while no app's screen covers the
// columns. It is the one an unread dot never lands on by itself.

import type { Id } from '@shared/types'

import { useScreenStore } from './screen-store'
import { useTabsStore } from './tabs-store'
import { useWorkspaceStore } from './workspace-store'

export function tabInFront(): { projectId: Id; tabId: Id } | null {
  if (useScreenStore.getState().shown !== null) return null
  const projectId = useWorkspaceStore.getState().activeProjectId
  const tabId = useTabsStore.getState().activeTabByProject[projectId]
  return tabId === undefined ? null : { projectId, tabId }
}

export function isTabInFront(projectId: Id, tabId: Id): boolean {
  const front = tabInFront()
  return front?.projectId === projectId && front.tabId === tabId
}
