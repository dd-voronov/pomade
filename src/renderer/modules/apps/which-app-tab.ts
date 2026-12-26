// Pomade — T-434: which of an app's open tabs a click goes to. A project holds any number of the app's
// **main tabs** (neither a `key` nor a strip icon: what the new-tab menu opens and "Duplicate this tab"
// copies), one tab per strip icon and one per key. Pure: the caller hands in the project's tabs and what is
// known of their use (`tabs-store`: the active tab and the activation stack, whose last id was used last).

import { ownTabForRoute, type AppOwnTab } from 'pomade-kit/protocol'
import type { AppTab, HostedApp, Id, Tab } from '@shared/types'

/** One project's tabs, and the order they were used in. */
export interface TabsInUse {
  tabs: readonly Tab[]
  activeId?: Id
  /** Tab ids, the one used last at the end; empty after a restart. */
  history: readonly Id[]
}

/** T-269 — the route an app tab renders now: its recorded route, else its icon's, else `""`. */
export function recordedRoute(app: HostedApp, tab: Pick<AppTab, 'icon' | 'route'>): string {
  if (tab.route !== undefined) return tab.route
  return tab.icon === undefined ? '' : (app.strip.find((s) => s.id === tab.icon)?.route ?? '')
}

/** The strip icon whose own tab renders `route` (an icon with action `tab` or `both`), if any:
 *  opening the app at that route is opening that icon's tab. */
export function iconForRoute(app: HostedApp, route: string): string | undefined {
  return app.strip.find((s) => s.action !== 'panel' && s.route === route)?.id
}

/** Every open tab of an app in a project: main, icon and keyed ones. */
export function tabsOfApp(tabs: readonly Tab[], appId: string): AppTab[] {
  return tabs.filter((t): t is AppTab => t.kind === 'app' && t.appId === appId)
}

const isMainTab = (tab: AppTab): boolean => tab.key === undefined && tab.icon === undefined

/** The one of `among` the user had in front last: the active tab, else the latest in the activation stack;
 *  with neither among them, the last in the strip. */
export function usedLast(among: readonly AppTab[], { activeId, history }: Pick<TabsInUse, 'activeId' | 'history'>): AppTab | undefined {
  const active = among.find((t) => t.id === activeId)
  if (active) return active
  for (let i = history.length - 1; i >= 0; i--) {
    const tab = among.find((t) => t.id === history[i])
    if (tab) return tab
  }
  return among[among.length - 1]
}

/** The main tab used last; undefined when none is open. */
export function lastMainTab(appId: string, open: TabsInUse): AppTab | undefined {
  return usedLast(tabsOfApp(open.tabs, appId).filter(isMainTab), open)
}

export interface PageTarget {
  route: string
  /** Whether a tab shows the page already; default: its recorded route is `route`. */
  shows?: (tab: AppTab) => boolean
  /** The strip icon whose own tab the page belongs to (`iconForRoute`). */
  icon?: string
  /** The tab whose frame asks for the page. */
  callerTabId?: Id
}

/** Where a page goes: an open tab, navigated there or not; or the keyed tab `own`, open or not. */
export type PagePlace = { tab: AppTab; navigate: boolean } | { own: AppOwnTab }

/** Where a page of `app` goes. In this order: a tab that shows the page, of any kind, the one used last; the
 *  own tab of the view at its route (manifest `tabViews[].tab`); its icon's own tab; the calling tab when it
 *  is a main tab; the main tab used last. Null = the page gets a new tab. */
export function tabForPage(app: HostedApp, page: PageTarget, open: TabsInUse): PagePlace | null {
  const ofApp = tabsOfApp(open.tabs, app.id)
  const shows = page.shows ?? ((t: AppTab) => recordedRoute(app, t) === page.route)
  const showing = usedLast(ofApp.filter(shows), open)
  if (showing) return { tab: showing, navigate: false }
  const own = ownTabForRoute(app.tabViews, page.route)
  if (own) return { own }
  const tab =
    page.icon !== undefined
      ? ofApp.find((t) => t.key === undefined && t.icon === page.icon)
      : (ofApp.find((t) => t.id === page.callerTabId && isMainTab(t)) ?? lastMainTab(app.id, open))
  return tab ? { tab, navigate: true } : null
}
