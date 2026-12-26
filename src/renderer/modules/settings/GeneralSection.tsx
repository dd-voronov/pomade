// Pomade E-006 (T-026/T-027) — General settings section.
//   - Moving around (MovingAroundRows).
//   - Startup behavior: confirm workspace on launch (T-027, default off).
//   - Change workspace… (T-027): native picker + clean state flush + reload.

import { useAppSettingsStore } from '../../stores/app-settings-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { MovingAroundRows } from './MovingAroundRows'
import styles from './SettingsModal.module.css'

export function GeneralSection(): React.JSX.Element {
  const confirmWorkspaceOnStartup = useAppSettingsStore((s) => s.confirmWorkspaceOnStartup)
  const setConfirmWorkspaceOnStartup = useAppSettingsStore((s) => s.setConfirmWorkspaceOnStartup)
  const root = useWorkspaceStore((s) => s.root)
  const changeWorkspace = useWorkspaceStore((s) => s.changeWorkspace)

  return (
    <div data-testid="settings-general">
      <MovingAroundRows />

      <p className={`${styles.sectionTitle} ${styles.group}`}>Startup</p>
      <label className={styles.checkRow}>
        <input
          type="checkbox"
          data-testid="setting-confirm-workspace"
          checked={confirmWorkspaceOnStartup}
          onChange={(e) => void setConfirmWorkspaceOnStartup(e.target.checked)}
        />
        <span>Confirm workspace on startup</span>
      </label>
      <p className={styles.hint}>
        When on, Pomade briefly asks “Continue in this workspace?” at launch. Off (default):
        it continues silently into the last workspace.
      </p>

      <p className={`${styles.sectionTitle} ${styles.group}`}>Workspace</p>
      <div className={styles.row}>
        <span className={styles.rowText}>
          <span className={styles.rowLabel}>Current workspace</span>
          <span className={styles.wsPath} data-testid="setting-workspace-root">
            {root ?? '(none)'}
          </span>
        </span>
        <button
          type="button"
          className={styles.btn}
          data-testid="setting-change-workspace"
          onClick={() => void changeWorkspace()}
        >
          Change workspace…
        </button>
      </div>
    </div>
  )
}
