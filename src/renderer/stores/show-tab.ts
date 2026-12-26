// Pomade — T-430: the ways Pomade brings a project in front for a tab, and the way back. Every place that
// moves the user by a tab — an app's call, a notice's or a toast's action, a popup's Open, an agent tab
// brought forward, Cmd+T over an app's screen — goes through `moveForTab`, `showTab` or `openTabIn`, so the
// tab remembers where the user was (`tab-origins.ts`). A project shown for anything else calls
// `setActiveProject`; the user's own pick is `pickProject`.

import type { Id } from '@shared/types'

import { dropSwitchToast, switchQuietly } from '../modules/projects-panel/useRevealActiveProject'
import { useAppSettingsStore } from './app-settings-store'
import { useAppsStore } from './apps-store'
import { useScreenStore } from './screen-store'
import { isTabInFront } from './tab-in-front'
import { onTabClosing, ownMoveCount, setTabOrigin, tabOriginOf, type Place } from './tab-origins'
import { useTabsStore } from './tabs-store'
import { useWorkspaceStore } from './workspace-store'

function placeInFront(): Place {
  const projectId = useWorkspaceStore.getState().activeProjectId
  const { shown } = useScreenStore.getState()
  if (shown !== null) return { projectId, screenId: shown }
  const tabId = useTabsStore.getState().activeTabByProject[projectId]
  return { projectId, ...(tabId !== undefined ? { tabId } : {}) }
}

/** Bring `projectId` in front for a tab opened or focused in it, before or after this call. The answer
 *  takes the tab's id once it is known, and makes the tab remember the place the user was moved from:
 *  nothing when the project was in front already, or when the user picked another place meanwhile. */
export function moveForTab(projectId: Id): (tabId: Id | undefined) => void {
  const from = placeInFront()
  const moves = ownMoveCount()
  useWorkspaceStore.getState().setActiveProject(projectId)
  if (from.screenId === undefined && from.projectId === projectId) return () => {}
  return (tabId) => {
    if (tabId !== undefined && moves === ownMoveCount()) setTabOrigin(tabId, from)
  }
}

/** Bring an open tab in front, with its project. */
export function showTab(projectId: Id, tabId: Id): void {
  const opened = moveForTab(projectId)
  useTabsStore.getState().setActive(projectId, tabId)
  opened(tabId)
}

/** Load `projectId`'s tabs, so a tab opened now is never replaced by hydration, bring the project in
 *  front — also over an app's screen — unless `stayPut`, and open or focus a tab there with `open`,
 *  which answers its id. */
export async function openTabIn(projectId: Id, stayPut: boolean, open: () => Id | Promise<Id>): Promise<Id> {
  await useTabsStore.getState().hydrateProject(projectId)
  const opened = stayPut ? undefined : moveForTab(projectId)
  const tabId = await open()
  opened?.(tabId)
  return tabId
}

/** Bring `place` in front as it was; nothing moves when it is gone. */
function goBackTo(place: Place): void {
  const { projectId, tabId, screenId } = place
  const exists = useWorkspaceStore.getState().projectById(projectId) !== undefined
  if (screenId !== undefined) {
    const frame = useScreenStore.getState().frames.find((f) => f.id === screenId)
    const app = frame && useAppsStore.getState().apps.find((a) => a.id === frame.appId)
    if (!frame || !app || app.unavailable !== null) return
    dropSwitchToast()
    // The project behind the screen first: the screen covers it again.
    if (exists) switchQuietly(projectId)
    useScreenStore.getState().open(frame.appId, frame.screen, frame.key, undefined)
    return
  }
  if (!exists) return
  dropSwitchToast()
  const tabs = useTabsStore.getState()
  if (tabId !== undefined && tabs.tabsFor(projectId).some((t) => t.id === tabId)) tabs.setActive(projectId, tabId)
  switchQuietly(projectId)
}

/** Closing the tab in front goes back where it took the user from, when the setting says so. Returns the
 *  stop function; mounted once, in `App`. */
export function startTabReturns(): () => void {
  onTabClosing((projectId, tabId) => {
    if (useAppSettingsStore.getState().afterClosingTab !== 'origin' || !isTabInFront(projectId, tabId)) return
    const origin = tabOriginOf(tabId)
    if (origin) goBackTo(origin)
  })
  return () => onTabClosing(null)
}
