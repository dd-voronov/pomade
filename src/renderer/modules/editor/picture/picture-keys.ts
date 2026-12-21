// Pomade — E-055: the keyboard of the picture on screen. A picture has the keys while nothing else does:
// focus is on it, on its header, or on nothing. Its caller names the element focus may be in.
//
// Zoom comes from the application menu's items, which main hands to the picture that said it has the
// keys (`pictures.takeZoom`); Left, Right and Cmd+C are read here. Of several pictures the one that
// appeared last has them — a popup over a picture's tab.

import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react'

import type { ZoomStep } from '@shared/browser'

export interface PictureKeys {
  zoom: (step: ZoomStep) => void
  /** Left (-1) and Right (1). */
  step?: (by: 1 | -1) => void
  copy: () => void
}

interface Listener {
  root: RefObject<HTMLElement | null>
  keys: MutableRefObject<PictureKeys>
}

const shown: Listener[] = []
let told = false
let stop: (() => void) | null = null

/** The picture that has the keys now. */
function holder(): Listener | null {
  const at = document.activeElement
  if (at === null || at === document.body) return shown.at(-1) ?? null
  return [...shown].reverse().find((l) => l.root.current?.contains(at)) ?? null
}

function tell(): void {
  const on = holder() !== null
  if (on === told) return
  told = on
  void window.pomade.pictures.takeZoom(on)
}

/** A menu or a dialog is open over the picture. */
function covered({ root }: Listener): boolean {
  return [...document.querySelectorAll('[role="dialog"], [role="menu"]')].some(
    (el) => el.getClientRects().length > 0 && !el.contains(root.current)
  )
}

/** Text is selected for Cmd+C to copy. A selection left elsewhere does not count while focus is on the
 *  picture: the popup opens over a document that keeps its own. */
function textSelected({ root }: Listener): boolean {
  const selection = document.getSelection()
  if (!selection || selection.isCollapsed) return false
  return !root.current?.contains(document.activeElement) || root.current.contains(selection.anchorNode)
}

function onKeyDown(e: KeyboardEvent): void {
  const top = holder()
  if (!top || covered(top) || e.defaultPrevented || e.altKey || e.shiftKey || e.ctrlKey) return
  const step = e.code === 'ArrowLeft' ? -1 : e.code === 'ArrowRight' ? 1 : 0
  if (step !== 0 && !e.metaKey && top.keys.current.step) top.keys.current.step(step)
  else if (e.code === 'KeyC' && e.metaKey && !textSelected(top)) top.keys.current.copy()
  else return
  e.preventDefault()
}

function listen(): () => void {
  // After the event: the focus change it announces is complete then.
  const later = (): void => void setTimeout(tell, 0)
  const offZoom = window.pomade.pictures.onZoom((step) => holder()?.keys.current.zoom(step))
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('focusin', later)
  window.addEventListener('focusout', later)
  return () => {
    offZoom()
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('focusin', later)
    window.removeEventListener('focusout', later)
  }
}

/** Give the picture inside `root` the keys while `on`. */
export function usePictureKeys(on: boolean, root: RefObject<HTMLElement | null>, keys: PictureKeys): void {
  const latest = useRef(keys)
  latest.current = keys
  useEffect(() => {
    if (!on) return
    const me: Listener = { root, keys: latest }
    shown.push(me)
    stop ??= listen()
    tell()
    return () => {
      shown.splice(shown.indexOf(me), 1)
      tell()
      if (shown.length > 0) return
      stop?.()
      stop = null
    }
  }, [on, root])
}

/** Focus the picture that has just come on screen, unless the Owner is typing somewhere. An empty field
 *  takes no part: a click on a file tree row leaves focus in the one it was in. */
export function takeFocusUnlessTyping(focus: () => void): void {
  const at = document.activeElement
  const typing =
    at instanceof HTMLElement &&
    (at.isContentEditable || at.matches('input, textarea, select, iframe, webview')) &&
    !(at instanceof HTMLInputElement && at.value === '') &&
    at.getClientRects().length > 0
  if (!typing) focus()
}
