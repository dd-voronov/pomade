// Pomade — T-401: apps' screens (docs/HOST-API.md §4 `screen`). A screen is an app's own view that
// takes the whole area beside the Projects panel: the icon strip, the side panel and the tabs give
// way while it is in front, and come back as they were when a project is brought forward
// (`useWorkspaceStore.setActiveProject` calls `leave`). Each screen frame — one per (app, screen,
// key) — stays mounted for the run once opened, hidden while another place is in front, so the app
// keeps its state; `close` (the frame's `screen.close`) is the only way one goes. Not persisted:
// after a restart a project is in front and the app opens its screen again.

import { create } from 'zustand'

/** One screen frame Pomade keeps. */
export interface ScreenFrame {
  /** `<appId>/<screen>/<key>` — one frame per (app, screen, key); `key` "" for the unkeyed frame. */
  id: string
  appId: string
  /** A manifest `screens` id. */
  screen: string
  /** A keyed frame's key; absent for the screen's unkeyed frame. */
  key?: string
  /** The route Pomade last gave the frame (`route.changed` when it moves). */
  route: string
}

interface ScreenState {
  /** Every screen frame opened this run, in the order they were first opened. */
  frames: ScreenFrame[]
  /** The id of the screen frame in front; null = a project is in front. */
  shown: string | null
  /** Bring `appId`'s `screen` (its `key` frame) in front: a frame opened before comes back as it was
   *  left, navigated only when `route` is given; a new one opens at `route`, else "". */
  open: (appId: string, screen: string, key: string | undefined, route: string | undefined) => void
  /** A project comes in front: the screen in front, if any, is hidden (and kept). */
  leave: () => void
  /** The frame goes away; when it was in front, the project comes back. */
  close: (id: string) => void
}

export function screenFrameId(appId: string, screen: string, key: string | undefined): string {
  return `${appId}/${screen}/${key ?? ''}`
}

export const useScreenStore = create<ScreenState>((set, get) => ({
  frames: [],
  shown: null,
  open: (appId, screen, key, route) => {
    const id = screenFrameId(appId, screen, key)
    const { frames } = get()
    const known = frames.find((f) => f.id === id)
    if (!known) {
      const frame: ScreenFrame = { id, appId, screen, ...(key !== undefined ? { key } : {}), route: route ?? '' }
      set({ frames: [...frames, frame], shown: id })
      return
    }
    set({
      frames: route === undefined || route === known.route ? frames : frames.map((f) => (f === known ? { ...f, route } : f)),
      shown: id
    })
  },
  leave: () => {
    if (get().shown !== null) set({ shown: null })
  },
  close: (id) => {
    const { frames, shown } = get()
    if (!frames.some((f) => f.id === id)) return
    set({ frames: frames.filter((f) => f.id !== id), shown: shown === id ? null : shown })
  }
}))
