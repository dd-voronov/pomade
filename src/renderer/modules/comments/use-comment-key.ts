// Pomade — T-387 (E-057): Cmd+Shift+M, for the view on screen that takes comments.

import { useEffect, useRef } from 'react'

export function useCommentKey(on: boolean, act: () => void): void {
  const actRef = useRef(act)
  actRef.current = act
  useEffect(() => {
    if (!on) return
    const onKey = (e: KeyboardEvent): void => {
      const mod = navigator.platform.startsWith('Mac') ? e.metaKey : e.ctrlKey
      if (!mod || !e.shiftKey || e.altKey || e.code !== 'KeyM') return
      e.preventDefault()
      e.stopPropagation()
      actRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [on])
}
