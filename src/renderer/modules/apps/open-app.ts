// Pomade — E-027: open a hosted app in a project. The new-tab menu opens a new tab every time
// (`openNewAppTab`), "Duplicate this tab" a copy of one (`duplicateAppTab`); everything else goes to an open
// tab first, by the rules of `which-app-tab.ts`. `openAppRoute` is the one entry point for opening an app at
// a route — `tabs.openApp`, an app shortcut, a notice's click action.
// T-244 — an app tab's title follows its manifest (`startAppTabTitles`) until the user renames it.
// T-268 — keyed tabs (`openKeyedAppTab`): one per (app, key, project), each at its own route, titled
// by the app or by its app tab kind.

import { nanoid } from 'nanoid'

import { ownTabForRoute } from 'pomade-kit/protocol'
import type { AppTab, HostedApp, HostedTabKind, Id, Tab } from '@shared/types'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { useAppsStore } from '../../stores/apps-store'
import { moveForTab } from '../../stores/show-tab'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { openTabInBackground } from '../agents/background-start'
import { opensMainTab, tabViewRoute } from '../side-panels/app-placement'
import { iconForRoute, lastMainTab, recordedRoute, tabForPage, type PageTarget, type TabsInUse } from './which-app-tab'

/** How far an opened tab comes in front: with its project; in its own project, whichever is in front;
 *  not at all (`tabs.openApp` `background`). */
export type BringTab = 'front' | 'in-project' | 'background'

/** Make an open tab the active one of its project, as far as `bring` says. In a project that is not in
 *  front nobody sees it yet: its unread dot stays. */
function bringTab(projectId: Id, tab: AppTab, bring: BringTab): void {
  if (bring === 'background') return
  const tabs = useTabsStore.getState()
  tabs.setActive(projectId, tab.id)
  if (tab.attention && bring === 'in-project' && useWorkspaceStore.getState().activeProjectId !== projectId) {
    tabs.markUnread(projectId, tab.id)
  }
}

/** Put a new tab right of its project's active one, active unless it opens in the background. */
function addTab(tab: AppTab, bring: BringTab): void {
  if (bring === 'background') openTabInBackground(tab)
  else useTabsStore.getState().openTab(tab)
}

function tabsInUse(projectId: Id): TabsInUse {
  const s = useTabsStore.getState()
  return { tabs: s.tabsFor(projectId), activeId: s.activeTabByProject[projectId], history: s.activationHistoryByProject[projectId] ?? [] }
}

/** Open a new tab of `app`: the icon's own with `icon`, else a main tab, at `route` (`""` = the default
 *  view; an icon's own tab opens at its icon's). Answers the tab's id. */
function addAppTab(projectId: Id, app: HostedApp, { icon, route }: { icon?: string; route?: string }, bring: BringTab): Id {
  const tab: AppTab = {
    id: nanoid(),
    projectId,
    kind: 'app',
    appId: app.id,
    ...(icon !== undefined ? { icon } : route ? { route } : {}),
    title: appTabTitle(app, { icon }) ?? app.name
  }
  addTab(tab, bring)
  return tab.id
}

/** Bring `app`'s tab for a page in front, navigating it there when needed, or open one. */
function openPageTab(projectId: Id, app: HostedApp, page: PageTarget, bring: BringTab): Id {
  const target = tabForPage(app, page, tabsInUse(projectId))
  if (!target) return addAppTab(projectId, app, page, bring)
  if ('own' in target) return openKeyedAppTab(projectId, app, { ...target.own, route: page.route }, bring)
  if (target.navigate) useTabsStore.getState().updateTab(projectId, target.tab.id, { route: page.route })
  bringTab(projectId, target.tab, bring)
  return target.tab.id
}

/** The new-tab menu: a new main tab of `app` at its default view, whatever is open. */
export function openNewAppTab(projectId: Id, app: HostedApp): Id {
  return addAppTab(projectId, app, {}, 'front')
}

/** A click on a strip icon that opens its own tab: the one open for it is focused and stays where the app
 *  is, else it opens. An icon at a view with a tab of its own (`tabViews[].tab`) goes where that page goes. */
export function openIconTab(projectId: Id, app: HostedApp, icon: string): Id {
  const route = recordedRoute(app, { icon })
  const view = app.tabViews.find((v) => v.tab !== undefined && v.route === route)
  if (view) return openViewTab(projectId, app, view.id) ?? openPageTab(projectId, app, { route }, 'front')
  const own = useTabsStore
    .getState()
    .tabsFor(projectId)
    .find((t): t is AppTab => t.kind === 'app' && t.appId === app.id && t.key === undefined && t.icon === icon)
  if (!own) return addAppTab(projectId, app, { icon }, 'front')
  bringTab(projectId, own, 'front')
  return own.id
}

/** The strip icon whose own tab a page of the app belongs to, unless the user chose that the app's icon
 *  opens a tab (T-429): then every page is the main tabs'. */
function iconOfPage(app: HostedApp, route: string): string | undefined {
  return opensMainTab(useAppSettingsStore.getState().appPlacement[app.id]) ? undefined : iconForRoute(app, route)
}

/** Bring a tab for the app's view `tabView` in front, or open one: a tab anywhere inside the view shows it,
 *  a keyed one other than the view's own only at the view's route (it stands for one thing, a session of the
 *  list the view shows).
 *  Null = no such view, or it is the default one (route `""`). */
function openViewTab(projectId: Id, app: HostedApp, tabView: string | undefined): Id | null {
  const view = { tabView }
  const route = tabViewRoute(app, view, undefined)
  if (route === undefined) return null
  const own = ownTabForRoute(app.tabViews, route)
  const shows = (tab: AppTab): boolean => {
    const at = recordedRoute(app, tab)
    return tab.key !== undefined && tab.key !== own?.key ? at === route : tabViewRoute(app, view, at) === undefined
  }
  return openPageTab(projectId, app, { route, shows, icon: iconOfPage(app, route) }, 'front')
}

/** E-067 — a quick action that opens a page: the app's view `view` (a `tabViews` id), or its default view for
 *  `'main'`, where that page goes. */
export function openAppView(projectId: Id, app: HostedApp, view: string): Id {
  const opened = view === 'main' ? null : openViewTab(projectId, app, view)
  return opened ?? openPageTab(projectId, app, { route: '', icon: iconOfPage(app, '') }, 'front')
}

/** T-429 — a click on a strip icon the user set to open a tab. With a view chosen (`AppPlacement.tabView`)
 *  it goes where that page goes, as to a default view with a tab of its own. Else the main tab used last comes
 *  in front as it is. */
export function openMainTab(projectId: Id, app: HostedApp): Id {
  const viewTab = openViewTab(projectId, app, useAppSettingsStore.getState().appPlacement[app.id]?.tabView)
  if (viewTab !== null) return viewTab
  if (ownTabForRoute(app.tabViews, '')) return openPageTab(projectId, app, { route: '' }, 'front')
  const last = lastMainTab(app.id, tabsInUse(projectId))
  if (!last) return addAppTab(projectId, app, {}, 'front')
  bringTab(projectId, last, 'front')
  return last.id
}

/** T-434 — "Duplicate this tab": a main tab right of `tab`, in front, at the page `tab` shows, with its
 *  title and colour. It takes neither the key nor the icon, so those stay one tab's; a title that is not
 *  the app's name is kept as the app's own, else the manifest's would replace it. */
export function duplicateAppTab(projectId: Id, app: HostedApp, tab: AppTab): Id {
  const route = recordedRoute(app, tab)
  const copy: AppTab = {
    id: nanoid(),
    projectId,
    kind: 'app',
    appId: app.id,
    ...(route ? { route } : {}),
    title: tab.title,
    ...(tab.color !== undefined ? { color: tab.color } : {}),
    ...(tab.renamed ? { renamed: true } : tab.appTitled || tab.title !== app.name ? { appTitled: true } : {})
  }
  useTabsStore.getState().openTab(copy, { afterTabId: tab.id })
  return copy.id
}

/** The title an app tab takes from the manifest: its strip icon's title; a keyed tab's kind's
 *  title, else the app's name (a kind the manifest dropped included); the app's name for a
 *  main tab. Null when the manifest no longer declares the icon (the tab keeps its title). */
export function appTabTitle(app: HostedApp, tab: Pick<AppTab, 'icon' | 'key' | 'tabKind'>): string | null {
  if (tab.key !== undefined) return tabKindOf(app, tab.tabKind)?.title ?? app.name
  if (tab.icon === undefined) return app.name
  return app.strip.find((s) => s.id === tab.icon)?.title ?? null
}

/** T-268 — the app tab kind `id` names in `app`'s manifest; undefined for none or one it dropped. */
export function tabKindOf(app: HostedApp, id: string | undefined): HostedTabKind | undefined {
  return id !== undefined && Object.prototype.hasOwnProperty.call(app.tabKinds, id) ? app.tabKinds[id] : undefined
}

/** What `tabs.openApp` with `key` opens (T-268). */
export interface KeyedAppTabOpen {
  key: string
  route: string
  /** The app's title for the tab, exactly as given. */
  title?: string
  /** An app tab kind the manifest declares. */
  kind?: string
}

/** T-268 — the keyed tab for (`appId`, `key`) among one project's tabs: a keyed tab is one per
 *  (app, key, project); other tabs of the app (main, icons) never match. */
export function keyedAppTab(projectTabs: readonly Tab[], appId: string, key: string): AppTab | undefined {
  return projectTabs.find((t): t is AppTab => t.kind === 'app' && t.appId === appId && t.key === key)
}

/** What the app's `title` changes on its tab: nothing on a tab the user renamed. */
export function appTitlePatch(tab: Pick<AppTab, 'title' | 'renamed' | 'appTitled'>, title: string): Partial<AppTab> {
  if (tab.renamed) return {}
  return { ...(tab.title !== title ? { title } : {}), ...(tab.appTitled !== true ? { appTitled: true } : {}) }
}

/** T-268 — open or focus `app`'s keyed tab for `open.key` in `projectId`: a new one right of the
 *  active tab at `open.route`, titled `open.title`, else its kind's title, else the app's name; an
 *  open one focused, navigated to `open.route` when it differs (its frame gets `route.changed`) and
 *  retitled to `open.title` unless the user renamed it. `bring`: how far it comes in front. Answers the tab's id. */
export function openKeyedAppTab(projectId: Id, app: HostedApp, open: KeyedAppTabOpen, bring: BringTab = 'front'): Id {
  const tabs = useTabsStore.getState()
  const existing = keyedAppTab(tabs.tabsFor(projectId), app.id, open.key)
  if (existing) {
    const patch: Partial<AppTab> = {
      ...((existing.route ?? '') !== open.route ? { route: open.route } : {}),
      ...(open.title !== undefined ? appTitlePatch(existing, open.title) : {})
    }
    if (Object.keys(patch).length > 0) tabs.updateTab(projectId, existing.id, patch)
    bringTab(projectId, existing, bring)
    return existing.id
  }
  const tab: AppTab = {
    id: nanoid(),
    projectId,
    kind: 'app',
    appId: app.id,
    key: open.key,
    ...(open.kind !== undefined ? { tabKind: open.kind } : {}),
    ...(open.route ? { route: open.route } : {}),
    title: open.title ?? appTabTitle(app, { key: open.key, ...(open.kind !== undefined ? { tabKind: open.kind } : {}) }) ?? app.name,
    ...(open.title !== undefined ? { appTitled: true } : {})
  }
  addTab(tab, bring)
  return tab.id
}

/** T-244 — the retitles that bring app tabs in line with the current manifests: every tab of an
 *  available app the user has not renamed — nor the app titled (T-268) — whose title differs from
 *  `appTabTitle`. */
export function appTabRetitles(
  tabsByProject: Record<Id, readonly Tab[]>,
  apps: readonly HostedApp[]
): { projectId: Id; tabId: Id; title: string }[] {
  const out: { projectId: Id; tabId: Id; title: string }[] = []
  for (const [projectId, tabs] of Object.entries(tabsByProject)) {
    for (const t of tabs) {
      if (t.kind !== 'app' || t.renamed || t.appTitled) continue
      const app = apps.find((a) => a.id === t.appId)
      if (!app || app.unavailable !== null) continue
      const title = appTabTitle(app, t)
      if (title !== null && title !== t.title) out.push({ projectId, tabId: t.id, title })
    }
  }
  return out
}

/** T-244 — keep app tab titles following the manifests: a reinstall (or relink) that renames a
 *  strip icon, or the app, retitles its open tabs in every project — restored ones included.
 *  Returns the unsubscribe. */
export function startAppTabTitles(): () => void {
  const sync = (): void => {
    const tabs = useTabsStore.getState()
    for (const r of appTabRetitles(tabs.tabsByProject, useAppsStore.getState().apps)) {
      tabs.updateTab(r.projectId, r.tabId, { title: r.title })
    }
  }
  sync()
  const offApps = useAppsStore.subscribe((s, prev) => {
    if (s.apps !== prev.apps) sync()
  })
  const offTabs = useTabsStore.subscribe((s, prev) => {
    if (s.tabsByProject !== prev.tabsByProject) sync()
  })
  return () => {
    offApps()
    offTabs()
  }
}

/** Open or focus `app`'s tab at `route` in `projectId` and bring the user there, as far as `bring` says:
 *  with `keyed`, that keyed tab (T-268); else by `tabForPage`, where a route of a view with a tab of its own
 *  is that keyed tab's, and one an icon's own tab renders is that icon's, unless the user chose that the app's icon opens a tab (T-429). `callerTabId`: the tab whose
 *  frame asks. */
export function openAppRoute(
  app: HostedApp,
  route: string,
  projectId: Id,
  keyed?: Omit<KeyedAppTabOpen, 'route'>,
  bring: BringTab = 'front',
  callerTabId?: Id
): void {
  const tabId = keyed
    ? openKeyedAppTab(projectId, app, { ...keyed, route }, bring)
    : openPageTab(projectId, app, { route, icon: iconOfPage(app, route), callerTabId }, bring)
  if (bring === 'front') moveForTab(projectId)(tabId)
}
