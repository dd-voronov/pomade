// Pomade — which overlay Escape closes. Every open Modal and ContextMenu is on one stack, the newest on
// top, and only the top one hears the key: a menu or a confirm over Settings closes alone.

import { useEffect, useRef } from 'react'

const open: symbol[] = []

/** Call `onEscape` on Escape while this overlay is the topmost one. `capture` listens in the capture
 *  phase, for a menu over an element that owns the keyboard. */
export function useTopmostEscape(onEscape: () => void, capture = false): void {
  const latest = useRef(onEscape)
  latest.current = onEscape
  useEffect(() => {
    const me = Symbol('overlay')
    open.push(me)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && open[open.length - 1] === me) latest.current()
    }
    window.addEventListener('keydown', onKey, capture)
    return () => {
      window.removeEventListener('keydown', onKey, capture)
      open.splice(open.indexOf(me), 1)
    }
  }, [capture])
}
