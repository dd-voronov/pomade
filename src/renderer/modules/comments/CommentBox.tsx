// Pomade — T-387 (E-057): the "Comment" button beside a selection, and the box a comment is written or
// edited in. Both take the spot they belong to and know nothing of the document behind it.

import { useEffect, useRef, useState } from 'react'

import { Popover } from '../../components/Popover'
import styles from './comments.module.css'
import { useBeside, type Spot } from './use-beside'

export function CommentButton({ spot, onClick }: { spot: Spot; onClick: () => void }): React.JSX.Element {
  const { ref, style } = useBeside<HTMLButtonElement>(spot)
  return (
    <button
      ref={ref}
      type="button"
      className={styles.commentBtn}
      style={style}
      data-testid="comment-selection"
      // The press keeps the selection and the focus in the document.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      Comment
    </button>
  )
}

export function CommentBox({
  spot,
  initial = null,
  onDone,
  onCancel
}: {
  spot: Spot
  /** The words of a comment being edited; null = a new comment. */
  initial?: string | null
  /** The words, trimmed and not empty. */
  onDone: (text: string) => void
  onCancel: () => void
}): React.JSX.Element {
  const { ref, style } = useBeside<HTMLDivElement>(spot)
  const [text, setText] = useState(initial ?? '')
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const field = fieldRef.current
    field?.focus({ preventScroll: true })
    field?.setSelectionRange(field.value.length, field.value.length)
  }, [])
  const done = (): void => {
    const words = text.trim()
    if (words) onDone(words)
    else onCancel()
  }
  return (
    <Popover
      // A press outside never loses written words.
      onDismiss={() => (text.trim() === (initial ?? '').trim() ? onCancel() : fieldRef.current?.focus())}
      style={style}
      ariaLabel={initial === null ? 'New comment' : 'Edit comment'}
      testId="comment-box"
      scrimTestId="comment-box-scrim"
      panelClassName={styles.box}
      panelRef={ref}
    >
      <textarea
        ref={fieldRef}
        className={styles.field}
        rows={3}
        placeholder="Your comment"
        aria-label="Your comment"
        data-testid="comment-text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            done()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onCancel()
          }
        }}
      />
      <div className={styles.boxRow}>
        <span className={styles.boxHint}>Enter {initial === null ? 'adds' : 'saves'} · Shift+Enter new line</span>
        <button type="button" className={styles.plain} data-testid="comment-cancel" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className={styles.primary} data-testid="comment-add" onClick={done}>
          {initial === null ? 'Add' : 'Save'}
        </button>
      </div>
    </Popover>
  )
}
