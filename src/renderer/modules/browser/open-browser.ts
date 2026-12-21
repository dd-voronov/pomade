// Pomade — E-054: opening a browser tab.

import { nanoid } from 'nanoid'

import { pageTitle } from '@shared/browser'
import type { BrowserTab, Id } from '@shared/types'
import { useTabsStore } from '../../stores/tabs-store'

/** Open a browser tab in `projectId`, right of the active tab (or of `afterTabId`), on `url` — a
 *  blank tab with the address field focused when there is none. `background` leaves the active tab
 *  active. Returns the tab's id. */
export function openBrowserTab(
  projectId: Id,
  opts: { url?: string; afterTabId?: Id; background?: boolean } = {}
): Id {
  const url = opts.url ?? ''
  const tab: BrowserTab = { id: nanoid(), projectId, kind: 'browser', url, title: pageTitle('', url) }
  useTabsStore.getState().openTab(tab, {
    ...(opts.afterTabId ? { afterTabId: opts.afterTabId } : {}),
    ...(opts.background ? { background: true } : {})
  })
  return tab.id
}
