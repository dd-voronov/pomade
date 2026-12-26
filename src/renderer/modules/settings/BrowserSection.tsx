// Pomade E-054 — Settings ▸ Browser: where web links open, and Clear browser data….

import { useState } from 'react'

import { useAppSettingsStore } from '../../stores/app-settings-store'
import { ClearBrowserData } from '../browser/ClearBrowserData'
import styles from './SettingsModal.module.css'

export function BrowserSection(): React.JSX.Element {
  const webLinksOpenIn = useAppSettingsStore((s) => s.webLinksOpenIn)
  const setWebLinksOpenIn = useAppSettingsStore((s) => s.setWebLinksOpenIn)
  const [clearingBrowserData, setClearingBrowserData] = useState(false)

  return (
    <div data-testid="settings-browser">
      <div className={styles.row}>
        <span className={styles.rowText}>
          <span className={styles.rowLabel}>Web links open in</span>
          <span className={styles.hint}>
            Where Cmd+click opens a web link in a terminal, a document or a commit message: a new
            browser tab in Pomade, or your Mac’s default browser. Cmd+Shift+click opens it in the
            other one.
          </span>
        </span>
        <select
          className={styles.select}
          data-testid="setting-web-links-open-in"
          value={webLinksOpenIn}
          onChange={(e) =>
            void setWebLinksOpenIn(e.target.value === 'default-browser' ? 'default-browser' : 'pomade')
          }
        >
          <option value="pomade">Pomade</option>
          <option value="default-browser">Default browser</option>
        </select>
      </div>
      <div className={styles.row}>
        <span className={styles.rowText}>
          <span className={styles.rowLabel}>Browser data</span>
          <span className={styles.hint}>
            Sign-ins, cookies, visited pages and site permissions, shared by all projects and kept on
            this Mac only.
          </span>
        </span>
        <button
          type="button"
          className={styles.btn}
          data-testid="setting-clear-browser-data"
          onClick={() => setClearingBrowserData(true)}
        >
          Clear browser data…
        </button>
      </div>
      {clearingBrowserData && <ClearBrowserData onClose={() => setClearingBrowserData(false)} />}
    </div>
  )
}
