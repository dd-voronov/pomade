// Pomade — T-387 (E-057): the strip above a document (or a page) with comments on their way: what the
// session does with them, why they did not go, and the way to it. The words are `stripView`'s.

import { useEffect, useState } from 'react'

import styles from './comments.module.css'
import type { StripView } from './delivery'

/** The strip while comment mode is on. */
export function ModeStrip({ onLeave }: { onLeave: () => void }): React.JSX.Element {
  return (
    <div className={styles.strip} role="status" data-testid="comment-mode-strip">
      <span className={styles.stripText}>Comment mode: click a block or drag an area.</span>
      <button type="button" className={styles.plain} data-testid="comment-mode-leave" onClick={onLeave}>
        Leave (Esc)
      </button>
    </div>
  )
}

/** The time left until `at`, in seconds, ticking. */
function TimeLeft({ at }: { at: number }): React.JSX.Element {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(tick)
  }, [])
  // `timer` is not read out at every change, unlike the strip around it.
  return (
    <span role="timer" data-testid="comments-time-left">
      {Math.max(0, Math.ceil((at - now) / 1000))} s
    </span>
  )
}

export function DeliveryStrip({
  view,
  onOpenSession,
  onDontSend,
  onDismiss,
  onKeepOpen
}: {
  view: StripView
  onOpenSession: () => void
  onDontSend: () => void
  onDismiss: () => void
  onKeepOpen: () => void
}): React.JSX.Element {
  return (
    <div className={styles.strip} role="status" data-testid="comments-strip" data-phase={view.phase} data-tone={view.tone}>
      <span className={styles.stripText}>
        {view.before}
        <span className={styles.stripTitle}>{view.title}</span>
        {view.after}
        {view.until !== null && (
          <>
            <TimeLeft at={view.until} />.
          </>
        )}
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
      {view.keep && (
        <button type="button" className={styles.plain} data-testid="comments-keep-open" onClick={onKeepOpen}>
          Keep open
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
