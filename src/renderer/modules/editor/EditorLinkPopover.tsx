// Pomade — the editor's link popover and missing-target note (EditorPane renders both; the CM
// extension and the PM plugin ask for them through `EditorLinkNav`).
//
// The popover opens on a plain click on a link in Live or Rendered: the link's target as written,
// and Open. In Live the target is editable (Enter writes it back as ONE isolated history step);
// in Rendered it is read-only. It never takes focus — the click placed the caret, so typing goes on
// in the document and closes the popover; clicking elsewhere, scrolling or Esc closes it too.
// Open resolves the target through the one link resolver: a file opens, a folder reveals in Files,
// a missing local target shows the note.
//
// The note ("No file at <path>") sits under the clicked line at the click, in the shared tooltip
// bubble, and goes away on the next click, key or scroll.

import { useEffect, useMemo, useRef, useState } from 'react'

import { useClampedPosition } from '../../hooks/use-clamped-position'
import { Tooltip, TooltipBubble } from '../../components/Tooltip'
import {
  openEditorLinkRegion,
  regionFromTarget,
  type EditorLinkNav,
  type EditorLinkNoteState,
  type EditorLinkPopoverState
} from './editor-links'
import styles from './EditorPane.module.css'

/** Close on the next mousedown, keydown or wheel outside `inside` (capture phase, so the event
 *  still reaches the editor: a click elsewhere places the caret, a key types). Esc is consumed and
 *  calls `onEscape` (default: `onDismiss`). */
function useDismissOnInput(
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

export function EditorLinkPopover({
  state,
  nav,
  onClose
}: {
  state: EditorLinkPopoverState
  nav: EditorLinkNav
  onClose: () => void
}): React.JSX.Element {
  const [target, setTarget] = useState(state.target)
  const editable = !!state.apply
  const { ref, left, top } = useClampedPosition<HTMLDivElement>(state.at.x, state.at.bottom + 4)
  const closeToEditor = (): void => {
    onClose()
    state.focusEditor()
  }
  useDismissOnInput(onClose, ref, closeToEditor)
  const open = (): void => {
    state.apply?.(target)
    onClose()
    const region = regionFromTarget(state.kind, target)
    if (region) void openEditorLinkRegion(region, nav, state.at)
  }

  return (
    <div
      ref={ref}
      className={styles.linkPopover}
      style={{ left, top }}
      role="dialog"
      aria-label="Link"
      data-testid="link-popover"
      data-kind={state.kind}
    >
      <input
        className={styles.linkPopoverInput}
        data-testid="link-popover-url"
        value={target}
        readOnly={!editable}
        spellCheck={false}
        placeholder="https://…"
        onChange={(e) => setTarget(e.target.value)}
        onKeyDown={(e) => {
          // preventDefault: closing refocuses the editor synchronously, and without it the tail of
          // this very keystroke (keypress) lands in the editor — an Enter would type a newline.
          if (e.key !== 'Enter') return
          e.preventDefault()
          if (!editable) {
            open()
            return
          }
          state.apply?.(target)
          closeToEditor()
        }}
      />
      <Tooltip lines={['Open link']}>
        <button type="button" className={styles.linkPopoverBtn} data-testid="link-popover-open" onClick={open}>
          Open
        </button>
      </Tooltip>
    </div>
  )
}

export function EditorLinkNote({
  state,
  onClose
}: {
  state: EditorLinkNoteState
  onClose: () => void
}): React.JSX.Element {
  useDismissOnInput(onClose)
  const { x, top, bottom } = state.at
  // Memoized: the bubble re-measures whenever its anchor object changes.
  const anchor = useMemo(() => new DOMRect(x, top, 0, bottom - top), [x, top, bottom])
  return <TooltipBubble lines={[state.text]} anchorRect={anchor} testId="editor-link-missing" />
}
