// Pomade — E-054: opening a web address. Every web link in Pomade opens through `openWebLink`: the
// "Web links open in" setting and the two gestures live here and nowhere else.

import { nanoid } from 'nanoid'

import { isWebAddress, pageTitle, webLinkPlace, type LinkGesture } from '@shared/browser'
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

/** Open the link `url` the way `gesture` asks (none = a plain click): in a new browser tab of the
 *  current project, or in the default browser. An address that is not the web's goes to the system's
 *  door, which has its own rules (`app.openExternal`). */
export function openWebLink(url: string, gesture?: LinkGesture): void {
  if (isWebAddress(url) && webLinkPlace(useAppSettingsStore.getState().webLinksOpenIn, gesture) === 'pomade') {
    openBrowserTab(useWorkspaceStore.getState().activeProjectId, { url })
    return
  }
  void window.pomade.app.openExternal(url)
}
