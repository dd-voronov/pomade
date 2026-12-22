// Pomade — E-054: the pane of a tab that shows a file or a web page (TabKind `doc` and `browser`).
//
// One tab moves between a local html file and the web, and a local html file between its page
// (Rendered: the browser with its bar) and its text (Raw: the Editor with its header). Both live here,
// under the one component PaneHost keeps mounted for the tab, so its page is never mounted again:
// - the browser is mounted the first time the tab shows a page and from then on only hidden. A page is
//   a process of about 100 MB, so in a tab that came back from saved state it waits until the tab is on
//   screen; in one opened in this run, in the background too, it loads at once;
// - the Editor is mounted while the tab is a file's, and draws nothing while its page shows. It keeps
//   the file's text, unsaved state, guards and dialogs, and its notices about unsaved edits show above
//   the page. A page that goes to another file gets another
//   Editor (`pageMovesByTab`); a rename or move of the file keeps it.
// A file the page loaded (a stylesheet, data) that another writer changed raises the same notice as the
// file itself, in both views, and its Reload or Dismiss settles both.

import { useEffect, useRef, useState } from 'react'

import { isHtmlTab, showsPage } from '@shared/page-tab'
import type { Id } from '@shared/types'
import type { PaneProps } from '../../panes/registry'
import { useTabsStore } from '../../stores/tabs-store'
import { useLentHost } from '../../stores/pane-lend-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { EditorPane } from '../editor'
import { BrowserPane } from './BrowserPane'
import { usePageIconsStore } from './page-icons-store'
import styles from './BrowserPane.module.css'

export function PagePane({ tab }: PaneProps): React.JSX.Element {
  const moves = useTabsStore((s) => s.pageMovesByTab[tab.id] ?? 0)
  const page = showsPage(tab)
  const [restored] = useState(() => !!useTabsStore.getState().restoredTabs[tab.id])
  const projectActive = useWorkspaceStore((s) => s.activeProjectId === tab.projectId)
  const tabActive = useTabsStore((s) => s.activeTabByProject[tab.projectId] === tab.id)
  const lent = useLentHost(tab.id) !== null
  const loads = page && (!restored || lent || (projectActive && tabActive))
  const [hadPage, setHadPage] = useState(loads)
  if (loads && !hadPage) setHadPage(true)
  const [noticesAt, setNoticesAt] = useState<HTMLElement | null>(null)
  const [filesChanged, setFilesChanged] = useState(false)
  const reloadRef = useRef<(() => void) | null>(null)
  const canShowPage = tab.kind === 'browser' || isHtmlTab(tab)
  useSavedIcon(tab.id, !hadPage && tab.kind === 'browser' ? tab.iconUrl : undefined)

  return (
    <>
      {tab.kind === 'doc' && (
        <EditorPane
          key={moves}
          tab={tab}
          behindPage={page}
          noticesAt={noticesAt}
          pageFilesChanged={filesChanged}
          onDismissPageFiles={() => setFilesChanged(false)}
          pageReloadRef={reloadRef}
        />
      )}
      {canShowPage && hadPage && (
        <div className={styles.slot} style={{ display: page ? undefined : 'none' }}>
          <BrowserPane
            tab={tab}
            shown={page}
            noticesRef={setNoticesAt}
            reloadRef={reloadRef}
            onFilesChanged={setFilesChanged}
          />
        </div>
      )}
    </>
  )
}

/** The tab's icon while its page has not loaded: the one at the address it was saved with. */
function useSavedIcon(tabId: Id, iconUrl: string | undefined): void {
  useEffect(() => {
    if (!iconUrl) return
    let waiting = true
    void window.pomade.browser
      .favicon(iconUrl)
      .catch(() => null)
      .then((icon) => {
        if (waiting && icon) usePageIconsStore.getState().set(tabId, icon)
      })
    return () => {
      waiting = false
    }
  }, [tabId, iconUrl])
}
