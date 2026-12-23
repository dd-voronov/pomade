// Pomade — T-420: the tab of a page an app's agent works on (docs/modules/browser/agent-pages.md).

import styles from './AgentPagePane.module.css'

export function NoAgentPage(): React.JSX.Element {
  return (
    <div className={styles.none} data-testid="agent-page-none">
      No page yet
    </div>
  )
}

export function AgentPagePane(): React.JSX.Element {
  return <NoAgentPage />
}
