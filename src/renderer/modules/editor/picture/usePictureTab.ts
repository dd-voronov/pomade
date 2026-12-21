// Pomade — E-055: the picture of a document tab: the address it is drawn from, its zoom, its keys and
// what its menus do. The pane (`EditorPane`) draws it: the header takes the controls, `PictureBody` the
// rest.
//
// An SVG whose text the Editor holds is drawn from that text, so unsaved edits show, and a version on
// disk that waits for Reload does not. Every other picture is drawn from its file, from an address asked
// for once and again on Reload: one written over stays on screen as it was.

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'

import { isOutsidePath, docAbsolutePath, reconstruct } from '../doc-io'
import type { ZoomStep } from '@shared/browser'
import { isPicturePath, isSvgPath, pictureAt, type PictureZoom, type Size } from '@shared/pictures'
import type { MenuItem } from '../../../components/ContextMenu'
import { cleanIpcError } from '../../../lib/ipc-errors'
import { useJumpStore } from '../../../stores/jump-store'
import { useTabsStore } from '../../../stores/tabs-store'
import type { DocFile } from '../useDocFile'
import type { PictureHandle } from './PictureView'
import { pictureItems, zoomItems } from './PictureControls'
import { takeFocusUnlessTyping, usePictureKeys } from './picture-keys'

/** Half a character, which no address can hold. */
const LONE_SURROGATE = /\p{Surrogate}/gu

export interface PictureTab {
  viewRef: RefObject<PictureHandle>
  src: string | null
  bytes: number | null
  size: Size | null
  zoom: PictureZoom
  setZoom: (zoom: PictureZoom) => void
  onLoad: (size: Size) => void
  onError: () => void
  failed: boolean
  /** The ⋯ menu's items. */
  moreItems: MenuItem[]
  /** A right-click's menu, on the picture and on its name in the header. */
  items: MenuItem[]
  menuAt: { x: number; y: number } | null
  openMenu: (e: React.MouseEvent) => void
  closeMenu: () => void
}

export function usePictureTab(params: {
  /** The tab shows its picture now (not its text, not another kind of file). */
  shown: boolean
  projectId: string
  tabId: string
  path: string
  wsRoot: string | null
  visible: boolean
  dirty: boolean
  doc: DocFile
  rootRef: RefObject<HTMLElement | null>
  toast: (message: string, tone?: 'info' | 'error') => void
}): PictureTab {
  const { shown, projectId, tabId, path, wsRoot, visible, dirty, doc, rootRef, toast } = params
  const { content, loaded, refusal, reloadNonce, normRef } = doc
  const viewRef = useRef<PictureHandle>(null)
  const [zoom, setZoom] = useState<PictureZoom>('fit')
  const [drawn, setDrawn] = useState<{ src: string; size: Size } | null>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)

  // ── what it is drawn from ───────────────────────────────────────────────────
  // A text that is not UTF-8 was read with replacement characters: its file draws right.
  const fromText = shown && isSvgPath(path) && loaded && !refusal && (dirty || !content.includes('\uFFFD'))
  const text = useMemo(() => {
    if (!fromText) return null
    return {
      src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content.replace(LONE_SURROGATE, '\uFFFD'))}`,
      bytes: new TextEncoder().encode(reconstruct(content, normRef.current)).length
    }
  }, [fromText, content, normRef])
  const [file, setFile] = useState<{ src: string; bytes: number } | null>(null)
  const fromFile = shown && !fromText && (loaded || !!refusal)
  useEffect(() => {
    if (!fromFile) return
    let on = true
    window.pomade.pictures.address(path).then(
      (address) => {
        if (on) setFile(address)
      },
      // The pane's own notice says that the file is gone.
      () => {}
    )
    return () => {
      on = false
    }
  }, [fromFile, path, reloadNonce])
  const source = text ?? (fromFile ? file : null)
  const src = source?.src ?? null
  const failed = src !== null && failedSrc === src
  const size = failed ? null : (drawn?.size ?? null)
  const ready = drawn !== null && !failed

  // ── Left and Right: the pictures of the same folder, in this tab ────────────
  const stepping = useRef(false)
  const step = async (by: 1 | -1): Promise<void> => {
    if (stepping.current) return
    stepping.current = true
    try {
      const cut = path.lastIndexOf('/')
      const outside = isOutsidePath(path)
      const folder = outside && cut === 0 ? '/' : path.slice(0, Math.max(0, cut))
      const read = outside ? window.pomade.fs.treeOutside : window.pomade.fs.tree
      const files = (await read(folder, 1)).children ?? []
      const pictures = files.filter((f) => f.kind === 'file' && !f.broken && isPicturePath(f.name))
      const name = pictureAt(pictures.map((f) => f.name), path.slice(cut + 1), by)
      const next = pictures.find((f) => f.name === name)
      if (!next) return
      const tabs = useTabsStore.getState()
      if (tabs.tabsFor(projectId).some((t) => t.id === tabId && t.kind === 'doc' && t.dirty)) {
        // Unsaved edits of an SVG keep their tab.
        useJumpStore.getState().focusTab(tabs.openDocByPath(projectId, next.path, { view: 'rich' }), 'focus')
        return
      }
      tabs.showInTab(projectId, tabId, { kind: 'file', path: next.path, suffix: '' })
      if (next.symlink) tabs.setDocMeta(projectId, tabId, { symlink: true })
      useJumpStore.getState().focusTab(tabId, 'focus')
    } catch (err) {
      toast(`Could not read the folder: ${cleanIpcError(err)}`, 'error')
    } finally {
      stepping.current = false
    }
  }

  // ── menus and keys ──────────────────────────────────────────────────────────
  const copyImage = (): void => {
    if (!ready) return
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
  const zoomBy = (by: ZoomStep): void => {
    if (!ready) return
    if (by === 0) setZoom('fit')
    else viewRef.current?.zoomBy(by)
  }
  const items = pictureItems(ready, {
    copyImage,
    copyPath: () => {
      void window.pomade.app.clipboardWrite(path)
      toast('Copied path')
    },
    reveal: () => void window.pomade.app.showItemInFolder(docAbsolutePath(path, wsRoot))
  })
  const active = shown && visible
  usePictureKeys(active, rootRef, { zoom: zoomBy, step: (by) => void step(by), copy: copyImage })
  useEffect(() => {
    if (active) takeFocusUnlessTyping(() => viewRef.current?.focus())
  }, [active])
  const jump = useJumpStore((s) => s.request)
  useEffect(() => {
    if (!active || jump?.tabId !== tabId) return
    useJumpStore.getState().take(tabId)
    viewRef.current?.focus()
  }, [active, jump, tabId])

  return {
    viewRef,
    src,
    bytes: source?.bytes ?? null,
    size,
    zoom,
    setZoom,
    onLoad: (loadedSize) => {
      if (src !== null) setDrawn({ src, size: loadedSize })
    },
    onError: () => setFailedSrc(src),
    failed,
    moreItems: [...zoomItems(ready, zoomBy, setZoom), { separator: true }, ...items],
    items,
    menuAt,
    openMenu: (e) => {
      e.preventDefault()
      setMenuAt({ x: e.clientX, y: e.clientY })
    },
    closeMenu: () => setMenuAt(null)
  }
}
