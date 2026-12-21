// Pomade — E-055: the comparison tab of a picture: the old one on the left, the new one on the right, at one
// zoom and scrolled together. A side without a picture (added, deleted, no longer kept) says so, and the other
// is shown. The right side of a comparison with the current file shows that file, or an SVG's unsaved edits;
// nothing here changes it.

import { useEffect, useMemo, useRef, useState } from 'react'

import { compareMode, rightIsLive, sourcePath, type CompareSource } from '@shared/compare'
import { isVersionSource } from '@shared/doc-version'
import { isSvgPath } from '@shared/pictures'
import type { CompareTab } from '@shared/types'
import { ContextMenu } from '../../../components/ContextMenu'
import { Tooltip } from '../../../components/Tooltip'
import { useToast } from '../../../hooks/useToast'
import { cleanIpcError } from '../../../lib/ipc-errors'
import { useTabsStore } from '../../../stores/tabs-store'
import { useWorkspaceStore } from '../../../stores/workspace-store'
import { docAbsolutePath } from '../../editor/doc-io'
import { basename, languageLabel } from '../../editor/doc-kind'
import { DocNotices } from '../../editor/DocNotices'
import { onOpenDocChanged } from '../../editor/open-doc-watch'
import { PictureFailure } from '../../editor/picture/PictureBody'
import { PictureFacts, pictureItems, ZoomButton } from '../../editor/picture/PictureControls'
import { PictureView } from '../../editor/picture/PictureView'
import { takeFocusUnlessTyping, usePictureKeys } from '../../editor/picture/picture-keys'
import { useDrawnPicture } from '../../editor/picture/useDrawnPicture'
import { usePicturePair, type PairSide } from '../../editor/picture/usePicturePair'
import { openVersionTab } from '../history/open-version'
import { openComparison } from '../open-compare'
import { SideLabel, useVersionChips } from './CompareLabel'
import { readPictureSide, type PictureSide } from './picture-sides'
import { useLivePicture } from './use-live-picture'
import editorStyles from '../../editor/EditorPane.module.css'
import styles from './ComparePane.module.css'

/** A side that is not the live picture: a version, read once, or a file on disk, which is followed as in the
 *  text comparison. */
function useFixedPicture(source: CompareSource, on: boolean): PictureSide | null {
  const [side, setSide] = useState<PictureSide | null>(null)
  useEffect(() => {
    if (!on) return
    let cancelled = false
    const load = (): void => {
      void readPictureSide(source, Date.now()).then((read) => {
        if (!cancelled) setSide(read)
      })
    }
    load()
    if (source.kind !== 'disk') {
      return () => {
        cancelled = true
      }
    }
    const offDoc = onOpenDocChanged((p) => {
      if (p === source.path) load()
    })
    const offTree = window.pomade.fs.onChanged(load)
    return () => {
      cancelled = true
      offDoc()
      offTree()
    }
  }, [source, on])
  return side
}

export function PictureCompare({ t, onShowText }: { t: CompareTab; onShowText?: () => void }): React.JSX.Element {
  const { projectId } = t
  const mode = compareMode(t.left, t.right)
  const isLive = rightIsLive(t.right)
  const docPath = sourcePath(t.right) || sourcePath(t.left)
  const toast = useToast()
  const wsRoot = useWorkspaceStore((s) => s.root)
  const commitPreview = useTabsStore((s) => s.commitPreview)
  const paneRef = useRef<HTMLDivElement>(null)
  const { visible, chip, list } = useVersionChips(t, paneRef)

  const live = useLivePicture(projectId, docPath, isLive)
  const fixedLeft = useFixedPicture(t.left, true)
  const fixedRight = useFixedPicture(t.right, !isLive)
  const sides: Record<PairSide, PictureSide | null> = { left: fixedLeft, right: isLive ? live.side : fixedRight }

  const pair = usePicturePair()
  const drawn = {
    left: useDrawnPicture(sides.left?.picture?.src ?? null, pair.refs.left, toast),
    right: useDrawnPicture(sides.right?.picture?.src ?? null, pair.refs.right, toast)
  }
  const sizes = { left: drawn.left.size, right: drawn.right.size }
  const [menu, setMenu] = useState<{ x: number; y: number; side: PairSide } | null>(null)

  usePictureKeys(visible, paneRef, {
    zoom: (step) => {
      const side = pair.current()
      if (!sizes[side]) return
      if (step === 0) pair.view(side, sizes).onZoom('fit')
      else pair.refs[side].current?.zoomBy(step)
    },
    copy: () => drawn[pair.current()].copyImage()
  })
  const ready = sides.left !== null && sides.right !== null
  useEffect(() => {
    if (visible && ready) takeFocusUnlessTyping(() => pair.refs[pair.current()].current?.focus())
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per show; `pair` reads refs
  }, [visible, ready])

  const openSide = (source: CompareSource, side: PictureSide | null): (() => void) | undefined => {
    if (!isVersionSource(source) || !side?.picture) return undefined
    return () => {
      openVersionTab(projectId, docPath, source).catch((err: unknown) =>
        toast(`Could not open this version: ${cleanIpcError(err)}`, 'error')
      )
    }
  }
  const menuItems = (side: PairSide): React.ComponentProps<typeof ContextMenu>['items'] => {
    const source = t[side]
    const path = source.kind === 'file' || source.kind === 'disk' ? source.path : null
    return pictureItems(
      sizes[side] !== null,
      drawn[side].copyImage,
      path === null
        ? null
        : {
            copyPath: () => {
              void window.pomade.app.clipboardWrite(path)
              toast('Copied path')
            },
            reveal: () => void window.pomade.app.showItemInFolder(docAbsolutePath(path, wsRoot))
          }
    )
  }
  const type = useMemo(() => languageLabel(docPath), [docPath])

  const renderSide = (which: PairSide): React.JSX.Element => {
    const side = sides[which]
    const source = t[which]
    const { size, failed, onLoad, onError } = drawn[which]
    const label = side && mode === 'file-file' ? basename(sourcePath(source)) : (side?.label ?? null)
    return (
      <section className={styles.picture} data-testid={`compare-picture-${which}`}>
        <div className={styles.pictureLabel}>
          <SideLabel
            text={label}
            detail={side?.detail}
            commit={side?.commit}
            dirty={which === 'right' && isLive && !!live.state?.dirty}
            facts={side?.picture && <PictureFacts size={size} bytes={side.picture.bytes} />}
            testId={`compare-label-${which}`}
            onOpen={openSide(source, side)}
            openTip="Open this version in its own tab"
            chip={chip(which)}
          />
        </div>
        <div
          className={styles.pictureBody}
          onScrollCapture={() => pair.onScroll(which)}
          onContextMenu={(e) => {
            if (!side?.picture) return
            e.preventDefault()
            setMenu({ x: e.clientX, y: e.clientY, side: which })
          }}
        >
          {side && !side.picture ? (
            <div className={styles.noPicture} data-testid="compare-no-picture">
              {side.why ?? 'No picture on this side'}
            </div>
          ) : (
            <PictureView
              ref={pair.refs[which]}
              src={side?.picture?.src ?? null}
              alt={`${basename(sourcePath(source))}, ${label ?? ''}`}
              {...pair.view(which, sizes)}
              onLoad={onLoad}
              onError={onError}
            />
          )}
          {failed && (
            <PictureFailure
              path={docPath}
              reason={isSvgPath(sourcePath(source)) ? 'Its text is not a valid SVG.' : 'It is damaged, or it is not the picture its name says.'}
            />
          )}
        </div>
      </section>
    )
  }

  return (
    <div
      ref={paneRef}
      className={styles.pane}
      data-testid="compare-pane"
      data-mode={mode}
      data-path={docPath}
      data-view="pictures"
      tabIndex={-1}
      onMouseDown={() => commitPreview(projectId, t.id)}
      onKeyDownCapture={(e) => {
        if (!live.channel || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return
        e.preventDefault()
        e.stopPropagation()
        live.channel.save().catch((err: unknown) => toast(`Could not save ${basename(docPath)}: ${cleanIpcError(err)}`, 'error'))
      }}
    >
      <div className={editorStyles.header}>
        <span className={editorStyles.titleWrap}>
          <span className={styles.name} title={docPath}>
            {basename(docPath)}
          </span>
          <span className={editorStyles.lang}>{type}</span>
        </span>
        <span className={styles.actions}>
          <ZoomButton
            zoom={pair.zoom}
            disabled={!sizes.left && !sizes.right}
            onToggle={() => pair.refs[pair.current()].current?.toggleZoom()}
          />
          {onShowText && (
            <button type="button" className={editorStyles.toggle} data-testid="compare-view" onClick={onShowText}>
              Rendered
            </button>
          )}
          {isLive && (
            <Tooltip lines={['Open the picture itself, not a version of it']}>
              <button
                type="button"
                className={editorStyles.toggle}
                data-testid="compare-open-editor"
                onClick={() => useTabsStore.getState().openDocByPath(projectId, docPath)}
              >
                Open in tab
              </button>
            </Tooltip>
          )}
          <Tooltip lines={['Close the comparison']}>
            <button
              type="button"
              className={editorStyles.iconBtn}
              data-testid="compare-close"
              aria-label={`Close ${t.title}`}
              onClick={() => useTabsStore.getState().closeTab(projectId, t.id)}
            >
              ×
            </button>
          </Tooltip>
        </span>
      </div>
      {list}

      {live.channel && live.state ? (
        <DocNotices
          missing={live.state.missing}
          changedOutside={live.state.changedOutside}
          dirty={live.state.dirty}
          refused={live.state.refused}
          onReload={() => live.channel?.reload()}
          onDismissChange={() => live.channel?.dismissChange()}
          onCompareDisk={() => {
            // Where the edits and the disk are brought together: their texts.
            if (mode === 'disk-mine') onShowText?.()
            else void openComparison(projectId, { kind: 'disk', path: docPath }, { kind: 'file', path: docPath }, { preview: false })
          }}
        />
      ) : (
        <DocNotices
          missing={live.missing}
          changedOutside={live.changed}
          dirty={false}
          refused={false}
          unsavable
          onReload={live.reload}
          onDismissChange={live.dismiss}
        />
      )}

      <div className={styles.pictures}>
        {renderSide('left')}
        {renderSide('right')}
      </div>
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} testId="picture-menu" onClose={() => setMenu(null)} items={menuItems(menu.side)} />
      )}
    </div>
  )
}
