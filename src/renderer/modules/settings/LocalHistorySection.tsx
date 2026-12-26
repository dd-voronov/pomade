// Pomade T-274 — Settings ▸ Local history: which files keep versions (two extension lists), then the
// size caps of texts and of pictures and Delete versions now (T-234, LocalHistoryLimits).

import { normalizeExtension } from '@shared/local-history'
import { DEFAULT_LOCAL_HISTORY_ALWAYS, DEFAULT_LOCAL_HISTORY_NEVER } from '@shared/types'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { LocalHistoryLimits } from './LocalHistoryLimits'
import { NameListEditor } from './NameListEditor'
import styles from './SettingsModal.module.css'

export function LocalHistorySection(): React.JSX.Element {
  const localHistoryAlways = useAppSettingsStore((s) => s.localHistoryAlways)
  const setLocalHistoryAlways = useAppSettingsStore((s) => s.setLocalHistoryAlways)
  const localHistoryNever = useAppSettingsStore((s) => s.localHistoryNever)
  const setLocalHistoryNever = useAppSettingsStore((s) => s.setLocalHistoryNever)

  return (
    <div data-testid="settings-local-history">
      <p className={styles.hint}>
        Pomade keeps a version each time a project text file or picture changes, for 7 days. Open documents,
        your saves in Pomade and files in the first list keep every change. Any other file that
        keeps changing — more than 12 times within an hour — gets no versions until it has been
        quiet for an hour; files in the second list never get versions.
      </p>
      <p className={`${styles.rowLabel} ${styles.listLabel}`}>Always keep every change for</p>
      <NameListEditor
        testIdPrefix="lh-always"
        items={localHistoryAlways}
        defaults={DEFAULT_LOCAL_HISTORY_ALWAYS}
        onChange={(v) => void setLocalHistoryAlways(v)}
        emptyText="No extensions — only open documents and saves keep every change."
        placeholder="extension, e.g. .md"
        removeLabel={(ext) => `Stop keeping every change for ${ext}`}
        normalize={normalizeExtension}
      />
      <p className={`${styles.rowLabel} ${styles.listLabel}`}>Never keep versions of</p>
      <NameListEditor
        testIdPrefix="lh-never"
        items={localHistoryNever}
        defaults={DEFAULT_LOCAL_HISTORY_NEVER}
        onChange={(v) => void setLocalHistoryNever(v)}
        emptyText="No extensions — every text file can get versions."
        placeholder="extension, e.g. .log"
        removeLabel={(ext) => `Keep versions of ${ext} again`}
        normalize={normalizeExtension}
      />
      <LocalHistoryLimits />
    </div>
  )
}
