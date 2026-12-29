// Pomade — Settings ▸ General ▸ Moving around: how opening, switching and closing take you around
// Pomade.

import { useAppSettingsStore } from '../../stores/app-settings-store'
import { AfterClosingTabRow } from './AfterClosingTabRow'
import { SidePanelRow } from './SidePanelRow'
import styles from './SettingsModal.module.css'

export function MovingAroundRows(): React.JSX.Element {
  const previewTabMode = useAppSettingsStore((s) => s.previewTabMode)
  const setPreviewTabMode = useAppSettingsStore((s) => s.setPreviewTabMode)
  const groupRowsAlwaysVisible = useAppSettingsStore((s) => s.groupRowsAlwaysVisible)
  const setGroupRowsAlwaysVisible = useAppSettingsStore((s) => s.setGroupRowsAlwaysVisible)

  return (
    <>
      <p className={styles.sectionTitle}>Moving around</p>
      <SidePanelRow />
      <AfterClosingTabRow />
      <label className={styles.checkRow}>
        <input
          type="checkbox"
          data-testid="setting-preview-tab-mode"
          checked={previewTabMode}
          onChange={(e) => void setPreviewTabMode(e.target.checked)}
        />
        <span>Single click opens a preview tab</span>
      </label>
      <p className={styles.hint}>
        When on (default), a single click on a file in the tree or a row in the Git panel opens it in
        one <em>preview</em> tab, its title in italics — the next single click replaces it. The tab
        stays once you use it: click into it, edit, or switch to another tab. Right-click a Git row ▸
        Open in a new tab to open one that stays. Off: every click opens its own tab.
      </p>
      <label className={styles.checkRow}>
        <input
          type="checkbox"
          data-testid="setting-group-rows-always-visible"
          checked={groupRowsAlwaysVisible}
          onChange={(e) => void setGroupRowsAlwaysVisible(e.target.checked)}
        />
        <span>Group Leader line always visible</span>
      </label>
      <p className={styles.hint}>
        When on, folding a group in the Projects panel hides its projects and sub-groups, and its
        Group Leader line stays under the group’s header. Off (default): the line folds away with them.
      </p>
    </>
  )
}
