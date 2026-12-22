// Pomade — E-038: opening a document's History panel from elsewhere (the file tree, the Git panel).

import { isHtmlPath } from '@shared/local-pages'
import type { Id } from '@shared/types'
import { useTabsStore } from '../../../stores/tabs-store'
import { useDocPanelStore } from '../../editor/doc-panel-store'

/** Open the doc for `path` (a tab for it is focused or created) with its History panel showing — an
 *  html file in Raw, where the panel is. */
export function openDocHistory(projectId: Id, path: string): void {
  const tabId = useTabsStore.getState().openDocByPath(projectId, path, isHtmlPath(path) ? { view: 'raw' } : {})
  useDocPanelStore.getState().show(tabId, 'history')
}
