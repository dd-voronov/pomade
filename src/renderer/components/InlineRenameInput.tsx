// Pomade (T-179) — the shared inline-rename `<input>`: TabStrip's tab rename, the file tree's
// mount-header rename and its row rename share one single-shot Enter/blur guard (closing the input
// fires `onBlur` right after Enter/Escape already handled it — this makes the commit/cancel
// idempotent per rename session). Purely behavioral: callers own the className/data-testid/
// placeholder so every call site keeps its exact styling and observables.

import { useLayoutEffect, useRef } from 'react'

export interface InlineRenameInputProps {
  value: string
  onChange: (value: string) => void
  /** Fires once per rename session, on Enter (and on blur when `blur` is 'commit'). Return (or
   *  resolve to) `'retry'` to keep the session open and re-arm the guard — a caller whose commit
   *  can fail (an on-disk rename) keeps the input mounted and focused so the user can correct it;
   *  every other caller just returns nothing and the parent clears its own rename state. */
  onCommit: () => void | 'retry' | Promise<void | 'retry'>
  /** Fires once per rename session, on Escape (and on blur when `blur` is 'cancel'). */
  onCancel: () => void
  /** What a click away does: 'commit' (default) or 'cancel'. With 'cancel', a blur caused by the
   *  window itself losing focus keeps the session: the input gets focus back with the window. */
  blur?: 'commit' | 'cancel'
  /** The text range selected when the input mounts; the browser default when absent. */
  initialSelection?: readonly [number, number]
  /** Marks the value invalid (`aria-invalid`), for a caller that shows a validation error. */
  invalid?: boolean
  className: string
  testId: string
  placeholder?: string
}

export function InlineRenameInput({
  value,
  onChange,
  onCommit,
  onCancel,
  blur = 'commit',
  initialSelection,
  invalid,
  className,
  testId,
  placeholder
}: InlineRenameInputProps): React.JSX.Element {
  // Fresh per rename session: this component mounts only while its caller's rename state is set,
  // so a new session always starts with a fresh (false) guard — no external reset needed.
  const handledRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)

  // Once per mount: the selection belongs to the session's start, not to later renders.
  const selectionRef = useRef(initialSelection)
  useLayoutEffect(() => {
    const range = selectionRef.current
    const input = inputRef.current
    if (!range || !input) return
    input.setSelectionRange(range[0], range[1])
    // A name wider than the input shows from its start, not scrolled to the selection's end.
    input.scrollLeft = 0
  }, [])

  const finish = (commit: boolean): void => {
    if (handledRef.current) return
    handledRef.current = true
    if (!commit) {
      onCancel()
      return
    }
    const outcome = onCommit()
    if (outcome && typeof (outcome as Promise<unknown>).then === 'function') {
      void (outcome as Promise<void | 'retry'>).then((o) => {
        if (o === 'retry') handledRef.current = false
      })
    } else if (outcome === 'retry') {
      handledRef.current = false
    }
  }

  return (
    <input
      ref={inputRef}
      className={className}
      data-testid={testId}
      autoFocus
      aria-invalid={invalid ? true : undefined}
      value={value}
      placeholder={placeholder}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => {
        if (blur === 'commit') finish(true)
        else if (document.hasFocus()) finish(false)
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(true)
        if (e.key === 'Escape') finish(false)
      }}
    />
  )
}
