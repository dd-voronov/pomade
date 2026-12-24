// Pomade — the editor's link popover and missing-target note (EditorPane renders both; the CM
// extension and the PM plugin ask for them through `EditorLinkNav`).
//
// The popover opens on a plain click on a link in Live or Rendered: the link's target as written,
// and Open. In Live the target is editable (Enter writes it back as ONE isolated history step);
// in Rendered it is read-only. It never takes focus — the click placed the caret, so typing goes on
// in the document and closes the popover; clicking elsewhere, scrolling or Esc closes it too.
// For an image whose broken link is to be corrected (`fix`) it takes the keyboard, and Save, like Enter,
// writes the target back in both views.
// Show as block, for a link to a file that exists where a block can show, puts the file's picture or block in the
// link's place; not while the target in the box is edited, for it was looked up as written.
// Open resolves the target through the one link resolver: a file opens, a folder reveals in Files,
// a missing local target shows the note.
//
// The note ("No file at <path>") sits under the clicked line at the click, in the shared tooltip
// bubble, and goes away on the next click, key or scroll.

import { useEffect, useMemo, useRef, useState } from 'react'

import type { LinkGesture } from '@shared/browser'
import type { PathProbe } from '@shared/types'
import { useClampedPosition } from '../../hooks/use-clamped-position'
import { useDismissOnInput } from '../../hooks/use-dismiss-on-input'
import { Tooltip, TooltipBubble } from '../../components/Tooltip'
import {
  openEditorLinkRegion,
  regionFromTarget,
  type EditorLinkNav,
  type EditorLinkNoteState,
  type EditorLinkPopoverState
} from './editor-links'
import { blockLinkOf, type BlockLink } from './assets/block-link'
import styles from './EditorPane.module.css'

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
  const [block, setBlock] = useState<BlockLink | null>(null)
  useEffect(() => {
    if (!state.toBlock) return
    let closed = false
    const probe = (path: string, base?: string): Promise<PathProbe | null> => window.pomade.fs.probePath(path, base)
    void blockLinkOf(state.kind, state.target, nav.getContext(), { probe }).then(
      (link) => {
        if (!closed) setBlock(link)
      },
      () => {} // the disk could not be asked: nothing is offered
    )
    return () => {
      closed = true
    }
  }, [state, nav])
  const { ref, left, top } = useClampedPosition<HTMLDivElement>(state.at.x, state.at.bottom + 4, block)
  const closeToEditor = (): void => {
    onClose()
    state.focusEditor()
  }
  useDismissOnInput(onClose, ref, closeToEditor)
  const save = (): void => {
    state.apply?.(target)
    closeToEditor()
  }
  const inputRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    if (!state.fix) return
    inputRef.current?.focus({ preventScroll: true })
    inputRef.current?.select()
  }, [state.fix])
  const open = (gesture?: LinkGesture): void => {
    state.apply?.(target)
    onClose()
    const region = regionFromTarget(state.kind, target)
    if (region) void openEditorLinkRegion(region, nav, state.at, gesture)
  }

  return (
    <div
      ref={ref}
      className={styles.linkPopover}
      style={{ left, top }}
      role="dialog"
      aria-label={state.fix ? 'Correct the link' : 'Link'}
      data-testid="link-popover"
      data-kind={state.kind}
    >
      <input
        ref={inputRef}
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
          save()
        }}
      />
      {state.fix ? (
        <Tooltip lines={['Save the corrected link']}>
          <button type="button" className={styles.linkPopoverBtn} data-testid="link-popover-save" onClick={save}>
            Save
          </button>
        </Tooltip>
      ) : (
        <Tooltip lines={['Open link']}>
          <button type="button" className={styles.linkPopoverBtn} data-testid="link-popover-open" onClick={(e) => open(e)}>
            Open
          </button>
        </Tooltip>
      )}
      {block && target === state.target && (
        <Tooltip lines={['Show the file itself here, in place of the link']}>
          <button
            type="button"
            className={styles.linkPopoverBtn}
            data-testid="link-popover-block"
            onClick={() => {
              state.toBlock?.(block)
              closeToEditor()
            }}
          >
            Show as block
          </button>
        </Tooltip>
      )}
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
