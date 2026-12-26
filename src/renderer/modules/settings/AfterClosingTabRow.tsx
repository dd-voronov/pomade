// Pomade — T-430: Settings ▸ General ▸ Moving around: what closing the tab in front shows (stores/show-tab.ts).

import { useAppSettingsStore } from '../../stores/app-settings-store'
import styles from './SettingsModal.module.css'

export function AfterClosingTabRow(): React.JSX.Element {
  const value = useAppSettingsStore((s) => s.afterClosingTab)
  const setAfterClosingTab = useAppSettingsStore((s) => s.setAfterClosingTab)
  return (
    <div className={styles.row}>
      <span className={styles.rowText}>
        <span className={styles.rowLabel}>After closing a tab, show</span>
        <span className={styles.hint}>
          For a tab that an app, a link or a notice opened while you were in another project or on an app’s
          screen. Once you pick a project or a screen yourself, it closes like any other tab.
        </span>
      </span>
      <select
        className={styles.select}
        data-testid="setting-after-closing-tab"
        value={value}
        onChange={(e) => void setAfterClosingTab(e.target.value === 'origin' ? 'origin' : 'previous')}
      >
        <option value="previous">Previous tab in the project</option>
        <option value="origin">Where I was before it opened</option>
      </select>
    </div>
  )
}
