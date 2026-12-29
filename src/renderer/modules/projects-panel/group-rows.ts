// Pomade — T-405: apps' group rows (docs/HOST-API.md §1 `groupRow`, §4 `groupRow`). An app that
// declares a `groupRow` (Crew's Group Leader) gets a row first in every top-level group of the
// Projects panel; a click opens the app's screen keyed by the group's id (`screen-store.ts`). The
// number on the row is a mark (`marks-store.ts`, target `row:group-app:<groupId>/<appId>`, source
// `app:<appId>`), so it clears with the app's badges when its frames reload. A folded group shows the
// numbers of the rows it does not show — hidden rows' among them — in its red bubble and the rest of its
// unread count beside it.

import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { groupRowGroupProblem } from 'pomade-kit/protocol'

import type { AppCallOutcome, Group, HostedApp, Id } from '@shared/types'
import { appBadgeSource, useAppsStore } from '../../stores/apps-store'
import { combinedMark, groupRowTarget, useMarksStore, type Marks } from '../../stores/marks-store'
import { screenFrameId, useScreenStore } from '../../stores/screen-store'
import { noteOwnMove } from '../../stores/tab-origins'
import { useWorkspaceStore } from '../../stores/workspace-store'

/** An available app that declares a group row. */
export type GroupRowApp = HostedApp & { groupRow: NonNullable<HostedApp['groupRow']> }

/** The apps whose rows every top-level group shows, in the apps' order (by name). */
export function groupRowApps(apps: readonly HostedApp[]): GroupRowApp[] {
  return apps.filter((a): a is GroupRowApp => a.groupRow !== null && a.unavailable === null && a.entryUrl !== null)
}

/** `useAppsStore` → the apps with a group row, stable while they do not change. */
export function useGroupRowApps(): GroupRowApp[] {
  return useAppsStore(useShallow((s) => groupRowApps(s.apps)))
}

/** Is `group` one that takes group rows: a top-level group. */
export function takesGroupRows(group: Group): boolean {
  return group.parentId === undefined
}

/** `groupRow.setCount` served: the number on `appId`'s row in `groupId` (0 clears it). A group that is
 *  no group is `not-found`, a sub-group `invalid-params`. */
export function setGroupRowCount(appId: string, groupId: Id, count: number): AppCallOutcome {
  const groups = useWorkspaceStore.getState().groups
  const problem = groupRowGroupProblem(groupId, (id) => {
    const g = groups.find((x) => x.id === id)
    return g === undefined ? undefined : (g.parentId ?? null)
  })
  if (problem) return { ok: false, error: problem }
  useMarksStore.getState().setMark(groupRowTarget(groupId, appId), appBadgeSource(appId), count > 0 ? { count, urgent: true } : null)
  return { ok: true, value: {} }
}

/** The number on `appId`'s row in `groupId`; 0 when none. */
export function groupRowCount(marks: Marks, groupId: Id, appId: string): number {
  return combinedMark(marks, groupRowTarget(groupId, appId))?.count ?? 0
}

/** Every group's group-row numbers by app (`groupId → appId → count`), for the given apps; groups and
 *  apps without a number are absent. */
export function groupRowCounts(marks: Marks, groups: readonly Group[], apps: readonly GroupRowApp[]): Record<Id, Record<string, number>> {
  const out: Record<Id, Record<string, number>> = {}
  for (const g of groups) {
    if (!takesGroupRows(g)) continue
    for (const a of apps) {
      const n = groupRowCount(marks, g.id, a.id)
      if (n > 0) (out[g.id] ??= {})[a.id] = n
    }
  }
  return out
}

/** The group-row marks of groups that take no row any more — removed, or now a sub-group — so a number
 *  never comes back stale. Unchanged → the same object. */
export function withoutStaleGroupRows(marks: Marks, groups: readonly Group[]): Marks {
  const prefix = groupRowTarget('', '').slice(0, -1)
  const live = new Set(groups.filter(takesGroupRows).map((g) => g.id))
  let next: Record<string, Marks[string]> | null = null
  for (const target of Object.keys(marks)) {
    if (!target.startsWith(prefix)) continue
    const groupId = target.slice(prefix.length, target.lastIndexOf('/'))
    if (live.has(groupId)) continue
    next ??= { ...marks }
    delete next[target]
  }
  return next ?? marks
}

/** The group-row numbers the Projects panel draws, kept in step with the group tree. */
export function useGroupRowCounts(groups: readonly Group[], apps: readonly GroupRowApp[]): Record<Id, Record<string, number>> {
  const marks = useMarksStore((s) => s.marks)
  return useMemo(() => groupRowCounts(marks, groups, apps), [marks, groups, apps])
}

/** The screen frame a group's row opens. */
export function groupRowScreenId(app: GroupRowApp, groupId: Id): string {
  return screenFrameId(app.id, app.groupRow.screen, groupId)
}

/** A click on the row, the user's own move: the app's screen for the group comes in front, as it was left. */
export function openGroupRow(app: GroupRowApp, groupId: Id): void {
  noteOwnMove()
  useScreenStore.getState().open(app.id, app.groupRow.screen, groupId, undefined)
}

/** Is `screen` keyed by `key` the page of a row that `app` shows: `key` is a top-level group that does not
 *  hide the app's row, and the row opens that screen. */
export function groupRowShownFor(app: HostedApp, screen: string, key: string): boolean {
  if (app.groupRow?.screen !== screen) return false
  const group = useWorkspaceStore.getState().groups.find((g) => g.id === key)
  return group !== undefined && takesGroupRows(group) && !group.hiddenAppRows?.includes(app.id)
}

/** The menu label that hides or shows a row: "Hide group leader" for the title "Group Leader" — each word
 *  lowered unless it has a capital past its first letter ("Show CI runs"). */
export function groupRowToggleLabel(title: string, hidden: boolean): string {
  const lowered = title.replace(/\S+/g, (word) => (/^[A-Z][^A-Z]+$/.test(word) ? word.toLowerCase() : word))
  return `${hidden ? 'Show' : 'Hide'} ${lowered}`
}
