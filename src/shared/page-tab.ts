// Pomade — E-054: one tab that moves between a local html file and the web. Pure: no I/O, no React.
//
// The tab **is** what it shows. On a local html file it is that file's `DocTab`: every path lookup,
// scope mark, rename, move, preview and close rule of a document applies to it with no special case.
// On the web it is a `BrowserTab`, and no file finds it. `tabShowing` turns one into the other; the id,
// project, colour and attention mark stay, and so does the pane (`modules/browser/PagePane.tsx` renders
// both kinds), so the page lives on.

import { BLANK_PAGE, hostOf, pageTitle } from './browser'
import type { FileAddress } from './local-pages'
import { isHtmlPath } from './local-pages'
import type { BrowserTab, DocTab, Tab } from './types'

/** What the page shows now: a local html file (by its tab path) or an address. */
export type PageShown = ({ kind: 'file' } & FileAddress) | { kind: 'web'; url: string }

/** An html file's own tab: a page when rendered. An earlier version of one is only text. */
export function isHtmlTab(tab: Tab): tab is DocTab {
  return tab.kind === 'doc' && !tab.version && isHtmlPath(tab.path)
}

/** Whether the tab shows the browser (else the Editor, or a pane of its own). */
export function showsPage(tab: Tab): tab is DocTab | BrowserTab {
  return tab.kind === 'browser' || (isHtmlTab(tab) && tab.mode === 'rendered')
}

/** `tab` once its page shows `shown`; the same object when nothing changes. */
export function tabShowing(tab: DocTab | BrowserTab, shown: PageShown): DocTab | BrowserTab {
  const { id, projectId, color, attention } = tab
  const kept = { id, projectId, ...(color ? { color } : {}), ...(attention ? { attention } : {}) }
  if (shown.kind === 'file') {
    const { path, suffix } = shown
    if (tab.kind === 'doc' && tab.path === path) {
      if ((tab.pageSuffix ?? '') === suffix) return tab
      const { pageSuffix: _, ...rest } = tab
      return suffix ? { ...rest, pageSuffix: suffix } : rest
    }
    return {
      ...kept,
      kind: 'doc',
      title: path.slice(path.lastIndexOf('/') + 1),
      path,
      mode: 'rendered',
      dirty: false,
      ...(suffix ? { pageSuffix: suffix } : {})
    }
  }
  const url = shown.url === BLANK_PAGE ? '' : shown.url
  if (tab.kind === 'browser') {
    if (tab.url === url) return tab
    // Another site's title and icon are never shown for this one while its page loads.
    if (hostOf(tab.url) === hostOf(url)) return { ...tab, url }
    const { iconUrl: _, ...rest } = tab
    return { ...rest, url, title: pageTitle('', url) }
  }
  return { ...kept, kind: 'browser', url, title: pageTitle('', url) }
}
