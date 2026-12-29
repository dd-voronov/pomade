// Pomade — Settings: the edits of where something of the icon strip shows (`StripVisibility`: an app's
// icon, a quick action) and of one app's `AppPlacement`, and what the pages show of them. Pure:
// the components pass the stored placement and write back what these return. Every edit drops the
// exceptions of groups and projects that no longer exist, and a placement that says nothing more
// than the defaults becomes undefined, so an app nobody changed leaves no key behind.

import type { AppPlacement, Group, HostedApp, IconVisibility, Id, Project, StripVisibility } from '@shared/types'
import { WORKSPACE_PROJECT_ID } from '@shared/types'
import { childGroups, groupAncestry, topLevelTokens, UNGROUPED_ID } from '../projects-panel/reorder'

export type Opens = NonNullable<AppPlacement['opens']>

/** A group or a project (the Workspace project included) as an exception names it. */
export interface Place {
  kind: 'group' | 'project'
  id: Id
}

/** The Projects panel's tree, as the exceptions are read against it. */
export interface PlaceTree {
  groups: Group[]
  projects: Project[]
  ungroupedOrder: number | undefined
}

const opposite = (v: IconVisibility): IconVisibility => (v === 'shown' ? 'hidden' : 'shown')

export const visibilityDefault = (v: StripVisibility | undefined): IconVisibility => v?.default ?? 'shown'

export const iconDefault = (p: AppPlacement | undefined): IconVisibility => visibilityDefault(p?.icon)

/** `entries` of the ids in `known` that pass `keep`; undefined when none is left. */
function kept(
  entries: Record<Id, IconVisibility> | undefined,
  known: ReadonlySet<Id>,
  keep: (v: IconVisibility) => boolean = () => true
): Record<Id, IconVisibility> | undefined {
  const left = Object.entries(entries ?? {}).filter(([id, v]) => known.has(id) && keep(v))
  return left.length > 0 ? Object.fromEntries(left) : undefined
}

const groupIds = (tree: PlaceTree): Set<Id> => new Set(tree.groups.map((g) => g.id))
const projectIds = (tree: PlaceTree): Set<Id> => new Set([WORKSPACE_PROJECT_ID, ...tree.projects.map((p) => p.id)])

/** `v` without its empty parts; undefined when it says nothing more than "shown everywhere". */
function compactVisibility(v: StripVisibility): StripVisibility | undefined {
  const out: StripVisibility = {
    ...(v.default === 'hidden' ? { default: v.default } : {}),
    ...(v.groups ? { groups: v.groups } : {}),
    ...(v.projects ? { projects: v.projects } : {})
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Another default: the exceptions that still differ from it stay, the rest go. */
export function withVisibilityDefault(
  v: StripVisibility | undefined,
  value: IconVisibility,
  tree: PlaceTree
): StripVisibility | undefined {
  const differs = (x: IconVisibility): boolean => x !== value
  return compactVisibility({
    default: value,
    groups: kept(v?.groups, groupIds(tree), differs),
    projects: kept(v?.projects, projectIds(tree), differs)
  })
}

/** `place` made an exception (the opposite of the default), or one no more. */
export function withPlace(v: StripVisibility | undefined, place: Place, on: boolean, tree: PlaceTree): StripVisibility | undefined {
  const edit = (kind: Place['kind'], entries: Record<Id, IconVisibility> | undefined): Record<Id, IconVisibility> => {
    if (place.kind !== kind) return { ...entries }
    const { [place.id]: _replaced, ...rest } = entries ?? {}
    return on ? { ...rest, [place.id]: opposite(visibilityDefault(v)) } : rest
  }
  return compactVisibility({
    default: visibilityDefault(v),
    groups: kept(edit('group', v?.groups), groupIds(tree)),
    projects: kept(edit('project', v?.projects), projectIds(tree))
  })
}

/** The exceptions shown: every existing group and project whose entry differs from the default. */
export function exceptionPlaces(v: StripVisibility | undefined, tree: PlaceTree): Place[] {
  const differs = (x: IconVisibility | undefined): boolean => x !== undefined && x !== visibilityDefault(v)
  return placesInOrder(tree).filter((x) => differs((x.kind === 'group' ? v?.groups : v?.projects)?.[x.id]))
}

/** `p` without its empty parts; undefined when nothing is left. */
function compact(p: AppPlacement): AppPlacement | undefined {
  const icon = compactVisibility(p.icon ?? {})
  const out: AppPlacement = {
    ...(icon ? { icon } : {}),
    ...(p.opens ? { opens: p.opens } : {}),
    ...(p.tabView !== undefined ? { tabView: p.tabView } : {}),
    ...(p.inPlusMenu === false ? { inPlusMenu: false } : {}),
    ...(p.workspaceRow === 'hidden' ? { workspaceRow: p.workspaceRow } : {})
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function withIconDefault(p: AppPlacement | undefined, value: IconVisibility, tree: PlaceTree): AppPlacement | undefined {
  return compact({ ...p, icon: withVisibilityDefault(p?.icon, value, tree) })
}

export function withException(p: AppPlacement | undefined, place: Place, on: boolean, tree: PlaceTree): AppPlacement | undefined {
  return compact({ ...p, icon: withPlace(p?.icon, place, on, tree) })
}

export function iconExceptions(p: AppPlacement | undefined, tree: PlaceTree): Place[] {
  return exceptionPlaces(p?.icon, tree)
}

export function withInPlusMenu(p: AppPlacement | undefined, value: boolean): AppPlacement | undefined {
  return compact({ ...p, inPlusMenu: value })
}

export function withWorkspaceRow(p: AppPlacement | undefined, value: IconVisibility): AppPlacement | undefined {
  return compact({ ...p, workspaceRow: value === 'hidden' ? value : undefined })
}

// ─── What an icon opens ──────────────────────────────────────────────────────

/** What the app's icons can open: a panel only when the manifest gives one of them a panel. */
export function opensChoices(app: HostedApp): Opens[] {
  return app.strip.some((s) => s.action !== 'tab') ? ['panel', 'tab', 'both'] : ['tab']
}

/** What the manifest makes the icons open; null when they differ. */
export function manifestOpens(app: HostedApp): Opens | null {
  const first = app.strip[0]?.action ?? null
  return app.strip.every((s) => s.action === first) ? first : null
}

/** What the icons open now; null when each does what its manifest entry says and they differ. */
export function shownOpens(p: AppPlacement | undefined, app: HostedApp): Opens | null {
  return p?.opens && opensChoices(app).includes(p.opens) ? p.opens : manifestOpens(app)
}

/** The tab views offered, in the app's order; `id` undefined = the default view, which is stored as no
 *  `tabView`. The app names it with a view of route `''`; otherwise it is "Main tab", first. Empty
 *  when the app has no other view to choose. */
export function tabViewChoices(app: HostedApp): { id: string | undefined; title: string }[] {
  if (!app.tabViews.some((v) => v.route !== '')) return []
  const views = app.tabViews.map((v) => ({ id: v.route === '' ? undefined : v.id, title: v.title }))
  return views.some((v) => v.id === undefined) ? views : [{ id: undefined, title: 'Main tab' }, ...views]
}

/** The tab view an icon's tab shows now; undefined = the default view. While the manifest's own action
 *  holds, the icon opens its own route, which may be one of the views. */
export function shownTabView(p: AppPlacement | undefined, app: HostedApp): string | undefined {
  const other = app.tabViews.filter((v) => v.route !== '')
  if (p?.opens) return other.find((v) => v.id === p.tabView)?.id
  const route = app.strip.find((s) => s.action !== 'panel')?.route
  return other.find((v) => v.route === route)?.id
}

/** What the icons open, chosen; null = what the manifest says. The tab view on screen stays. */
export function withOpens(p: AppPlacement | undefined, app: HostedApp, opens: Opens | null): AppPlacement | undefined {
  const { opens: _was, tabView: _view, ...rest } = p ?? {}
  if (opens === null || (opens === 'panel' && manifestOpens(app) === 'panel')) return compact(rest)
  return compact({ ...rest, opens, tabView: shownTabView(p, app) })
}

/** The view the icon's tab shows, chosen; it holds only beside an explicit `opens`. */
export function withTabView(p: AppPlacement | undefined, app: HostedApp, tabView: string | undefined): AppPlacement | undefined {
  return compact({ ...p, opens: shownOpens(p, app) ?? 'tab', tabView })
}

// ─── The places an exception can name ────────────────────────────────────────

/** One row of the picker's first step. */
export type PlaceGroup =
  | { kind: 'workspace' }
  | { kind: 'ungrouped' }
  | { kind: 'group'; group: Group; depth: number }

/** The first step's rows in the Projects panel's order: Workspace, then the group tree, with "No
 *  group" where the panel has it (left out while every project is in a group). */
export function placeGroups(tree: PlaceTree): PlaceGroup[] {
  const out: PlaceGroup[] = [{ kind: 'workspace' }]
  const walk = (group: Group, depth: number): void => {
    out.push({ kind: 'group', group, depth })
    for (const child of childGroups(tree.groups, group.id)) walk(child, depth + 1)
  }
  for (const token of topLevelTokens(tree.groups, tree.ungroupedOrder)) {
    const group = tree.groups.find((g) => g.id === token)
    if (group) walk(group, 0)
    else if (token === UNGROUPED_ID && projectsOf(tree, undefined).length > 0) out.push({ kind: 'ungrouped' })
  }
  return out
}

/** The projects right in a group (undefined = in no group), in their order. */
export function projectsOf(tree: PlaceTree, groupId: Id | undefined): Project[] {
  return tree.projects.filter((p) => p.groupId === groupId).sort((a, b) => a.order - b.order)
}

/** Every place in the picker's order, a group before what is in it. */
function placesInOrder(tree: PlaceTree): Place[] {
  return placeGroups(tree).flatMap((row): Place[] => {
    if (row.kind === 'workspace') return [{ kind: 'project', id: WORKSPACE_PROJECT_ID }]
    const inside = projectsOf(tree, row.kind === 'group' ? row.group.id : undefined).map((p): Place => ({ kind: 'project', id: p.id }))
    return row.kind === 'group' ? [{ kind: 'group', id: row.group.id }, ...inside] : inside
  })
}

/** The group, or one it is inside of, that is among `places`. */
export function coveringGroup(places: readonly Place[], tree: PlaceTree, groupId: Id | undefined): Id | undefined {
  return groupAncestry(tree.groups, groupId).find((id) => places.some((x) => x.kind === 'group' && x.id === id))
}

/** The names of the groups `groupId` is inside of and its own, outermost first. */
export function groupPath(tree: PlaceTree, groupId: Id | undefined): string[] {
  return groupAncestry(tree.groups, groupId)
    .map((id) => tree.groups.find((g) => g.id === id)?.name ?? '')
    .reverse()
}

// ─── Switching an app off ────────────────────────────────────────────────────

/** "Runner", "Runner and Crew", "Board, Runner and Crew". */
function listed(names: readonly string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** What the question before switching `app` off says; it names the enabled apps that call it.
 *  Agents in Pomade's own tabs go on, so it speaks only of what the app itself runs. */
export function disableMessage(app: HostedApp, apps: readonly HostedApp[]): string {
  const users = apps.filter((a) => a.id !== app.id && !a.disabled && a.calls.includes(app.id)).map((a) => a.name)
  const warning =
    users.length > 0 ? ` ${listed(users)} ${users.length === 1 ? 'uses' : 'use'} ${app.name} and may work less well without it.` : ''
  return `${app.name} stops now, also in the background. What it runs itself ends: its jobs, its services and the agents in its own sessions. Its data is kept.${warning}`
}
