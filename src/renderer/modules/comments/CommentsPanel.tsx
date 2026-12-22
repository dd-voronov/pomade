// Pomade — T-387 (E-057): the Comments panel, in the place and width of Document history: the review's
// comments ("Not sent yet", "Sent"), the overall note, the session and Send. Everything comes as props, so
// it serves any view a review belongs to: a document, a page.

import { useEffect, useLayoutEffect, useRef } from 'react'

import { isUnsent, openComments, unsentComments, type DocComment, type Review } from '@shared/doc-comments'
import { Tooltip } from '../../components/Tooltip'
import styles from './comments.module.css'
import { SessionPicker, type SessionOption } from './SessionPicker'

function sendLabel(count: number): string {
  if (count === 0) return 'Send note'
  return count === 1 ? 'Send 1 comment' : `Send ${count} comments`
}

function Card({
  comment,
  active,
  editable,
  onActivate,
  onEdit,
  onDelete
}: {
  comment: DocComment
  active: boolean
  editable: boolean
  onActivate: () => void
  onEdit: (at: DOMRect) => void
  onDelete: () => void
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [active])
  return (
    <div
      ref={ref}
      className={styles.card}
      role="listitem"
      tabIndex={0}
      data-testid={`comment-card-${comment.n}`}
      data-active={active || undefined}
      onClick={onActivate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) onActivate()
      }}
    >
      <p className={styles.quote}>{comment.quote}</p>
      {comment.messages.map((m, i) => (
        <p key={i} className={styles.words}>
          {m.text}
        </p>
      ))}
      {editable && (
        <span className={styles.cardActions} onClick={(e) => e.stopPropagation()}>
          <Tooltip lines={['Edit']}>
            <button
              type="button"
              className={styles.closeBtn}
              aria-label="Edit comment"
              data-testid={`comment-edit-${comment.n}`}
              onClick={() => {
                if (ref.current) onEdit(ref.current.getBoundingClientRect())
              }}
            >
              ✎
            </button>
          </Tooltip>
          <Tooltip lines={['Delete']}>
            <button
              type="button"
              className={styles.closeBtn}
              aria-label="Delete comment"
              data-testid={`comment-delete-${comment.n}`}
              onClick={onDelete}
            >
              ×
            </button>
          </Tooltip>
        </span>
      )}
    </div>
  )
}

export interface CommentsPanelProps {
  review: Review
  /** The comment that stands out here and in the document. */
  active: number | null
  /** What to do when there are no comments yet. */
  emptyHint: string
  sessions: readonly SessionOption[]
  picked: SessionOption | null
  /** The comments go by themselves later: nothing can be changed or sent meanwhile. */
  waiting: boolean
  /** They are being sent. */
  sending: boolean
  onActivate: (n: number) => void
  /** `at`: where the comment's card is. */
  onEdit: (n: number, at: DOMRect) => void
  onDelete: (n: number) => void
  onNote: (note: string) => void
  onPick: (tabId: string) => void
  onSend: () => void
  onClose: () => void
}

export function CommentsPanel(props: CommentsPanelProps): React.JSX.Element {
  const { review, active, sessions, picked, waiting, sending } = props
  const noteRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const field = noteRef.current
    if (!field) return
    field.style.height = 'auto'
    // The border is not in scrollHeight.
    field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`
  }, [review.note, waiting])

  const unsent = unsentComments(review)
  const sent = openComments(review).filter((c) => !isUnsent(c))
  const nothing = unsent.length === 0 && !review.note.trim()

  const group = (title: string, testId: string, comments: DocComment[]): React.JSX.Element | null =>
    comments.length === 0 ? null : (
      <>
        <div className={styles.group}>{title}</div>
        <div role="list" aria-label={title} data-testid={testId}>
          {comments.map((c) => (
            <Card
              key={c.n}
              comment={c}
              active={c.n === active}
              editable={isUnsent(c) && !waiting && !sending}
              onActivate={() => props.onActivate(c.n)}
              onEdit={(at) => props.onEdit(c.n, at)}
              onDelete={() => props.onDelete(c.n)}
            />
          ))}
        </div>
      </>
    )

  return (
    <aside className={styles.panel} aria-label="Comments" data-testid="comments-panel">
      <div className={styles.header}>
        <span className={styles.headerTitle}>Comments</span>
        <Tooltip lines={['Close']}>
          <button type="button" className={styles.closeBtn} aria-label="Close comments" data-testid="comments-close" onClick={props.onClose}>
            ×
          </button>
        </Tooltip>
      </div>
      <div className={styles.list}>
        {group('Not sent yet', 'comments-unsent', unsent)}
        {group('Sent', 'comments-sent', sent)}
        {unsent.length + sent.length === 0 && (
          <div className={styles.empty} data-testid="comments-empty">
            {props.emptyHint}
          </div>
        )}
      </div>
      {!waiting && (
        <div className={styles.footer}>
          <textarea
            ref={noteRef}
            className={`${styles.field} ${styles.note}`}
            rows={2}
            placeholder="Overall note (optional)"
            aria-label="Overall note"
            data-testid="comments-note"
            readOnly={sending}
            value={review.note}
            onChange={(e) => props.onNote(e.target.value)}
          />
          <span className={styles.label}>Send to</span>
          <SessionPicker sessions={sessions} picked={picked} onPick={props.onPick} />
          <div className={styles.actions}>
            <Tooltip lines={['Choose a session first']} showIf={() => !nothing && !picked}>
              <button
                type="button"
                className={styles.primary}
                data-testid="comments-send"
                disabled={nothing || !picked || sending}
                onClick={props.onSend}
              >
                {sendLabel(unsent.length)}
              </button>
            </Tooltip>
          </div>
        </div>
      )}
    </aside>
  )
}
