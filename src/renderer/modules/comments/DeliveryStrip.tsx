// Pomade — T-387 (E-057): the strip above a document (or a page) with comments on their way: what the
// session does with them, why they did not go, and the way to it. The words are `stripView`'s.

import styles from './comments.module.css'
import type { StripView } from './delivery'

export function DeliveryStrip({
  view,
  onOpenSession,
  onDontSend,
  onDismiss
}: {
  view: StripView
  onOpenSession: () => void
  onDontSend: () => void
  onDismiss: () => void
}): React.JSX.Element {
  return (
    <div className={styles.strip} role="status" data-testid="comments-strip" data-phase={view.phase} data-tone={view.tone}>
      <span className={styles.stripText}>
        {view.before}
        <span className={styles.stripTitle}>{view.title}</span>
        {view.after}
      </span>
      {view.open && (
        <button
          type="button"
          className={view.open === 'main' ? styles.primary : styles.plain}
          data-testid="comments-open-session"
          onClick={onOpenSession}
        >
          Open session
        </button>
      )}
      {view.cancel && (
        <button type="button" className={styles.plain} data-testid="comments-dont-send" onClick={onDontSend}>
          Don&apos;t send
        </button>
      )}
      {view.dismiss && (
        <button type="button" className={styles.plain} data-testid="comments-dismiss" onClick={onDismiss}>
          Dismiss
        </button>
      )}
    </div>
  )
}
