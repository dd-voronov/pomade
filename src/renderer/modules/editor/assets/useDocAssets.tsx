// Pomade — E-060: the assets of one editor pane's document: their store, kept in step with the disk, and
// what a click on one opens.

import { useEffect, useRef, useState, type RefObject } from 'react'

import { useClampedPosition } from '../../../hooks/use-clamped-position'
import { useDismissOnInput } from '../../../hooks/use-dismiss-on-input'
import dialogStyles from '../../../components/dialog.module.css'
import { routeProbe } from '../../terminal/term-link-open'
import { MAX_BYTES, readPath, statPath } from '../doc-io'
import { opensInTab } from '../doc-kind'
import { activatePickedMatch, type EditorLinkNav } from '../editor-links'
import { openImage } from '../image-chip'
import { isBroken, nameOf, typeLabel, type AssetState } from './asset-link'
import { AssetStore, probedPath, type AssetDisk } from './asset-store'
import type { AssetClick, DocAssets, TargetEdit } from './asset-view'
import styles from './assets.module.css'

const disk: AssetDisk = {
  probe: (path, base) => window.pomade.fs.probePath(path, base),
  findByName: (name, scope) => window.pomade.fs.findByName(name, scope),
  pictureAddress: (path) => window.pomade.pictures.address(path),
  size: async (path) => (await statPath(path)).size
}

type FileState = Extract<AssetState, { kind: 'file' }>

interface FileNote {
  abs: string
  text: string
  box: DOMRect
  edit: TargetEdit
}

/** Why the Editor does not show the file; null when it opens as text. */
async function refusalOf({ probe, bytes }: FileState): Promise<string | null> {
  const type = typeLabel(probe.abs)
  const unknown = type ? `Pomade can’t show ${type} files yet.` : 'Pomade can’t show this file yet.'
  if (!opensInTab(probe.abs)) return unknown
  if (bytes > MAX_BYTES) return 'This file is larger than 2 MB and won’t be opened in the editor.'
  const text = await readPath(probedPath(probe)).catch(() => '')
  return text.includes('\u0000') ? unknown : null
}

export function useDocAssets(opts: {
  linkNav: EditorLinkNav
  visible: boolean
  /** The document's path and the roots its links are looked up from. */
  path: string
  rootPath: string
  wsRoot: string | null
  focusEditor: () => void
}): { assets: DocAssets; assetNote: React.JSX.Element | null } {
  const { visible, path, rootPath, wsRoot } = opts
  const latest = useRef(opts)
  latest.current = opts
  const [note, setNote] = useState<FileNote | null>(null)

  const [assets] = useState<DocAssets>(() => {
    const openFile = async (state: FileState, box: DOMRect, edit: TargetEdit): Promise<void> => {
      const text = await refusalOf(state)
      if (text === null) await routeProbe(state.probe)
      else setNote({ abs: state.probe.abs, text, box, edit })
    }
    const onOpenFound: DocAssets['onOpenFound'] = (state, x, y) => {
      if (state.kind === 'moved') void activatePickedMatch(state.match)
      else if (state.kind === 'several') latest.current.linkNav.onAmbiguous({ x, y, name: state.name, matches: state.matches })
    }
    const onClick = ({ target, state, gesture, x, y, box, edit }: AssetClick): void => {
      const { linkNav, focusEditor } = latest.current
      const { top, bottom } = box
      if (isBroken(state) && gesture.metaKey && state.kind !== 'missing') onOpenFound(state, x, bottom)
      else if (isBroken(state)) {
        linkNav.onPopover({ at: { x: box.left, y, top, bottom }, kind: 'markdown', target, fix: true, ...edit })
      } else if (state?.kind === 'file' && !gesture.metaKey) void openFile(state, box, edit)
      else void openImage(target, gesture, { x, y, top, bottom }, linkNav, focusEditor)
    }
    return {
      store: new AssetStore(() => latest.current.linkNav.getContext(), disk),
      onClick,
      onOpenFound,
      roots: () => ({ project: latest.current.rootPath, workspace: nameOf(latest.current.wsRoot ?? '') })
    }
  })
  const { store } = assets

  // A document that moved looks its links up from its new place. A pane that is shown again looks at all of
  // them: while hidden it follows no changes, and no watcher reports files outside the active project.
  useEffect(() => {
    if (!visible) return
    store.checkAll()
    const offTree = window.pomade.fs.onChanged(({ changes }) => store.filesChanged(changes))
    const onFocus = (): void => store.checkAll()
    window.addEventListener('focus', onFocus)
    return () => {
      offTree()
      window.removeEventListener('focus', onFocus)
    }
  }, [store, visible, path, rootPath, wsRoot])

  return { assets, assetNote: note && <AssetFileNote note={note} onClose={() => setNote(null)} /> }
}

function AssetFileNote({ note, onClose }: { note: FileNote; onClose: () => void }): React.JSX.Element {
  const { text, abs, box, edit } = note
  const { ref, left, top } = useClampedPosition<HTMLDivElement>(box.left, box.bottom + 4, text, box.top - 4)
  useDismissOnInput(onClose, ref as RefObject<HTMLElement | null>)
  return (
    <div ref={ref} className={styles.popover} style={{ left, top }} role="dialog" aria-label="File" data-testid="asset-file-note">
      <span>{text}</span>
      <button
        type="button"
        className={dialogStyles.btnGhost}
        data-testid="asset-reveal"
        onClick={() => {
          onClose()
          void window.pomade.app.showItemInFolder(abs)
        }}
      >
        Reveal in Finder
      </button>
      {edit.toLink && (
        <button
          type="button"
          className={dialogStyles.btnGhost}
          data-testid="asset-to-link"
          onClick={() => {
            onClose()
            edit.toLink?.()
            edit.focusEditor()
          }}
        >
          Show as link
        </button>
      )}
    </div>
  )
}
