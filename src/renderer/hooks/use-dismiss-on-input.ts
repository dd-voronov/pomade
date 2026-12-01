// Pomade — close a transient surface (a popover, a note at a control) on the user's next input.

import { useEffect, useRef } from 'react'

/** Close on the next mousedown, keydown or wheel outside `inside` (capture phase, so the event
 *  still reaches the editor: a click elsewhere places the caret, a key types). Esc is consumed and
 *  calls `onEscape` (default: `onDismiss`). */
export function useDismissOnInput(
  onDismiss: () => void,
  inside?: React.RefObject<HTMLElement | null>,
  onEscape?: () => void
): void {
  const onDismissRef = useRef(onDismiss)
  onDismissRef.current = onDismiss
  const onEscapeRef = useRef(onEscape)
  onEscapeRef.current = onEscape
  useEffect(() => {
    const within = (e: Event): boolean =>
      !!inside?.current && e.target instanceof Node && inside.current.contains(e.target)
    const onPointer = (e: Event): void => {
      if (!within(e)) onDismissRef.current()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        ;(onEscapeRef.current ?? onDismissRef.current)()
        return
      }
      if (!within(e)) onDismissRef.current()
    }
    window.addEventListener('mousedown', onPointer, true)
    window.addEventListener('wheel', onPointer, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onPointer, true)
      window.removeEventListener('wheel', onPointer, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [inside])
}
