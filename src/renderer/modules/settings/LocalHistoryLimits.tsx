// Pomade T-234 — the limits rows of Settings ▸ General ▸ Local history: the size caps
// of texts and of pictures (lowering one previews what goes and asks first) and Delete versions now — one group, Local
// versions or Discarded, kept longer than a chosen age, previewed live and confirmed. The preview's
// own `before` goes to the purge, so exactly what it counted is deleted.

import { useCallback, useEffect, useState } from 'react'

import {
  LOCAL_HISTORY_CAP_CHOICES_MB,
  MAX_FILE_BYTES,
  capLabel,
  formatBytes,
  removalLabel,
  type PurgeGroup,
  type PurgePreview,
  type RemovalSize,
  type VersionKind
} from '@shared/local-history'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { useToast } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { useGitOpsStore } from '../git/ops/git-ops-store'
import styles from './SettingsModal.module.css'

/** The ages Delete versions now offers, in days; 0 = any age. Versions live 7 days. */
const PURGE_AGES = [0, 1, 2, 3, 4, 5, 6]

/** Document history's names for the two groups (GLOSSARY). */
const GROUP_NAME: Record<PurgeGroup, string> = { local: 'Local versions', discarded: 'Discarded' }

function ageLabel(days: number): string {
  if (days === 0) return 'Any age'
  return days === 1 ? '1 day' : `${days} days`
}

/** `Local versions older than 2 days` / `all Local versions`. */
function scopeLabel(group: PurgeGroup, days: number): string {
  return days === 0 ? `all ${GROUP_NAME[group]}` : `${GROUP_NAME[group]} older than ${ageLabel(days)}`
}

type Pending =
  | { kind: 'cap'; of: VersionKind; capMb: number; size: RemovalSize }
  | { kind: 'purge'; preview: PurgePreview; days: number }

const CAP_ROWS: { of: VersionKind; label: string; hint: string; versions: string; testId: string }[] = [
  {
    of: 'text',
    label: 'Space for local versions',
    hint: 'When local versions take more, the oldest go first.',
    versions: 'local versions',
    testId: 'lh'
  },
  {
    of: 'pictures',
    label: 'Space for local versions of pictures',
    hint: `Counted apart from the other versions. A picture over ${capLabel(MAX_FILE_BYTES.pictures / 1024 / 1024)} gets no versions.`,
    versions: 'local versions of pictures',
    testId: 'lh-pictures'
  }
]

/** The caps to choose from; a value outside the list (a hand edit) is one more. */
const choicesWith = (capMb: number): readonly number[] =>
  LOCAL_HISTORY_CAP_CHOICES_MB.includes(capMb)
    ? LOCAL_HISTORY_CAP_CHOICES_MB
    : [...LOCAL_HISTORY_CAP_CHOICES_MB, capMb].sort((a, b) => a - b)

export function LocalHistoryLimits(): React.JSX.Element {
  const textCap = useAppSettingsStore((s) => s.localHistoryCapMb)
  const setTextCap = useAppSettingsStore((s) => s.setLocalHistoryCapMb)
  const picturesCap = useAppSettingsStore((s) => s.localHistoryPicturesCapMb)
  const setPicturesCap = useAppSettingsStore((s) => s.setLocalHistoryPicturesCapMb)
  const draftsNonce = useGitOpsStore((s) => s.draftsNonce)
  const toast = useToast()
  const [group, setGroup] = useState<PurgeGroup>('local')
  const [days, setDays] = useState(0)
  const [usage, setUsage] = useState<Record<VersionKind, number> | null>(null)
  const [preview, setPreview] = useState<PurgePreview | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [changes, setChanges] = useState(0)

  // A version kept or removed anywhere (or a discard) re-asks the numbers, at most every 300 ms.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = window.pomade.localHistory.onChanged(() => {
      timer ??= setTimeout(() => {
        timer = null
        setChanges((n) => n + 1)
      }, 300)
    })
    return () => {
      off()
      if (timer) clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void window.pomade.localHistory.used().then(
      (used) => {
        if (!cancelled) setUsage(used)
      },
      () => {
        if (!cancelled) setUsage(null)
      }
    )
    void window.pomade.localHistory.previewPurge(group, days).then(
      (p) => {
        if (!cancelled) setPreview(p)
      },
      () => {
        if (!cancelled) setPreview(null)
      }
    )
    return () => {
      cancelled = true
    }
  }, [group, days, changes, draftsNonce, textCap, picturesCap])

  const pickCap = useCallback(
    async (of: VersionKind, next: number): Promise<void> => {
      const set = of === 'text' ? setTextCap : setPicturesCap
      if (next >= (of === 'text' ? textCap : picturesCap)) return set(next)
      try {
        const size = await window.pomade.localHistory.previewCap(of, next)
        if (size.versions === 0) await set(next)
        else setPending({ kind: 'cap', of, capMb: next, size })
      } catch (err) {
        toast(`Could not change the space: ${cleanIpcError(err)}`, 'error')
      }
    },
    [textCap, setTextCap, picturesCap, setPicturesCap, toast]
  )

  const askPurge = async (): Promise<void> => {
    try {
      const fresh = await window.pomade.localHistory.previewPurge(group, days)
      setPreview(fresh)
      if (fresh.versions > 0) setPending({ kind: 'purge', preview: fresh, days })
    } catch (err) {
      toast(`Could not count the versions: ${cleanIpcError(err)}`, 'error')
    }
  }

  const runPurge = (p: PurgePreview): void => {
    window.pomade.localHistory.purge(p.group, p.before).then(
      (gone) => {
        toast(`Deleted ${removalLabel(gone)}.`)
        // Document history and the Git panel's Discarded section read the drafts again.
        if (p.group === 'discarded') useGitOpsStore.setState((s) => ({ draftsNonce: s.draftsNonce + 1 }))
        setChanges((n) => n + 1)
      },
      (err: unknown) => toast(`Could not delete the versions: ${cleanIpcError(err)}`, 'error')
    )
  }

  const caps: Record<VersionKind, number> = { text: textCap, pictures: picturesCap }
  const nothing = !preview || preview.versions === 0

  return (
    <>
      {CAP_ROWS.map(({ of, label, hint, testId }, i) => (
        <div key={of} className={`${styles.row} ${i === 0 ? styles.rowAfterList : ''}`}>
          <span className={styles.rowText}>
            <span className={styles.rowLabel}>{label}</span>
            <span className={styles.hint} data-testid={`${testId}-usage`}>
              {hint}
              {usage ? ` Now: ${formatBytes(usage[of])}.` : ''}
            </span>
          </span>
          <select
            className={styles.select}
            data-testid={`setting-${testId}-cap`}
            aria-label={label}
            value={caps[of]}
            onChange={(e) => void pickCap(of, Number(e.target.value))}
          >
            {choicesWith(caps[of]).map((mb) => (
              <option key={mb} value={mb}>
                {capLabel(mb)}
              </option>
            ))}
          </select>
        </div>
      ))}

      <p className={`${styles.rowLabel} ${styles.listLabel}`}>Delete versions now</p>
      <div className={styles.row}>
        <span className={styles.rowText}>
          <span className={styles.rowLabel}>Group</span>
          <span className={styles.hint}>
            Local versions: files as they changed. Discarded: unsaved text you closed, and changes
            discarded in the Git panel, with the copies of pictures, other binary files and large files.
          </span>
        </span>
        <select
          className={styles.select}
          data-testid="lh-purge-group"
          value={group}
          onChange={(e) => setGroup(e.target.value === 'discarded' ? 'discarded' : 'local')}
        >
          <option value="local">{GROUP_NAME.local}</option>
          <option value="discarded">{GROUP_NAME.discarded}</option>
        </select>
      </div>
      <div className={styles.row}>
        <span className={styles.rowText}>
          <span className={styles.rowLabel}>Older than</span>
        </span>
        <select
          className={styles.select}
          data-testid="lh-purge-age"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          {PURGE_AGES.map((d) => (
            <option key={d} value={d}>
              {ageLabel(d)}
            </option>
          ))}
        </select>
      </div>
      <div className={styles.row}>
        <span className={styles.rowText}>
          <span className={styles.rowLabel} data-testid="lh-purge-preview">
            {nothing ? 'Nothing to delete' : removalLabel(preview)}
          </span>
          <span className={styles.hint}>
            {scopeLabel(group, days).replace(/^./, (c) => c.toUpperCase())}, in this workspace.
          </span>
        </span>
        <button
          type="button"
          className={`${styles.btn} ${styles.rowAction}`}
          data-testid="lh-purge"
          disabled={nothing}
          onClick={() => void askPurge()}
        >
          Delete…
        </button>
      </div>

      {pending?.kind === 'cap' && (
        <ConfirmDialog
          title={`Lower the space${pending.of === 'pictures' ? ' for pictures' : ''} to ${capLabel(pending.capMb)}?`}
          message={`${removalLabel(pending.size)} will be deleted now — the oldest ${CAP_ROWS.find((r) => r.of === pending.of)?.versions}, until the rest fit in ${capLabel(pending.capMb)}. This can’t be undone.`}
          confirmLabel="Lower and delete"
          onConfirm={() => void (pending.of === 'text' ? setTextCap : setPicturesCap)(pending.capMb)}
          onClose={() => setPending(null)}
        />
      )}
      {pending?.kind === 'purge' && (
        <ConfirmDialog
          title={`Delete ${pending.preview.group === 'local' ? 'local' : 'discarded'} versions?`}
          message={`${removalLabel(pending.preview)} will be deleted: ${scopeLabel(pending.preview.group, pending.days)}, in this workspace. This can’t be undone.`}
          onConfirm={() => runPurge(pending.preview)}
          onClose={() => setPending(null)}
        />
      )}
    </>
  )
}
