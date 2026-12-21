// Pomade — E-054: "Site permissions…" in the browser bar's ⋯ menu: what the Owner has answered to the
// site in this tab, and the place to change an answer or to be asked again.

import { useEffect, useState } from 'react'

import { PERMISSION_LABEL, SITE_PERMISSIONS, type SiteAnswer, type SitePermission, type SitePermissions } from '@shared/page-questions'
import { DialogShell } from '../../components/DialogShell'
import dialog from '../../components/dialog.module.css'
import { useToast } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import styles from './PageQuestions.module.css'

export function SitePermissionsDialog({ pageId, onClose }: { pageId: number; onClose: () => void }): React.JSX.Element | null {
  const [now, setNow] = useState<SitePermissions | null>(null)
  const toast = useToast()

  useEffect(() => {
    void window.pomade.browser.sitePermissions(pageId).then((p) => (p ? setNow(p) : onClose()), onClose)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once, when it opens
  }, [pageId])

  if (!now) return null

  const change = async (permission: SitePermission, value: string): Promise<void> => {
    const answer: SiteAnswer | null = value === 'allow' || value === 'block' ? value : null
    try {
      setNow({ ...now, answers: await window.pomade.browser.setSitePermission(now.key, permission, answer) })
    } catch (err) {
      toast(cleanIpcError(err), 'error')
    }
  }

  const title = `Permissions of ${now.site}`
  return (
    <div
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <DialogShell
        testId="site-permissions"
        ariaLabel={title}
        title={title}
        footer={
          <button type="button" className={dialog.btnPrimary} data-testid="site-permissions-done" autoFocus onClick={onClose}>
            Done
          </button>
        }
      >
        {SITE_PERMISSIONS.map((permission) => (
          <label key={permission} className={styles.row}>
            {PERMISSION_LABEL[permission]}
            <select
              className={styles.select}
              data-testid={`site-permission-${permission}`}
              value={now.answers[permission] ?? 'ask'}
              onChange={(e) => void change(permission, e.target.value)}
            >
              <option value="ask">Ask</option>
              <option value="allow">Allow</option>
              <option value="block">Don’t allow</option>
            </select>
          </label>
        ))}
        <p className={styles.hint}>A camera or microphone in use stops when the page is reloaded.</p>
      </DialogShell>
    </div>
  )
}
