// Pomade — T-449: apps' rows under Workspace (docs/HOST-API.md §1 `workspaceRow`, §4 `workspaceRow`). An app
// that declares a `workspaceRow` (Crew's First Mate) gets a line of its own in the Workspace row of the
// Projects panel; a click opens the app's screen without a key (`screen-store.ts`). The number on the line is
// a mark (`marks-store.ts`, target `row:workspace-app:<appId>`, source `app:<appId>`), so it clears with the
// app's badges when its frames reload. The user hides the line from the Workspace row's menu; that is part of
// the app's place in the workspace (`AppSettings.appPlacement`), and the app hears it (`platform-events.ts`).

import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'

import type { AppPlacement, HostedApp } from '@shared/types'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { appBadgeSource, useAppsStore } from '../../stores/apps-store'
import { combinedMark, useMarksStore, workspaceRowTarget } from '../../stores/marks-store'
import { screenFrameId, useScreenStore } from '../../stores/screen-store'
import { noteOwnMove } from '../../stores/tab-origins'

/** An available app that declares a row under Workspace. */
export type WorkspaceRowApp = HostedApp & { workspaceRow: NonNullable<HostedApp['workspaceRow']> }

type Placements = Readonly<Record<string, AppPlacement>>

/** The apps that have a row under Workspace, hidden ones among them, in the apps' order (by name). */
export function workspaceRowApps(apps: readonly HostedApp[]): WorkspaceRowApp[] {
  return apps.filter((a): a is WorkspaceRowApp => a.workspaceRow !== null && a.unavailable === null && a.entryUrl !== null)
}

/** Whether the user hid `appId`'s row. */
export function workspaceRowHidden(placements: Placements, appId: string): boolean {
  return placements[appId]?.workspaceRow === 'hidden'
}

/** The apps whose row was hidden or shown again between two settings. */
export function workspaceRowChanges(
  prev: Placements,
  next: Placements,
  apps: readonly WorkspaceRowApp[]
): { appId: string; hidden: boolean }[] {
  return apps
    .map((a) => ({ appId: a.id, hidden: workspaceRowHidden(next, a.id) }))
    .filter(({ appId, hidden }) => hidden !== workspaceRowHidden(prev, appId))
}

/** `workspaceRow.setCount` served: the number on `appId`'s row (0 clears it). */
export function setWorkspaceRowCount(appId: string, count: number): void {
  useMarksStore.getState().setMark(workspaceRowTarget(appId), appBadgeSource(appId), count > 0 ? { count, urgent: true } : null)
}

/** One app's row as the panel draws it. */
export interface WorkspaceRowLine {
  app: WorkspaceRowApp
  count: number
  hidden: boolean
}

/** Every app's row under Workspace, hidden ones among them. */
export function useWorkspaceRowLines(): WorkspaceRowLine[] {
  const apps = useAppsStore(useShallow((s) => workspaceRowApps(s.apps)))
  const placements = useAppSettingsStore((s) => s.appPlacement)
  const marks = useMarksStore((s) => s.marks)
  return useMemo(
    () =>
      apps.map((app) => ({
        app,
        count: combinedMark(marks, workspaceRowTarget(app.id))?.count ?? 0,
        hidden: workspaceRowHidden(placements, app.id)
      })),
    [apps, placements, marks]
  )
}

/** The screen frame an app's row opens. */
export function workspaceRowScreenId(app: WorkspaceRowApp): string {
  return screenFrameId(app.id, app.workspaceRow.screen, undefined)
}

/** A click on the row, the user's own move: the app's screen comes in front, as it was left. */
export function openWorkspaceRow(app: WorkspaceRowApp): void {
  noteOwnMove()
  useScreenStore.getState().open(app.id, app.workspaceRow.screen, undefined, undefined)
}

/** The row's accessible name: its title, and its number in words. */
export function workspaceRowLabel({ app, count }: WorkspaceRowLine): string {
  return count > 0 ? `${app.workspaceRow.title}, ${count} awaiting attention` : app.workspaceRow.title
}

/** The menu label that hides or shows a row, its title as the app wrote it. */
export function workspaceRowToggleLabel({ app, hidden }: WorkspaceRowLine): string {
  return hidden ? `Show ${app.workspaceRow.title}` : `Hide ${app.workspaceRow.title} completely`
}
