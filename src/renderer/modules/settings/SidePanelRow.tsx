// Pomade — T-429: Settings ▸ General ▸ Moving around: the side panel when switching projects.

import { useAppSettingsStore } from '../../stores/app-settings-store'
import { useShownPanel } from '../side-panels/shown-panel'
import styles from './SettingsModal.module.css'

export function SidePanelRow(): React.JSX.Element {
  const value = useAppSettingsStore((s) => s.sidePanelAcrossProjects)
  const setValue = useAppSettingsStore((s) => s.setSidePanelAcrossProjects)
  const { panel } = useShownPanel()
  return (
    <div className={styles.row}>
      <span className={styles.rowText}>
        <span className={styles.rowLabel}>Side panel when switching projects</span>
        <span className={styles.hint}>
          Each project keeps its own: a project shows the panel you last chose in it. Same panel in all
          projects: the panel stays as you move between projects, and each project’s own choice is back when
          you turn this off.
        </span>
      </span>
      <select
        className={styles.select}
        data-testid="setting-side-panel-across-projects"
        aria-label="Side panel when switching projects"
        value={value}
        onChange={(e) => void setValue(e.target.value === 'same' ? 'same' : 'per-project', panel)}
      >
        <option value="per-project">Each project keeps its own</option>
        <option value="same">Same panel in all projects</option>
      </select>
    </div>
  )
}
