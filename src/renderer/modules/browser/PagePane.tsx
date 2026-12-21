// Pomade — E-054: the pane of a tab that shows a file or a web page (TabKind `doc` and `browser`).
//
// One tab moves between a local html file and the web, and a local html file between its page
// (Rendered: the browser with its bar) and its text (Raw: the Editor with its header). Both live here,
// under the one component PaneHost keeps mounted for the tab, so its page is never mounted again:
// - the browser is mounted the first time the tab shows a page and from then on only hidden;
// - the Editor is mounted while the tab is a file's, and draws nothing while its page shows. It keeps
//   the file's text, unsaved state, guards and dialogs. A page that goes to another file gets another
//   Editor (`pageMovesByTab`); a rename or move of the file keeps it.

import { useState } from 'react'

import { isHtmlTab, showsPage } from '@shared/page-tab'
import type { PaneProps } from '../../panes/registry'
import { useTabsStore } from '../../stores/tabs-store'
import { EditorPane } from '../editor'
import { BrowserPane } from './BrowserPane'
import styles from './BrowserPane.module.css'

export function PagePane({ tab }: PaneProps): React.JSX.Element {
  const moves = useTabsStore((s) => s.pageMovesByTab[tab.id] ?? 0)
  const page = showsPage(tab)
  const [hadPage, setHadPage] = useState(page)
  if (page && !hadPage) setHadPage(true)
  const canShowPage = tab.kind === 'browser' || isHtmlTab(tab)

  return (
    <>
      {tab.kind === 'doc' && <EditorPane key={moves} tab={tab} behindPage={page} />}
      {canShowPage && (page || hadPage) && (
        <div className={styles.slot} style={{ display: page ? undefined : 'none' }}>
          <BrowserPane tab={tab} shown={page} />
        </div>
      )}
    </>
  )
}
