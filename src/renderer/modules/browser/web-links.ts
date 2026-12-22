// Pomade — E-054: opening a web address. Every web link in Pomade opens through `openWebLink`, and an
// app's through `tabs.openLink` (T-394, `delegated-calls.ts`): the "Web links open in" setting and the
// two gestures live here and nowhere else.

import { nanoid } from 'nanoid'

import { isWebAddress, pageTitle, webLinkPlace, type LinkGesture, type WebLinkPlace } from '@shared/browser'
import type { BrowserTab, Id } from '@shared/types'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'

export interface OpenAt {
  /** Right of this tab (else of the active one). */
  afterTabId?: Id
  /** Leave the active tab active. */
  background?: boolean
}

/** `at` as `tabs-store.openTab` takes it. */
export const where = (at: OpenAt): OpenAt => ({
  ...(at.afterTabId ? { afterTabId: at.afterTabId } : {}),
  ...(at.background ? { background: true } : {})
})

/** Open a browser tab in `projectId` on the web address `url` — a blank tab with the address field
 *  focused when there is none. Returns the tab's id. A local html file opens through
 *  `tabs-store.openDocByPath`, like any file. */
export function openBrowserTab(projectId: Id, opts: { url?: string } & OpenAt = {}): Id {
  const url = opts.url ?? ''
  const tab: BrowserTab = { id: nanoid(), projectId, kind: 'browser', url, title: pageTitle('', url) }
  useTabsStore.getState().openTab(tab, where(opts))
  return tab.id
}

/** Where the link `url` opens for `gesture` (none = a plain click, or an app's `tabs.openLink`): a web
 *  address goes where the "Web links open in" setting and the gesture say; any other goes to the
 *  system's door, which has its own rules (`app.openExternal`). */
export function linkPlace(url: string, gesture?: LinkGesture): WebLinkPlace {
  return isWebAddress(url) ? webLinkPlace(useAppSettingsStore.getState().webLinksOpenIn, gesture) : 'default-browser'
}

/** Open the link `url` at `place` (`linkPlace`): in a new browser tab of `projectId` (default the
 *  current project), or through the system's door. Resolves once it is handed over. */
export function openLinkAt(url: string, place: WebLinkPlace, projectId?: Id): Promise<void> {
  if (place === 'pomade') {
    openBrowserTab(projectId ?? useWorkspaceStore.getState().activeProjectId, { url })
    return Promise.resolve()
  }
  return window.pomade.app.openExternal(url)
}

/** Open the link `url` the way `gesture` asks (none = a plain click): in a new browser tab of the
 *  current project, or in the default browser. */
export function openWebLink(url: string, gesture?: LinkGesture): void {
  void openLinkAt(url, linkPlace(url, gesture))
}
