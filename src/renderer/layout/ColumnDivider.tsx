// Pomade — E-007 (T-029). A draggable vertical divider between two layout columns.
// It only reports pointer geometry: onDrag(clientX) fires on every move of a drag, onCommit() once
// at drag end (or after a keyboard step) so the caller persists the final width. Resizing
// is pure CSS width change on the columns, so panes (xterm/editors) never remount.
//
// Keyboard-accessible (a11y plus): focusable role="separator"; Left/Right arrows nudge the
// left column by one step and commit. The caller maps a step delta via onKeyStep.

import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'

import styles from './ColumnDivider.module.css'

interface ColumnDividerProps {
  ariaLabel: string
  testId: string
  onDrag: (clientX: number) => void
  onCommit: () => void
  onKeyStep: (delta: number) => void
}

const KEY_STEP = 16

export function ColumnDivider({
  ariaLabel,
  testId,
  onDrag,
  onCommit,
  onKeyStep
}: ColumnDividerProps): React.JSX.Element {
  // A drag holds the pointer captured on the divider, so its moves and its release reach the
  // divider wherever the pointer goes, outside the window too. The capture does not reach into an
  // app's <iframe>, a document of its own, so while the drag runs `data-column-resizing` on the
  // body lets the pointer through every frame (ColumnDivider.module.css).
  const dragging = useRef(false)

  const clearDragState = (): void => {
    dragging.current = false
    delete document.body.dataset.columnResizing
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }

  // A divider that unmounts mid-drag (its column collapses under a shortcut) gets no
  // lost-pointer-capture event, so the drag's body state is cleared here. Whatever collapsed the
  // column persists the layout, the dragged width included, so nothing is committed here.
  useEffect(() => (): void => {
    if (dragging.current) clearDragState()
  }, [])

  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.preventDefault()
    dragging.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    document.body.dataset.columnResizing = ''
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) onDrag(e.clientX)
  }
  // Once per drag, however it ends: a release frees the capture, a cancel loses it.
  const onLostPointerCapture = (): void => {
    clearDragState()
    onCommit()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      onKeyStep(-KEY_STEP)
      onCommit()
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      onKeyStep(KEY_STEP)
      onCommit()
    }
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      tabIndex={0}
      className={styles.divider}
      data-testid={testId}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onLostPointerCapture={onLostPointerCapture}
      onKeyDown={onKeyDown}
    />
  )
}
