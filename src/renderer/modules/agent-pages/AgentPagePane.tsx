// Pomade — T-420, T-421: the tab of a page an app's agent works on: its view, with the tab's own ×.

import type { PaneProps } from '../../panes/registry'
import { useTabsStore } from '../../stores/tabs-store'
import { AgentPageView } from './AgentPageView'

export function AgentPagePane({ tab }: PaneProps): React.JSX.Element | null {
  if (tab.kind !== 'agent-page') return null
  return (
    <AgentPageView
      appId={tab.appId}
      pageKey={tab.key}
      onClose={() => useTabsStore.getState().requestClose(tab.projectId, tab.id)}
    />
  )
}
