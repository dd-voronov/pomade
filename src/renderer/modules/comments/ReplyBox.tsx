// Pomade — T-389 (E-057): the field a reply is written in, inside the comment's card. The words live with
// the caller, so a closed panel does not lose them.

import { useEffect, useRef } from 'react'

import styles from './comments.module.css'

export function ReplyBox({
  n,
  text,
  onText,
  onAdd,
  onCancel
}: {
  n: number
  text: string
  onText: (text: string) => void
  /** The words, trimmed and not empty. */
  onAdd: (text: string) => void
  onCancel: () => void
}): React.JSX.Element {
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const field = fieldRef.current
    field?.focus({ preventScroll: true })
    field?.setSelectionRange(field.value.length, field.value.length)
    field?.closest('[role="listitem"]')?.scrollIntoView({ block: 'nearest' })
  }, [])
  const add = (): void => {
    const words = text.trim()
    if (words) onAdd(words)
    else onCancel()
  }
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <textarea
        ref={fieldRef}
        className={`${styles.field} ${styles.reply}`}
        rows={2}
        placeholder="Your reply"
        aria-label="Your reply"
        data-testid={`comment-reply-text-${n}`}
        value={text}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            add()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onCancel()
          }
        }}
      />
      <div className={styles.cardRow}>
        <button type="button" className={styles.plain} data-testid={`comment-reply-cancel-${n}`} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className={styles.plain} data-testid={`comment-reply-add-${n}`} onClick={add}>
          Add
        </button>
      </div>
    </div>
  )
}
