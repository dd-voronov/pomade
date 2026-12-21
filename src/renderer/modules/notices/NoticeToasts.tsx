// Pomade — E-032: notice toasts, drawn inside the shared toast host (`hooks/useToast.tsx`) with the
// toast's look. A toast shows the source, the title and the body. It leaves after NOTICE_TOAST_MS —
// not while the pointer is on it — and the notice stays in the Notices panel either way. The source
// line names the project the notice belongs to ("Hello · gamma"). A click never leaves the project in
// front (T-337): it runs the notice's action only when the notice is that project's and has one;
// any other notice — no action, another project's, the Workspace project's — shows the Notices panel
// there instead, where a click on its row switches to its project and runs the action. A burst from
// one source is one toast showing the newest notice, with "N more from <source>" (opens the Notices
// panel in the project in front); the bell-slash mutes the source. Any click dismisses the toast.

import { useEffect, useState } from 'react'

import { Tooltip } from '../../components/Tooltip'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { useSidePanelStore } from '../../stores/side-panel-store'
import { useWorkspaceStore } from '../../stores/workspace-store'

import { cleanIpcError } from '../../lib/ipc-errors'
import { useAppsStore } from '../../stores/apps-store'
import { useNoticesStore } from '../../stores/notices-store'
import { useToastStore } from '../../hooks/useToast'
import { NOTICE_TOAST_MS, NOTICES_PANEL_KEY, noticeActionLabel, projectLabel, toastRunsAction, type Notice, type NoticeToast } from './notice-model'
import { runNoticeAction } from './notice-actions'
import { CloseGlyph, MuteGlyph } from './notice-glyphs'
import { sourceName } from './source-name'
import styles from '../../hooks/useToast.module.css'

/** Show the Notices panel in the project in front (the column expanded). */
function showNoticesPanel(): void {
  useSidePanelStore.getState().select(useWorkspaceStore.getState().activeProjectId, NOTICES_PANEL_KEY)
  void useAppSettingsStore.getState().setFileTreeCollapsed(false)
}

/** A click on a notice's toast: its action when it runs in the project in front, else the panel. */
function openFromToast(notice: Notice): void {
  if (toastRunsAction(notice, useWorkspaceStore.getState().activeProjectId)) void openNotice(notice)
  else showNoticesPanel()
}

/** Run a notice's action (it is read now); a click that cannot run says why. */
export async function openNotice(notice: Notice): Promise<void> {
  useNoticesStore.getState().markRead(notice.id)
  try {
    const res = await runNoticeAction(notice)
    if (!res.ok) useToastStore.getState().push(res.error.message, 'error')
  } catch (err) {
    useToastStore.getState().push(cleanIpcError(err), 'error')
  }
}

function NoticeToastView({ toast }: { toast: NoticeToast }): React.JSX.Element | null {
  const notice = useNoticesStore((s) => s.notices.find((n) => n.id === toast.noticeId))
  const apps = useAppsStore((s) => s.apps)
  const projects = useWorkspaceStore((s) => s.projects)
  const dismiss = useNoticesStore((s) => s.dismissToast)
  const mute = useNoticesStore((s) => s.mute)
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    if (hovered) return
    const timer = setTimeout(() => dismiss(toast.id), NOTICE_TOAST_MS)
    return () => clearTimeout(timer)
  }, [hovered, toast.id, toast.seq, dismiss])

  if (!notice) return null
  const name = sourceName(notice.source, apps)
  const project = projectLabel(notice.projectId, projects)
  return (
    <div
      className={`${styles.toast} ${styles.notice}`}
      data-testid="notice-toast"
      data-source={notice.source}
      data-actionable={notice.action ? true : undefined}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        className={styles.noticeMain}
        data-testid="notice-toast-open"
        onClick={() => {
          dismiss(toast.id)
          openFromToast(notice)
        }}
      >
        <span className={styles.noticeHead}>
          <span className={styles.noticeSource} data-testid="notice-toast-source">
            {name}
          </span>
          {project !== null && (
            <span className={styles.noticeProject} data-testid="notice-toast-project">
              {project}
            </span>
          )}
        </span>
        <span className={styles.noticeTitle} data-testid="notice-toast-title">
          {notice.title}
        </span>
        {notice.body && (
          <span className={styles.noticeBody} data-testid="notice-toast-body">
            {notice.body}
          </span>
        )}
        {noticeActionLabel(notice.action) !== null && (
          <span className={styles.noticeActionLabel} data-testid="notice-toast-action">
            {noticeActionLabel(notice.action)}
          </span>
        )}
      </button>
      {toast.earlier.length > 0 && (
        <button
          type="button"
          className={styles.noticeMore}
          data-testid="notice-toast-more"
          onClick={() => {
            dismiss(toast.id)
            showNoticesPanel()
          }}
        >
          {toast.earlier.length} more from {name}
        </button>
      )}
      <span className={styles.noticeActions}>
        <Tooltip lines={[`Mute notices from ${name}`, 'They still go to the Notices panel']}>
          <button
            type="button"
            className={styles.noticeIconBtn}
            aria-label={`Mute notices from ${name}`}
            data-testid="notice-toast-mute"
            onClick={() => mute(notice.source)}
          >
            <MuteGlyph />
          </button>
        </Tooltip>
        <button
          type="button"
          className={styles.noticeIconBtn}
          aria-label="Dismiss"
          data-testid="notice-toast-dismiss"
          onClick={() => dismiss(toast.id)}
        >
          <CloseGlyph />
        </button>
      </span>
    </div>
  )
}

export function NoticeToasts(): React.JSX.Element {
  const toasts = useNoticesStore((s) => s.toasts)
  return (
    <>
      {toasts.map((t) => (
        <NoticeToastView key={t.id} toast={t} />
      ))}
    </>
  )
}
