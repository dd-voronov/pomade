// Pomade — E-060: files pasted or dropped into a markdown document, in Raw, Live and Rendered: main saves
// them, the editor gets a link to each. The handlers sit on the pane's body in the capture phase, so one place
// serves the three engines; a paste or a drop that brings no file to save goes on to the engine untouched.

import { useEffect, useRef, useState, type MutableRefObject } from 'react'

import { pastesAssets, type AssetSource } from '@shared/assets'
import { readFrontmatter } from 'pomade-kit/protocol'
import { cleanIpcError } from '../../lib/ipc-errors'
import type { AssetSurface } from './asset-slots'
import type { TextRange } from './comment-text'
import { basename } from './doc-kind'
import type { EditorController } from './editor-controller'

/** The menu's Paste waits this long for its paste event before it pastes the clipboard's text itself. */
const MENU_PASTE_WAIT_MS = 1000

/** Where a drop would land, in the coordinates of the pane's body. */
export interface DropCaret {
  left: number
  top: number
  height: number
}

export interface AssetInsert {
  body: {
    onPasteCapture: (e: React.ClipboardEvent) => void
    onDragOverCapture: (e: React.DragEvent) => void
    onDragLeaveCapture: (e: React.DragEvent) => void
    onDropCapture: (e: React.DragEvent) => void
  }
  dropCaret: DropCaret | null
  /** The context menu's Paste into `range`: true when a paste event was sent, which adds the clipboard's files
   *  or calls `pasteText`; false when the clipboard can only hold text. */
  pasteFromMenu: (range: TextRange, pasteText: () => void) => Promise<boolean>
}

// A picture dragged inside the window carries `Files` as well, and is no file to save. No pointer event
// comes while a drag is on, so the next one ends a drag whose `dragend` was lost with its element.
let dragFromHere = false
window.addEventListener('dragstart', () => (dragFromHere = true), true)
for (const over of ['dragend', 'pointermove', 'pointerdown']) {
  window.addEventListener(over, () => (dragFromHere = false), true)
}

const bringsFiles = (e: React.DragEvent): boolean => !dragFromHere && e.dataTransfer.types.includes('Files')

function hasText(data: DataTransfer): boolean {
  if (data.getData('text/plain').trim() !== '') return true
  const html = data.getData('text/html')
  return html !== '' && (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').trim() !== ''
}

/** A field over or in the editor (the find panel) keeps its own pastes and drops. */
const inEditor = (target: Element, { dom }: AssetSurface): boolean =>
  dom.contains(target) && !target.closest('.cm-panels, textarea, input:not([type="checkbox"])')

/** The document's `id`, else its file name without the extension. */
function docNameOf(path: string, content: string): string {
  const read = readFrontmatter(content)
  const id = 'frontmatter' in read ? read.frontmatter?.['id'] : undefined
  if ((typeof id === 'string' && id.trim() !== '') || typeof id === 'number') return String(id)
  return basename(path).replace(/(?!^)\.[^.]*$/, '')
}

async function sourceOf(file: File, path: string, pasted: boolean): Promise<AssetSource> {
  if (path !== '') return { path }
  return { bytes: await file.arrayBuffer(), name: file.name, pasted: pasted && file.type.startsWith('image/') }
}

export function useAssetInsert(params: {
  /** The pane shows a markdown document in an editor. */
  enabled: boolean
  path: string
  contentRef: MutableRefObject<string>
  controllerRef: MutableRefObject<EditorController | null>
  toast: (message: string, tone?: 'info' | 'error') => void
}): AssetInsert {
  const { enabled, path, contentRef, controllerRef, toast } = params
  const [dropCaret, setDropCaret] = useState<DropCaret | null>(null)
  const menuPaste = useRef<{ range: TextRange; pasteText: () => void; timer: number } | null>(null)
  useEffect(
    () => () => {
      if (menuPaste.current) window.clearTimeout(menuPaste.current.timer)
    },
    []
  )

  const surfaceNow = (): AssetSurface | null => (enabled ? (controllerRef.current?.assets ?? null) : null)

  const add = async (surface: AssetSurface, range: TextRange, files: File[], pasted: boolean): Promise<void> => {
    if (path === '') {
      toast('Save the document first: the files are saved next to it.', 'error')
      return
    }
    const slot = surface.hold(range)
    try {
      const sources = await Promise.all(files.map((f) => sourceOf(f, window.pomade.app.pathForFile(f), pasted)))
      const links = await window.pomade.fs.saveAssets(path, docNameOf(path, contentRef.current), sources)
      if (!slot.insert(links)) {
        toast(`The editor closed before it got the link to ${links.map((l) => l.name).join(', ')}. The file is saved.`, 'error')
      }
    } catch (err) {
      slot.release()
      toast(cleanIpcError(err), 'error')
    }
  }

  const onPasteCapture = (e: React.ClipboardEvent): void => {
    const surface = surfaceNow()
    const controller = controllerRef.current
    if (!surface || !controller || !inEditor(e.target as Element, surface)) return
    const menu = menuPaste.current
    menuPaste.current = null
    if (menu) window.clearTimeout(menu.timer)
    const files = [...e.clipboardData.files]
    const offered = files.map((f) => ({ path: window.pomade.app.pathForFile(f), type: f.type }))
    const adds = pastesAssets(offered, hasText(e.clipboardData))
    if (!adds && !menu) return
    e.preventDefault()
    e.stopPropagation()
    if (adds) void add(surface, menu?.range ?? controller.getSelection(), files, true)
    else menu?.pasteText()
  }

  /** The surface a drag of files is over: the editor, or the room around its text. */
  const dropSurface = (e: React.DragEvent): AssetSurface | null => {
    const surface = bringsFiles(e) ? surfaceNow() : null
    const target = e.target as Element
    return surface && (inEditor(target, surface) || (target !== surface.dom && target.contains(surface.dom))) ? surface : null
  }

  const onDragOverCapture = (e: React.DragEvent): void => {
    const surface = dropSurface(e)
    if (!surface) {
      setDropCaret(null)
      return
    }
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    const at = surface.caretAt(surface.posAt(e.clientX, e.clientY))
    const body = e.currentTarget.getBoundingClientRect()
    const next = at && { left: at.left - body.left, top: at.top - body.top, height: at.bottom - at.top }
    setDropCaret((now) =>
      now && next && now.left === next.left && now.top === next.top && now.height === next.height ? now : next
    )
  }

  const onDragLeaveCapture = (e: React.DragEvent): void => {
    if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDropCaret(null)
  }

  const onDropCapture = (e: React.DragEvent): void => {
    setDropCaret(null)
    const surface = dropSurface(e)
    const files = [...e.dataTransfer.files]
    if (!surface || files.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    const at = surface.setCaret(surface.posAt(e.clientX, e.clientY))
    controllerRef.current?.focus()
    void add(surface, { from: at, to: at }, files, false)
  }

  const pasteFromMenu = async (range: TextRange, pasteText: () => void): Promise<boolean> => {
    if (!surfaceNow() || !(await window.pomade.app.clipboardMayHoldAssets().catch(() => false))) return false
    controllerRef.current?.focus()
    const timer = window.setTimeout(() => {
      menuPaste.current = null
      pasteText()
    }, MENU_PASTE_WAIT_MS)
    menuPaste.current = { range, pasteText, timer }
    await window.pomade.app.nativePaste()
    return true
  }

  return { body: { onPasteCapture, onDragOverCapture, onDragLeaveCapture, onDropCapture }, dropCaret, pasteFromMenu }
}
