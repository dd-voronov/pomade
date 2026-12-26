// Pomade — T-420, T-421: the tab of a page an app's agent works on: its view, with the tab's own ×; while
// the app is disabled, the words every open tab of it shows.

import type { PaneProps } from '../../panes/registry'
import { useTabsStore } from '../../stores/tabs-store'
import { useAppsStore } from '../../stores/apps-store'
import { AppUnavailable } from '../apps/AppPane'
import paneStyles from '../apps/AppPane.module.css'
import { AgentPageView } from './AgentPageView'

export function AgentPagePane({ tab }: PaneProps): React.JSX.Element | null {
  const app = useAppsStore((s) => (tab.kind === 'agent-page' ? s.apps.find((a) => a.id === tab.appId) : undefined))
  if (tab.kind !== 'agent-page') return null
  if (app?.disabled) {
    return (
      <div className={paneStyles.pane}>
        <AppUnavailable appId={tab.appId} app={app} surface="tab" testId={`app-unavailable-${tab.id}`} />
      </div>
    )
  }
  return (
    <AgentPageView
      appId={tab.appId}
      pageKey={tab.key}
      onClose={() => useTabsStore.getState().requestClose(tab.projectId, tab.id)}
    />
  )
}
