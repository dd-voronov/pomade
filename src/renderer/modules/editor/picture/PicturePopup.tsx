// Pomade — E-055: a picture over the window, for one that belongs to what the Owner is reading. It takes a
// list of pictures and steps through it (`showPictures`); a single one has no arrows. The view, the
// controls and the keys are those of a picture tab.
//
// It holds the keyboard while it is open: a tab beneath may ask for it (a page that loads, a tab that is
// activated), and would then get Escape and the arrows. On closing the keyboard goes back.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import type { ZoomStep } from '@shared/browser'
import type { PictureZoom, Size } from '@shared/pictures'
import { ContextMenu } from '../../../components/ContextMenu'
import { Modal } from '../../../components/Modal'
import { Tooltip } from '../../../components/Tooltip'
import { useToast } from '../../../hooks/useToast'
import { cleanIpcError } from '../../../lib/ipc-errors'
import { useJumpStore } from '../../../stores/jump-store'
import { useTabsStore } from '../../../stores/tabs-store'
import { useWorkspaceStore } from '../../../stores/workspace-store'
import { BackIcon, CrossIcon, ForwardIcon, OpenOutIcon } from '../../browser/icons'
import { docAbsolutePath } from '../doc-io'
import { basename } from '../doc-kind'
import { PictureFailure } from './PictureBody'
import { PictureFacts, ZoomButton, pictureItems } from './PictureControls'
import { PictureView, type PictureHandle } from './PictureView'
import { usePictureKeys } from './picture-keys'
import { hidePictures, usePicturePopup, type PopupPicture, type PopupRequest } from './picture-popup-store'
import styles from './Picture.module.css'

/** The window's one popup, mounted once in the shell. */
export function PicturePopupHost(): React.JSX.Element | null {
  const request = usePicturePopup((s) => s.request)
  if (!request) return null
  const close = (): void => {
    hidePictures()
    // After the press that closed it: its own effect on the focus is complete then.
    setTimeout(() => giveFocusBack(request), 0)
  }
  const openInTab = (path: string): void => {
    hidePictures()
    const tabId = useTabsStore.getState().openDocByPath(useWorkspaceStore.getState().activeProjectId, path)
    useJumpStore.getState().focusTab(tabId, 'focus')
  }
  return (
    <PicturePopup
      key={request.id}
      pictures={request.pictures}
      start={request.start}
      onClose={close}
      onOpenInTab={openInTab}
    />
  )
}

const unfocused = (): boolean => document.activeElement === null || document.activeElement === document.body

function giveFocusBack({ focused, returnFocus }: PopupRequest): void {
  if (!unfocused()) return
  if (returnFocus) returnFocus()
  else if (focused instanceof HTMLElement && focused !== document.body) focused.focus({ preventScroll: true })
  if (!unfocused()) return
  // What had it is gone, or another tab has come on screen: that tab takes it.
  const tabId = useTabsStore.getState().activeTabByProject[useWorkspaceStore.getState().activeProjectId]
  if (tabId) useJumpStore.getState().focusTab(tabId, 'focus')
}

function PicturePopup({
  pictures,
  start,
  onClose,
  onOpenInTab
}: {
  pictures: readonly PopupPicture[]
  start: number
  onClose: () => void
  onOpenInTab: (path: string) => void
}): React.JSX.Element {
  const toast = useToast()
  const wsRoot = useWorkspaceStore((s) => s.root)
  const rootRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<PictureHandle>(null)
  const [at, setAt] = useState(start)
  const [zoom, setZoom] = useState<PictureZoom>('fit')
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  // `src` null: no file is there. The picture before stays on screen until the next one is drawn.
  const [address, setAddress] = useState<{ at: number; src: string | null; bytes: number | null } | null>(null)
  const [drawn, setDrawn] = useState<{ src: string; size: Size } | null>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const { path } = pictures[at]
  const name = basename(path)

  useEffect(() => {
    let on = true
    window.pomade.pictures.address(path).then(
      ({ src, bytes }) => {
        if (on) setAddress({ at, src, bytes })
      },
      () => {
        if (on) setAddress({ at, src: null, bytes: null })
      }
    )
    return () => {
      on = false
    }
  }, [at, path])
  const current = address?.at === at ? address : null
  const src = address?.src ?? null
  const gone = current !== null && current.src === null
  const failed = gone || (current !== null && failedSrc === current.src)
  const size = !failed && current && drawn?.src === current.src ? drawn.size : null

  const step = (by: 1 | -1): void => {
    if (pictures.length < 2) return
    setAt((at + by + pictures.length) % pictures.length)
    setZoom('fit')
  }
  const zoomBy = (by: ZoomStep): void => {
    if (!size) return
    if (by === 0) setZoom('fit')
    else viewRef.current?.zoomBy(by)
  }
  const copyImage = (): void => {
    if (!size) return
    void (async () => {
      try {
        const png = await viewRef.current!.png()
        await window.pomade.pictures.copy(await png.arrayBuffer())
        toast('Copied image')
      } catch (err) {
        toast(`Could not copy the image: ${cleanIpcError(err)}`, 'error')
      }
    })()
  }
  const reveal = (): void => void window.pomade.app.showItemInFolder(docAbsolutePath(path, wsRoot))

  useLayoutEffect(() => viewRef.current?.focus(), [])
  usePictureKeys(true, rootRef, { zoom: zoomBy, step, copy: copyImage })
  useEffect(() => {
    const hold = (): void => {
      const at = document.activeElement
      if (rootRef.current?.contains(at) || at?.closest('[role="dialog"], [role="menu"]')) return
      viewRef.current?.focus()
    }
    // After the event: the focus change it announces is complete then. Focus moving into a page fires no
    // `focusin` here, only the window's `blur`.
    const later = (): void => void setTimeout(hold, 0)
    const events = ['focusin', 'focusout', 'blur']
    for (const event of events) window.addEventListener(event, later)
    return () => {
      for (const event of events) window.removeEventListener(event, later)
    }
  }, [])

  return (
    <Modal
      title={name}
      bare
      width="82%"
      height="86%"
      testId="picture-popup"
      // Esc closes the menu first.
      onClose={() => (menuAt ? setMenuAt(null) : onClose())}
    >
      <div ref={rootRef} className={styles.popup}>
        <div className={styles.popupBar} data-testid="picture-popup-bar">
          {pictures.length > 1 && (
            <>
              <BarButton label="Previous" testId="picture-previous" onClick={() => step(-1)}>
                <BackIcon />
              </BarButton>
              <BarButton label="Next" testId="picture-next" onClick={() => step(1)}>
                <ForwardIcon />
              </BarButton>
              <span className={styles.facts} data-testid="picture-place">
                {at + 1} of {pictures.length}
              </span>
            </>
          )}
          <Tooltip lines={[path]}>
            <span className={styles.popupName} data-testid="picture-popup-name">
              {name}
            </span>
          </Tooltip>
          <span className={styles.popupSpace} />
          <PictureFacts size={size} bytes={current?.bytes ?? null} />
          <ZoomButton zoom={zoom} disabled={!size} onToggle={() => viewRef.current?.toggleZoom()} />
          <BarButton label="Open in a new tab" testId="picture-popup-open" onClick={() => onOpenInTab(path)}>
            <OpenOutIcon />
          </BarButton>
          <BarButton label="Close" tip="Close (Esc)" testId="picture-popup-close" onClick={onClose}>
            <CrossIcon />
          </BarButton>
        </div>
        <div
          className={styles.body}
          onContextMenu={(e) => {
            e.preventDefault()
            setMenuAt({ x: e.clientX, y: e.clientY })
          }}
        >
          <PictureView
            ref={viewRef}
            src={src}
            alt={name}
            zoom={zoom}
            onZoom={setZoom}
            onLoad={(loaded) => {
              if (src !== null) setDrawn({ src, size: loaded })
            }}
            onError={() => setFailedSrc(src)}
          />
          {failed && (
            <PictureFailure
              path={path}
              reason={gone ? `No file at ${path}.` : 'The file is damaged, or it is not the picture its name says.'}
              onReveal={gone ? undefined : reveal}
            />
          )}
          {menuAt && (
            <ContextMenu
              {...menuAt}
              testId="picture-menu"
              onClose={() => setMenuAt(null)}
              items={[
                { label: 'Open in a new tab', testId: 'picture-open-tab', onSelect: () => onOpenInTab(path) },
                { separator: true },
                ...pictureItems(size !== null, {
                  copyImage,
                  copyPath: () => {
                    void window.pomade.app.clipboardWrite(path)
                    toast('Copied path')
                  },
                  reveal
                })
              ]}
            />
          )}
        </div>
      </div>
    </Modal>
  )
}

function BarButton({
  label,
  tip = label,
  testId,
  onClick,
  children
}: {
  label: string
  tip?: string
  testId: string
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Tooltip lines={[tip]}>
      <button type="button" className={styles.barBtn} aria-label={label} data-testid={testId} onClick={onClick}>
        {children}
      </button>
    </Tooltip>
  )
}
