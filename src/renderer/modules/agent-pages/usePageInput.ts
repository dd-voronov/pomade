// Pomade — T-421: the user's own mouse and keyboard on the picture of an agent's page while they have it.
// Points are the page's own px, moves go once a frame, and nothing here keeps any of it.
//
// A see-through text field over the page has the keyboard. A key goes to the page as it was pressed
// (`page-keys.ts`); what an input method, a dead key, the emoji picker or dictation writes lands in the
// field first and goes to the page as the text it became. The field stands where the user last clicked, so
// an input method shows its words there. Mapping keys and buttons follows Infinitary (MIT),
// src/renderer/src/cards/TaskBrowserView.tsx at commit 205dcebba.

import { useCallback, useEffect, useRef, type RefObject } from 'react'

import type { AgentPageInput, AgentPageSize } from '@shared/agent-pages'
import { useAppsStore } from '../../stores/apps-store'
import { commandKey, pageKey, routeKey, textKeys, type PageKey } from './page-keys'
import { heldButton, modifiersOf, pagePoint, pressedButton, wheelDelta } from './page-points'

export interface PageInput {
  field: RefObject<HTMLTextAreaElement>
  /** Send a menu's command to the page. */
  command: (command: 'copy' | 'paste' | 'selectAll') => void
  onMouseDown: (e: React.MouseEvent) => void
  onMouseMove: (e: React.MouseEvent) => void
}

const appChords = (): string[] =>
  useAppsStore.getState().apps.flatMap((a) => (a.unavailable ? [] : a.shortcuts.map((s) => s.key)))

export function usePageInput(options: {
  sheet: RefObject<HTMLElement>
  /** The size of the page in the picture. */
  page: AgentPageSize
  /** The user has the page, and nothing lies over it. */
  active: boolean
  send: (input: AgentPageInput) => void
  onAddress: () => void
}): PageInput {
  const { sheet, active } = options
  const field = useRef<HTMLTextAreaElement>(null)
  const latest = useRef(options)
  latest.current = options

  const send = useCallback((input: AgentPageInput) => latest.current.send(input), [])
  const press = useCallback((key: PageKey) => {
    const { text: _text, command: _command, ...up } = key
    send({ kind: 'key', type: 'down', ...key })
    send({ kind: 'key', type: 'up', ...up })
  }, [send])

  // ── The pointer ─────────────────────────────────────────────────────────────

  /** A move that waits for the next frame. */
  const move = useRef<{ input: AgentPageInput; raf: number } | null>(null)
  const flushMove = useCallback(() => {
    const waiting = move.current
    if (!waiting) return
    cancelAnimationFrame(waiting.raf)
    move.current = null
    send(waiting.input)
  }, [send])
  const pointAt = useCallback(
    (e: { clientX: number; clientY: number }, edge = false) => {
      const box = sheet.current?.getBoundingClientRect()
      return box ? pagePoint(box, latest.current.page, e, edge) : null
    },
    [sheet]
  )
  const movedTo = useCallback(
    (e: MouseEvent, edge: boolean) => {
      const point = pointAt(e, edge)
      if (!point) return
      const input: AgentPageInput = { kind: 'pointer', type: 'move', ...point, button: heldButton(e.buttons), clickCount: 0, modifiers: modifiersOf(e) }
      if (move.current) move.current.input = input
      else move.current = { input, raf: requestAnimationFrame(flushMove) }
    },
    [pointAt, flushMove]
  )

  /** Ends the press that is on; the page hears of a button let go outside it too. */
  const release = useRef<(() => void) | null>(null)
  const onMouseDown = (e: React.MouseEvent): void => {
    if (!active) return
    // The keyboard stays with the field.
    e.preventDefault()
    // Ctrl+click is macOS's other right click.
    const button = e.button === 0 && e.ctrlKey ? 'right' : pressedButton(e.button)
    const point = pointAt(e)
    if (!button || !point || release.current) return
    const box = sheet.current?.getBoundingClientRect()
    if (field.current && box) {
      field.current.style.left = `${e.clientX - box.left}px`
      field.current.style.top = `${e.clientY - box.top}px`
      field.current.focus({ preventScroll: true })
    }
    flushMove()
    const clickCount = Math.min(3, Math.max(1, e.detail))
    let last = point
    send({ kind: 'pointer', type: 'down', ...point, button, clickCount, modifiers: modifiersOf(e) })
    const drag = (v: MouseEvent): void => {
      last = pointAt(v, true) ?? last
      movedTo(v, true)
    }
    const end = (modifiers: number): void => {
      window.removeEventListener('mousemove', drag, true)
      window.removeEventListener('mouseup', up, true)
      release.current = null
      flushMove()
      send({ kind: 'pointer', type: 'up', ...last, button, clickCount, modifiers })
    }
    const up = (v: MouseEvent): void => {
      if (v.button !== e.button) return
      last = pointAt(v, true) ?? last
      end(modifiersOf(v))
    }
    window.addEventListener('mousemove', drag, true)
    window.addEventListener('mouseup', up, true)
    release.current = () => end(0)
  }
  const onMouseMove = (e: React.MouseEvent): void => {
    if (active && !release.current) movedTo(e.nativeEvent, false)
  }

  useEffect(() => {
    const el = sheet.current
    if (!active || !el) return
    // The wheel scrolls the page, not what lies around the picture, so the listener may say so.
    const onWheel = (e: WheelEvent): void => {
      const point = pointAt(e)
      if (!point) return
      e.preventDefault()
      flushMove()
      send({ kind: 'wheel', ...point, deltaX: wheelDelta(e.deltaX), deltaY: wheelDelta(e.deltaY), modifiers: modifiersOf(e) })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      if (move.current) cancelAnimationFrame(move.current.raf)
      move.current = null
      release.current?.()
    }
  }, [active, sheet, pointAt, flushMove, send])

  // ── The keyboard ────────────────────────────────────────────────────────────

  // Native listeners: a key the page gets never reaches Pomade's own handlers above it (Esc closes a popup),
  // and one of Pomade's passes through untouched.
  useEffect(() => {
    const el = field.current
    if (!active || !el) return
    const down = new Map<string, PageKey>()
    const typed = (): void => {
      const text = el.value
      el.value = ''
      for (const key of textKeys(text)) press(key)
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      const route = routeKey(e, appChords())
      if (route.to === 'pomade') return
      e.stopPropagation()
      if (route.to === 'text') return
      e.preventDefault()
      if (route.to === 'address') return latest.current.onAddress()
      if (route.to === 'reload') {
        if (!e.repeat) send({ kind: 'go', go: 'reload' })
        return
      }
      // macOS tells of no key let go while Cmd is held.
      if (e.metaKey && e.key !== 'Meta') return press(route.key)
      down.set(e.code || e.key, route.key)
      send({ kind: 'key', type: 'down', ...route.key })
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      const id = e.code || e.key
      if (!down.delete(id)) return
      e.preventDefault()
      e.stopPropagation()
      const { text: _text, command: _command, ...key } = pageKey(e)
      send({ kind: 'key', type: 'up', ...key })
    }
    const letGo = (): void => {
      for (const { text: _text, command: _command, ...key } of down.values()) send({ kind: 'key', type: 'up', ...key, modifiers: 0 })
      down.clear()
    }
    const onInput = (e: Event): void => {
      if (!(e as InputEvent).isComposing) typed()
    }
    // The Edit menu's own Cut, Copy and Paste.
    const edit = (command: 'cut' | 'copy' | 'paste') => (e: Event) => {
      e.preventDefault()
      press(commandKey(command))
    }
    const listeners: [string, (e: never) => void][] = [
      ['keydown', onKeyDown],
      ['keyup', onKeyUp],
      ['blur', letGo],
      ['input', onInput],
      ['compositionend', typed],
      ['cut', edit('cut')],
      ['copy', edit('copy')],
      ['paste', edit('paste')]
    ]
    for (const [name, listener] of listeners) el.addEventListener(name, listener as EventListener)
    return () => {
      for (const [name, listener] of listeners) el.removeEventListener(name, listener as EventListener)
      el.value = ''
    }
  }, [active, press, send])

  return { field, command: (command) => press(commandKey(command)), onMouseDown, onMouseMove }
}
