// Pomade — T-421: one watch of an agent's page: pictures come from `watchPage` until `stop`, one at a time —
// the next one is asked for once this one is on the screen (`drawn`), so a slow window sees fewer pictures and
// none of them late. A watch also carries the size an enlarged view gives the page; both end together.

import type { AgentPageFrame, AgentPageRef, AgentPageSize } from '@shared/agent-pages'

export type WatchApi = Pick<typeof window.pomade.agentPages, 'watch' | 'unwatch' | 'onFrame' | 'drawn' | 'size'>

export interface PageWatch {
  /** The size the page gets; null gives it its own back. */
  size: (size: AgentPageSize | null) => void
  stop: () => void
}

/** A room being resized settles before the page lays out in it again. */
const SETTLE_MS = 120

export function watchPage(options: {
  id: string
  ref: AgentPageRef
  /** Put the picture on the screen; a picture that fails is skipped. */
  draw: (frame: AgentPageFrame) => Promise<void>
  onDrawn: (frame: AgentPageFrame) => void
  api?: WatchApi
  /** Runs `then` once what was drawn is shown. */
  shown?: (then: () => void) => void
}): PageWatch {
  const { id, ref, draw, onDrawn, api = window.pomade.agentPages, shown = requestAnimationFrame } = options
  let live = true
  /** Main knows the watch: it takes sizes now. */
  let started = false
  let wanted: AgentPageSize | null = null
  let asked = 'own'
  let timer: ReturnType<typeof setTimeout> | undefined

  const nameOf = (size: AgentPageSize | null): string => (size ? `${size.width}x${size.height}` : 'own')
  const ask = (): void => {
    if (!live || !started || nameOf(wanted) === asked) return
    asked = nameOf(wanted)
    void api.size(id, wanted).catch(() => undefined)
  }

  const off = api.onFrame(id, (frame) => {
    void draw(frame)
      .then(
        () => {
          if (live) onDrawn(frame)
        },
        () => undefined
      )
      .then(() =>
        shown(() => {
          if (live) void api.drawn(id)
        })
      )
  })
  void api.watch(id, ref).then(
    () => {
      started = true
      ask()
    },
    () => undefined
  )

  return {
    size: (size) => {
      wanted = size
      clearTimeout(timer)
      // Between two sizes of its own the room is on the move; the first one and the way back do not wait.
      if (size === null || asked === 'own') ask()
      else timer = setTimeout(ask, SETTLE_MS)
    },
    stop: () => {
      live = false
      clearTimeout(timer)
      off()
      void api.unwatch(id)
    }
  }
}
