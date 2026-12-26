// Pomade — E-029 side panels: the strip's pure model. Which icons the strip shows, which panel
// a project's stored selection resolves to, and what a click does. No React, no stores — the
// component layer (IconStrip, SidePanel) wires these to state.

import type { StripAction } from 'pomade-kit/protocol'
import type { AppPlacement, HostedApp, Id } from '@shared/types'
import { iconAction, iconShown, opensMainTab } from './app-placement'

/** The Files panel's strip key — the default selection. */
export const FILES_PANEL = 'files'

/** One icon in the strip. Built-in panels (Files, later Git) come first, then each available
 *  app's icons in manifest order. `action` is what a click does, the user's choice over the manifest's;
 *  `mainTab`: the tab a click opens is a main tab of the app, not the icon's own. */
export type StripEntry =
  | { kind: 'builtin'; key: string; title: string; action: 'panel' }
  | { kind: 'app'; key: string; title: string; action: StripAction; mainTab: boolean; appId: string; icon: string }

/** The key of an app strip icon (also the badge key). */
export function appStripKey(appId: string, icon: string): string {
  return `app:${appId}/${icon}`
}

/** Every icon there is, those hidden in the project in front included: an app whose icon is hidden keeps
 *  running and its panel can still be shown. `visibleIcons` is what the strip draws. */
export function buildStrip(
  builtins: readonly { key: string; title: string }[],
  apps: readonly HostedApp[],
  placements: Readonly<Record<string, AppPlacement>> = {}
): StripEntry[] {
  const out: StripEntry[] = builtins.map((b) => ({ kind: 'builtin', key: b.key, title: b.title, action: 'panel' }))
  for (const app of apps) {
    if (app.unavailable) continue
    for (const s of app.strip) {
      out.push({
        kind: 'app',
        key: appStripKey(app.id, s.id),
        title: s.title,
        action: iconAction(s.action, placements[app.id]?.opens),
        mainTab: opensMainTab(placements[app.id]),
        appId: app.id,
        icon: s.id
      })
    }
  }
  return out
}

/** The icons drawn on the strip in a project (`groupIds`: its groups, the nearest first). */
export function visibleIcons(
  strip: readonly StripEntry[],
  placements: Readonly<Record<string, AppPlacement>>,
  projectId: Id,
  groupIds: readonly Id[]
): StripEntry[] {
  return strip.filter((e) => e.kind === 'builtin' || iconShown(placements[e.appId], projectId, groupIds))
}

/** The panel a project shows: its stored selection while that icon exists and fills the panel,
 *  else Files. The stored value is left alone, so an app that is briefly unavailable (a dev
 *  server restarting) gets its panel back when it returns. */
export function resolvePanel(stored: string | undefined, strip: readonly StripEntry[]): string {
  const e = stored === undefined ? undefined : strip.find((x) => x.key === stored)
  return e && e.action !== 'tab' ? e.key : FILES_PANEL
}

export interface ClickOutcome {
  /** Make this icon the project's panel. */
  select: boolean
  /** Open or focus the icon's tab. */
  openTab: boolean
  /** Expand a collapsed column. */
  expand: boolean
}

/** What clicking `entry` does. A panel icon shows its panel — expanding a collapsed column; a tab
 *  icon only opens (or focuses) its tab and leaves the column as it is; `both` does the two. */
export function clickOutcome(entry: StripEntry, collapsed: boolean): ClickOutcome {
  const panel = entry.action !== 'tab'
  return { select: panel, openTab: entry.action !== 'panel', expand: panel && collapsed }
}

/** The strip keys of the panels that load at launch: each available app's `launchPanel`. */
export function launchPanelKeys(apps: readonly HostedApp[]): string[] {
  return apps.filter((a) => !a.unavailable && a.launchPanel !== null).map((a) => appStripKey(a.id, a.launchPanel!))
}
