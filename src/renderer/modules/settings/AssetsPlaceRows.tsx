// Pomade — E-060: Settings ▸ General ▸ Editor: where a file pasted or dropped into a markdown document is saved.

import { ASSETS_SUBFOLDER, type AssetsPlace } from '@shared/assets'
import { useToast } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import styles from './SettingsModal.module.css'

const PLACES: { place: AssetsPlace; label: string }[] = [
  { place: 'document', label: 'Beside the document' },
  { place: 'subfolder', label: `In an “${ASSETS_SUBFOLDER}” folder next to the document` },
  { place: 'folder', label: 'In one folder' }
]

export function AssetsPlaceRows(): React.JSX.Element {
  const place = useAppSettingsStore((s) => s.assetsPlace)
  const folder = useAppSettingsStore((s) => s.assetsFolder)
  const setAssets = useAppSettingsStore((s) => s.setAssets)
  const toast = useToast()

  /** Pick the one folder and use it; a cancelled picker changes nothing. */
  const choose = async (): Promise<void> => {
    try {
      const picked = await window.pomade.fs.pickAssetsFolder()
      if (picked !== null) await setAssets({ assetsPlace: 'folder', assetsFolder: picked })
    } catch (err) {
      toast(cleanIpcError(err), 'error')
    }
  }

  return (
    <>
      <div className={styles.row}>
        <span className={styles.rowText}>
          <span className={styles.rowLabel}>Save files added to documents</span>
          <span className={styles.hint}>
            Where a picture or another file you paste or drop into a markdown document is saved. A file that is
            already in the workspace stays where it is and is only linked.
          </span>
        </span>
        <select
          className={styles.select}
          data-testid="setting-assets-place"
          value={place}
          onChange={(e) => {
            const next = PLACES.find((p) => p.place === e.target.value)?.place
            if (next === 'folder' && folder === '') void choose()
            else if (next) void setAssets({ assetsPlace: next })
          }}
        >
          {PLACES.map((p) => (
            <option key={p.place} value={p.place}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      {place === 'folder' && (
        <div className={styles.row}>
          <span className={styles.rowText}>
            <span className={styles.rowLabel}>Folder for these files</span>
            <span className={styles.wsPath} data-testid="setting-assets-folder">
              {folder === '.' ? 'The workspace folder' : folder || '(none)'}
            </span>
          </span>
          <button
            type="button"
            className={`${styles.btn} ${styles.rowAction}`}
            data-testid="setting-assets-folder-choose"
            onClick={() => void choose()}
          >
            Choose…
          </button>
        </div>
      )}
    </>
  )
}
