// Pomade — T-429: what the user set about an app's place in Pomade (`AppSettings.appPlacement`), resolved:
// whether its icons are on the icon strip in a project, what a click on one opens, and which view its tab
// shows. Pure; a value Pomade does not know reads as absent.

import type { StripAction } from 'pomade-kit/protocol'
import { WORKSPACE_PROJECT_ID, type AppPlacement, type Group, type HostedApp, type IconVisibility, type Id, type Project, type StripVisibility } from '@shared/types'
import { groupAncestry } from '../projects-panel/reorder'

/** The groups a project is in, the nearest first; none for the Workspace project and an ungrouped one. */
export function groupsOf(projectId: Id, projects: readonly Project[], groups: Group[]): Id[] {
  if (projectId === WORKSPACE_PROJECT_ID) return []
  return groupAncestry(groups, projects.find((p) => p.id === projectId)?.groupId)
}

const visibility = (v: unknown): IconVisibility | undefined => (v === 'shown' || v === 'hidden' ? v : undefined)

/** Whether something of the strip — an app's icons, a quick action — shows in a project: the project's own
 *  entry, else the nearest group's (`groupIds` as `groupsOf` gives them), else the default. */
export function shownIn(where: StripVisibility | undefined, projectId: Id, groupIds: readonly Id[]): boolean {
  const own = visibility(where?.projects?.[projectId])
  if (own) return own === 'shown'
  for (const id of groupIds) {
    const group = visibility(where?.groups?.[id])
    if (group) return group === 'shown'
  }
  return where?.default !== 'hidden'
}

/** Whether the app's icons are on the strip in a project. */
export function iconShown(placement: AppPlacement | undefined, projectId: Id, groupIds: readonly Id[]): boolean {
  return shownIn(placement?.icon, projectId, groupIds)
}

/** What a click on an icon does: the user's `opens`, else the manifest's action. An icon whose manifest action
 *  has no panel has none to show, so `panel` and `both` leave it at the manifest's. */
export function iconAction(manifest: StripAction, opens: AppPlacement['opens']): StripAction {
  if (opens === 'tab') return 'tab'
  if ((opens === 'panel' || opens === 'both') && manifest !== 'tab') return opens
  return manifest
}

/** Whether the tab the app's icons open is one of its main tabs — as the + menu opens, without an icon or a
 *  key — and not a tab of the icon's own: so when the user chose that the icon opens a tab. */
export function opensMainTab(placement: AppPlacement | undefined): boolean {
  return placement?.opens === 'tab' || placement?.opens === 'both'
}

function isInside(route: string, base: string): boolean {
  return route === base || (route.startsWith(base) && /[/?#]/.test(route[base.length]))
}

/** The route a click on the icon takes a tab of the app to, which is at `current` (undefined = none is open):
 *  the chosen view's, unless the tab is already inside that view. Undefined = the tab as it is, a new one
 *  at `""`: no view chosen, one the manifest dropped, or the default view under its name (route `""`). A route
 *  belongs to the view with the longest route that contains it. */
export function tabViewRoute(
  app: Pick<HostedApp, 'tabViews'>,
  placement: AppPlacement | undefined,
  current: string | undefined
): string | undefined {
  const view = app.tabViews.find((v) => v.id === placement?.tabView)
  if (!view || view.route === '') return undefined
  if (current === undefined) return view.route
  if (!isInside(current, view.route)) return view.route
  const inNarrower = app.tabViews.some((v) => v.route.length > view.route.length && isInside(current, v.route))
  return inNarrower ? view.route : undefined
}
