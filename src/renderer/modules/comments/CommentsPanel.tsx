// Pomade — T-387 (E-057): the Comments panel, in the place and width of Document history: the review's
// comments ("Not sent yet", "Sent", "Resolved"), the overall note, the session and Send. Everything comes as props, so
// it serves any view a review belongs to: a document, a page.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { isFinishable, isUnsent, openComments, pickedName, unsentComments, wasSent, type DocComment, type Review } from '@shared/doc-comments'
import { Tooltip } from '../../components/Tooltip'
import styles from './comments.module.css'
import { FinishFooter } from './FinishFooter'
import { ReplyBox } from './ReplyBox'
import { SessionPicker, type SessionPickerProps } from './SessionPicker'
import type { ReviewRounds } from './use-rounds'

function sendLabel(count: number): string {
  if (count === 0) return 'Send note'
  return count === 1 ? 'Send 1 comment' : `Send ${count} comments`
}

/** Why the comment has no mark in the document. */
function lostNote({ picked }: DocComment): string {
  if (picked?.kind === 'block') return 'This block is not found on the page any more'
  if (picked) return 'No outline: the page has loaded again since'
  return 'This text has changed since you sent it'
}

function Card({
  comment,
  active,
  rounds,
  onActivate,
  onEdit,
  onDelete
}: {
  comment: DocComment
  active: boolean
  rounds: ReviewRounds
  onActivate: () => void
  onEdit: (at: DOMRect) => void
  onDelete: () => void
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const { n } = comment
  const sent = wasSent(comment)
  const taken = rounds.taken.get(n) ?? 0
  const replied = comment.messages.length > taken && isUnsent(comment)
  const reply = rounds.reply?.n === n ? rounds.reply.text : null
  return (
    <div
      ref={ref}
      className={styles.card}
      role="listitem"
      tabIndex={0}
      data-testid={`comment-card-${comment.n}`}
      data-active={active || undefined}
      data-resolved={comment.resolved || undefined}
      onClick={onActivate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) onActivate()
      }}
    >
      {comment.picked ? (
        <p className={styles.quote} data-testid={`comment-picked-${n}`}>
          {comment.picked.kind === 'area' ? '▭' : '▣'} {pickedName(comment.picked)}
        </p>
      ) : (
        <p className={styles.quote}>{comment.quote}</p>
      )}
      {!comment.resolved && rounds.changed.has(n) && (
        <p className={styles.changed} data-testid={`comment-changed-${n}`}>
          {lostNote(comment)}
        </p>
      )}
      {comment.messages.map((m, i) => (
        <p key={i} className={styles.words}>
          {m.text} {sent && m.sentAt === null && <span className={styles.unsent}>not sent yet</span>}
        </p>
      ))}
      {reply !== null && (
        <ReplyBox
          n={n}
          text={reply}
          onText={(text) => rounds.onReply({ n, text })}
          onAdd={(text) => rounds.onAddReply(n, text)}
          onCancel={() => rounds.onReply(null)}
        />
      )}
      {sent && reply === null && (
        <div className={styles.cardRow} onClick={(e) => e.stopPropagation()}>
          {comment.resolved ? (
            <button type="button" className={styles.link} data-testid={`comment-reopen-${n}`} onClick={() => rounds.onReopen(n)}>
              Open again
            </button>
          ) : (
            <>
              {replied ? (
                <button type="button" className={styles.link} data-testid={`comment-unreply-${n}`} onClick={() => rounds.onRemoveReply(n)}>
                  Remove reply
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.plain}
                  data-testid={`comment-reply-${n}`}
                  onClick={() => rounds.onReply({ n, text: '' })}
                >
                  Reply
                </button>
              )}
              {taken === 0 && (
                <button type="button" className={styles.plain} data-testid={`comment-resolve-${n}`} onClick={() => rounds.onResolve(n)}>
                  Resolve
                </button>
              )}
            </>
          )}
        </div>
      )}
      {!sent && taken === 0 && (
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
  /** The session the comments go to. */
  picker: SessionPickerProps
  /** Replies, resolved comments and the end of the review (`useRounds`). */
  rounds: ReviewRounds
  /** The comments go by themselves later, or the session is about to close: nothing else is sent meanwhile. */
  waiting: boolean
  /** They are being sent. */
  sending: boolean
  onActivate: (n: number) => void
  /** `at`: where the comment's card is. */
  onEdit: (n: number, at: DOMRect) => void
  onDelete: (n: number) => void
  onNote: (note: string) => void
  onSend: () => void
  onClose: () => void
}

export function CommentsPanel(props: CommentsPanelProps): React.JSX.Element {
  const { review, active, picker, rounds, waiting, sending } = props
  const noAgent = picker.target.kind === 'new' && picker.target.agentId === null
  const noteRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const field = noteRef.current
    if (!field) return
    field.style.height = 'auto'
    // The border is not in scrollHeight.
    field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`
  }, [review.note, waiting])

  const [showResolved, setShowResolved] = useState(false)
  // Emptied while the cursor is in it, the note keeps its field.
  const [noteFocused, setNoteFocused] = useState(false)
  const finishing = isFinishable(review) && !noteFocused

  const unsent = unsentComments(review)
  const sent = openComments(review).filter((c) => !isUnsent(c))
  const resolved = review.comments.filter((c) => c.resolved)
  const nothing = unsent.length === 0 && !review.note.trim()

  const cards = (title: string, testId: string, comments: DocComment[]): React.JSX.Element => (
    <div role="list" aria-label={title} data-testid={testId}>
      {comments.map((c) => (
        <Card
          key={c.n}
          comment={c}
          active={c.n === active}
          rounds={rounds}
          onActivate={() => props.onActivate(c.n)}
          onEdit={(at) => props.onEdit(c.n, at)}
          onDelete={() => props.onDelete(c.n)}
        />
      ))}
    </div>
  )
  const group = (title: string, testId: string, comments: DocComment[]): React.JSX.Element | null =>
    comments.length === 0 ? null : (
      <>
        <div className={styles.group}>{title}</div>
        {cards(title, testId, comments)}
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
        {resolved.length > 0 && (
          <>
            <div className={styles.group} data-testid="comments-resolved-count">
              Resolved {resolved.length}
              <button
                type="button"
                className={styles.link}
                data-testid="comments-resolved-toggle"
                aria-expanded={showResolved}
                onClick={() => setShowResolved(!showResolved)}
              >
                {showResolved ? 'Hide' : 'Show'}
              </button>
            </div>
            {showResolved && cards('Resolved', 'comments-resolved', resolved)}
          </>
        )}
        {review.comments.length === 0 && (
          <div className={styles.empty} data-testid="comments-empty">
            {props.emptyHint}
          </div>
        )}
      </div>
      {!waiting && finishing && <FinishFooter end={rounds.end} busy={sending} onFinish={rounds.onFinish} />}
      {!waiting && !finishing && (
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
            onFocus={() => setNoteFocused(true)}
            onBlur={() => setNoteFocused(false)}
          />
          <span className={styles.label}>Send to</span>
          <SessionPicker {...picker} />
          <div className={styles.actions}>
            <Tooltip lines={['This project has no agents to start']} showIf={() => !nothing && noAgent}>
              <button
                type="button"
                className={styles.primary}
                data-testid="comments-send"
                disabled={nothing || noAgent || sending}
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
