// Pomade — T-430: where each tab took the user from. A tab whose opening or focusing brought its project
// in front — from another project, or from an app's screen — remembers the place that was in front then
// (`show-tab.ts` records it). Closing the tab while it is in front goes back there when the setting
// `afterClosingTab` is 'origin'. Runtime only: nothing here is saved.
//
// The registry only: it knows no store, so `tabs-store` can use it.

import type { Id } from '@shared/types'

/** What was in front of the user: a project with its active tab, or an app's screen over a project. */
export interface Place {
  projectId: Id
  /** The project's active tab; absent when it had none, or a screen was in front. */
  tabId?: Id
  /** The screen frame in front (`screen-store.ts`); `projectId` is then the project behind it. */
  screenId?: string
}

const origins = new Map<Id, Place>()
/** Tabs whose close goes on without going back: one of several closed at once, or asked to close while
 *  another tab was the active one (its question makes it active). */
const held = new Set<Id>()
let ownMoves = 0

/** The user picked a project or a screen themselves: no place from before it is gone back to. */
export function noteOwnMove(): void {
  ownMoves++
  origins.clear()
}

/** How many times the user moved by themselves: tells whether they did while a tab was opening. */
export function ownMoveCount(): number {
  return ownMoves
}

export function setTabOrigin(tabId: Id, place: Place): void {
  origins.set(tabId, place)
}

/** The place closing `tabId` goes back to, if any. */
export function tabOriginOf(tabId: Id): Place | undefined {
  return held.has(tabId) ? undefined : origins.get(tabId)
}

/** Close `tabId` without going back, until `releaseTabOrigin`. */
export function holdTabOrigin(tabId: Id): void {
  held.add(tabId)
}

export function releaseTabOrigin(tabId: Id): void {
  held.delete(tabId)
}

/** The tab is gone, or its close is to move nobody. */
export function forgetTabOrigin(tabId: Id): void {
  origins.delete(tabId)
  held.delete(tabId)
}

let goBack: ((projectId: Id, tabId: Id) => void) | null = null

/** Set what runs as a tab closes (`startTabReturns`), null for nothing. */
export function onTabClosing(fn: ((projectId: Id, tabId: Id) => void) | null): void {
  goBack = fn
}

/** `tabId` is about to leave its project's strip: go back where it took the user from, and forget it. */
export function leaveClosingTab(projectId: Id, tabId: Id): void {
  goBack?.(projectId, tabId)
  forgetTabOrigin(tabId)
}
