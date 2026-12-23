// Pomade — T-421: the live picture of an agent's page on a canvas, while the user can see it: the tab or the
// popup shows, and Pomade's window does (`page-watch.ts`).

import { nanoid } from 'nanoid'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

import type { AgentPageFrame, AgentPageSize } from '@shared/agent-pages'
import { isFrameVisible, watchFrameVisible } from '../apps/frame-visible'
import { PAGE_SIZE, roomFor } from './page-points'
import { watchPage, type PageWatch } from './page-watch'

/** Whether the user can see the element now. */
export function useVisible(ref: RefObject<HTMLElement | null>): boolean {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let live = true
    const stop = watchFrameVisible(el, setVisible)
    // After `watchFrameVisible`'s own first look: a pane joins the document at the end of its commit.
    queueMicrotask(() => {
      if (live) setVisible(isFrameVisible(el))
    })
    return () => {
      live = false
      stop()
    }
  }, [ref])
  return visible
}

/** The element's size; 0×0 while it is hidden. */
export function useRoom(ref: RefObject<HTMLElement | null>): AgentPageSize {
  const [room, setRoom] = useState<AgentPageSize>({ width: 0, height: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = (): void => {
      const next = { width: el.clientWidth, height: el.clientHeight }
      setRoom((was) => (was.width === next.width && was.height === next.height ? was : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return room
}

async function draw(canvas: HTMLCanvasElement | null, { data }: AgentPageFrame): Promise<void> {
  if (!canvas) return
  const bitmap = await createImageBitmap(new Blob([data as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }))
  if (canvas.width !== bitmap.width) canvas.width = bitmap.width
  if (canvas.height !== bitmap.height) canvas.height = bitmap.height
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
  bitmap.close()
}

export interface PagePicture {
  canvas: RefObject<HTMLCanvasElement>
  /** The page's size in the picture on the canvas. */
  page: AgentPageSize
  /** Take the picture away: what follows is another page's. */
  clear: () => void
}

export function usePagePicture(ref: { appId: string; key: string }, visible: boolean, room: AgentPageSize, enlarged: boolean): PagePicture {
  const { appId, key } = ref
  const canvas = useRef<HTMLCanvasElement>(null)
  const [page, setPage] = useState<AgentPageSize>(PAGE_SIZE)
  const [watch, setWatch] = useState<PageWatch | null>(null)

  useEffect(() => {
    if (!visible) return
    const started = watchPage({
      id: nanoid(),
      ref: { appId, key },
      draw: (frame) => draw(canvas.current, frame),
      onDrawn: ({ width, height }) => setPage((was) => (was.width === width && was.height === height ? was : { width, height }))
    })
    setWatch(started)
    return () => {
      setWatch(null)
      started.stop()
    }
  }, [appId, key, visible])

  // The page's own size, or the room's while that is large (`roomFor`). A hidden view has no room.
  const hasRoom = room.width > 0
  const wanted = roomFor(room, enlarged)
  const width = wanted?.width ?? 0
  const height = wanted?.height ?? 0
  useEffect(() => {
    if (hasRoom) watch?.size(width > 0 ? { width, height } : null)
  }, [watch, hasRoom, width, height])

  const clear = useCallback(() => {
    const el = canvas.current
    el?.getContext('2d')?.clearRect(0, 0, el.width, el.height)
  }, [])
  return { canvas, page, clear }
}
