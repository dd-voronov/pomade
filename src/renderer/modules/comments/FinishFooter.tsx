// Pomade — T-389 (E-057): the panel's end of a review, once every comment is resolved: "Finish review" and
// "Finish and close session". The main button is the one that fits the session (`ReviewEnd`).

import { Tooltip } from '../../components/Tooltip'
import styles from './comments.module.css'

export interface ReviewEnd {
  /** The review's session is open and is told. */
  told: boolean
  /** Its tab may be closed: `app` = an app started it, so it is not. */
  close: 'yes' | 'app'
  /** "Finish and close session" is the main button. */
  closeFirst: boolean
}

export function FinishFooter({
  end,
  busy,
  onFinish
}: {
  end: ReviewEnd
  /** Something is on its way to the session. */
  busy: boolean
  onFinish: (close: boolean) => void
}): React.JSX.Element {
  const closeFirst = end.told && end.close === 'yes' && end.closeFirst
  const finish = (
    <button
      key="finish"
      type="button"
      className={closeFirst ? styles.plain : styles.primary}
      data-testid="comments-finish"
      disabled={busy}
      onClick={() => onFinish(false)}
    >
      Finish review
    </button>
  )
  const close = end.told && (
    <Tooltip
      key="close"
      lines={end.close === 'app' ? ['An app started this session, so Pomade does not close it'] : ['Its tab closes 1 minute after its next answer']}
    >
      <button
        type="button"
        className={closeFirst ? styles.primary : styles.plain}
        data-testid="comments-finish-close"
        disabled={busy || end.close === 'app'}
        onClick={() => onFinish(true)}
      >
        Finish and close session
      </button>
    </Tooltip>
  )
  return (
    <div className={`${styles.footer} ${styles.finish}`} data-testid="comments-finish-footer">
      <p className={styles.finishText}>
        All comments are resolved.{!end.told && ' Their session is not open, so it is not told.'}
      </p>
      {closeFirst ? [close, finish] : [finish, close]}
    </div>
  )
}
