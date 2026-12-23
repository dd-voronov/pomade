// Pomade — T-415: what an app says about its keyed tab (docs/HOST-API.md §4 "Own tab", `tabs.update`):
// title, unread dot, `quiet`, and the state of what runs in it. The tab strip draws an app's tab as an
// agent's: the title and the red dot, nothing for the state. The dot is the tab's `attention`, kept
// over a restart as every tab's; `quiet` leaves it out of the project's number (`tabAttentionCounts`).
// The state is of this run only.

import type { LiveAgentState, UpdateAppTabParams } from 'pomade-kit/protocol'
import { create } from 'zustand'

import type { AppTab, Id } from '@shared/types'
import { useScreenStore } from '../../stores/screen-store'
import { isTabInFront, tabInFront } from '../../stores/tab-in-front'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { appTitlePatch, keyedAppTab } from './open-app'

interface AppTabStates {
  /** tab id → the state its app gave it; absent for none. */
  states: Readonly<Record<Id, LiveAgentState>>
  set: (tabId: Id, state: LiveAgentState | null) => void
}

export const useAppTabStates = create<AppTabStates>((set, get) => ({
  states: {},
  set: (tabId, state) => {
    if (get().states[tabId] === (state ?? undefined)) return
    const { [tabId]: _old, ...rest } = get().states
    set({ states: state === null ? rest : { ...rest, [tabId]: state } })
  }
}))

/** Change `appId`'s keyed tab in `projectId` (its tabs are loaded); false when no such tab is open. */
export function updateAppTab(projectId: Id, appId: string, params: Omit<UpdateAppTabParams, 'projectId'>): boolean {
  const tabs = useTabsStore.getState()
  const tab = keyedAppTab(tabs.tabsFor(projectId), appId, params.key)
  if (!tab) return false
  const { title, state, unread, quiet } = params
  const patch: Partial<AppTab> = title === undefined ? {} : appTitlePatch(tab, title)
  // The tab in front is never unread, as a terminal's.
  if (unread === true && !tab.attention && !isTabInFront(projectId, tab.id)) patch.attention = true
  if (unread === false && tab.attention) patch.attention = undefined
  if (quiet !== undefined && quiet !== (tab.quiet === true)) patch.quiet = quiet ? true : undefined
  if (Object.keys(patch).length > 0) tabs.updateTab(projectId, tab.id, patch)
  if (state !== undefined) useAppTabStates.getState().set(tab.id, state)
  return true
}

/** An app's tab, or an agent's page tab, that comes in front — picked, its project opened, a screen left — is seen: its dot goes.
 *  A dot the user sets on the tab in front ("Mark unread") stays until they leave it and come back.
 *  The state of a tab that closed goes with it. Returns the stop function; mounted once, in `App`. */
export function startAppTabMarks(): () => void {
  let front: Id | null = null
  let queued = false
  const look = (): void => {
    queued = false
    const now = tabInFront()
    if (now?.tabId === front) return
    front = now?.tabId ?? null
    if (!now) return
    const tabs = useTabsStore.getState()
    const seen = tabs.tabsFor(now.projectId).some((t) => t.id === now.tabId && (t.kind === 'app' || t.kind === 'agent-page'))
    if (seen) tabs.clearTabAttention(now.projectId, now.tabId)
  }
  // Once the whole move is done: a project and its tab brought in front together pass by the tab that
  // was active there.
  const later = (): void => {
    if (queued) return
    queued = true
    queueMicrotask(look)
  }
  later()
  const offs = [
    useScreenStore.subscribe(later),
    useWorkspaceStore.subscribe(later),
    useTabsStore.subscribe((s, prev) => {
      later()
      const { states, set } = useAppTabStates.getState()
      if (s.tabsByProject === prev.tabsByProject || Object.keys(states).length === 0) return
      const open = new Set(Object.values(s.tabsByProject).flatMap((l) => l.map((t) => t.id)))
      for (const id of Object.keys(states)) if (!open.has(id)) set(id, null)
    })
  ]
  return () => offs.forEach((off) => off())
}
