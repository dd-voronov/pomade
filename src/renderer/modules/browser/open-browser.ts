// Pomade — E-054: opening a browser tab, and the tab of an html file as a page.

import { nanoid } from 'nanoid'

import { pageTitle } from '@shared/browser'
import { fileAddress, isHtmlPath, type FileAddress } from '@shared/local-pages'
import type { BrowserTab, DocTab, Id, PathProbe } from '@shared/types'
import { basename } from '../../lib/path-display'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { docAbsolutePath } from '../editor/doc-io'
import { routeProbe, tabPathOf } from '../terminal/term-link-open'

interface OpenAt {
  /** Right of this tab (else of the active one). */
  afterTabId?: Id
  /** Leave the active tab active. */
  background?: boolean
}

const where = (at: OpenAt): OpenAt => ({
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

/** The file `probe` names as an address for a page of `projectId`, null when it is not an html file. */
export async function htmlAddressOf(probe: PathProbe, suffix: string, projectId: Id): Promise<string | null> {
  if (!probe.isFile || !isHtmlPath(probe.abs)) return null
  const { path } = await tabPathOf(probe, projectId)
  return fileAddress(docAbsolutePath(path, useWorkspaceStore.getState().root), suffix)
}

/** Open a file a page's link leads to: an html file in a new tab — its open tab when it has one,
 *  unless it opens in the background, where nothing would show that — and any other file where
 *  Pomade's links open it. False when there is no such file. */
export async function openLinkedFile(projectId: Id, file: FileAddress, at: OpenAt): Promise<boolean> {
  const probe = await window.pomade.fs.probePath(file.path)
  if (!probe) return false
  if (!probe.isFile || !isHtmlPath(probe.abs)) {
    await routeProbe(probe)
    return true
  }
  const { path } = await tabPathOf(probe, projectId)
  const tabs = useTabsStore.getState()
  const isOpen = tabs.tabsFor(projectId).some((t) => t.kind === 'doc' && t.path === path && !t.version)
  if (isOpen && !at.background) {
    tabs.openDocByPath(projectId, path, { view: 'rich' })
    return true
  }
  const tab: DocTab = {
    id: nanoid(),
    projectId,
    kind: 'doc',
    title: basename(path),
    path,
    mode: 'rendered',
    dirty: false,
    ...(file.suffix ? { pageSuffix: file.suffix } : {}),
    ...(probe.isSymbolicLink ? { symlink: true } : {})
  }
  tabs.openTab(tab, where(at))
  return true
}
