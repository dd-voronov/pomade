// Pomade — E-027 app overlay state (docs/HOST-API.md §1 `shortcuts` and `quickActions`,
// action `overlay`; §4 `overlay`). At most one overlay is open at a time: one app's overlay frame, over the active
// tab — opened by its shortcut or quick action, or by its own tab or panel frame (`overlay.open`). The element
// that gets focus back when it closes is kept (module-level, never in reactive state): the frame
// that called `overlay.open`, else the element that had focus when the user opened it — a
// terminal, an editor, another app's frame. A tab opened while the overlay is open takes the focus
// instead, once it closes (`focusOnClose`): the element it would go back to is no longer in front.

import type { OverlayAnchor } from 'pomade-kit/protocol'
import { create } from 'zustand'

import { giveKeyboard } from './page-keyboard'

/** What the user opened an overlay with: one of the app's shortcuts or quick actions, by its manifest id. */
export interface OverlayOpener {
  kind: 'shortcut' | 'quick-action'
  id: string
}

export interface OpenOverlay {
  appId: string
  /** The shortcut or quick action that opened it; absent when the app's frame opened it (`overlay.open`). */
  openedBy?: OverlayOpener
  route: string
  /** The frame height the app asked for (px, before Pomade's clamp); absent = the default. */
  height?: number
  anchor: OverlayAnchor
  /** Bumped per open: a new open is a new frame. */
  seq: number
}

export interface ShowOptions {
  /** The shortcut or quick action that opens it: its overlay already open at `route` is only refocused. */
  openedBy?: OverlayOpener
  height?: number
  /** Default `"center"`. */
  anchor?: OverlayAnchor
  /** The `<iframe>` of the frame that called `overlay.open`: focus returns to it on close. */
  opener?: HTMLElement
}

interface OverlayState {
  open: OpenOverlay | null
  /** Open `appId`'s overlay at `route` — for a shortcut or a quick action (`openedBy`: its overlay already
   *  open there is only refocused), or for the app's own frame (always a fresh frame at `route`, replacing
   *  whatever overlay is open). */
  show: (appId: string, route: string, options?: ShowOptions) => void
  /** The open overlay's frame asks for another height (px, before Pomade's clamp). */
  resize: (height: number) => void
  /** Close the overlay and return focus where it was — or, when a tab was opened meanwhile, hand it
   *  to that tab. */
  close: () => void
  /** A tab was opened while the overlay is open: when it closes, `take` gives that tab the focus
   *  instead of returning it where it was. The overlay keeps the keyboard until then. The last
   *  tab opened wins. */
  focusOnClose: (take: () => void) => void
}

let returnFocus: HTMLElement | null = null
let handOff: (() => void) | null = null
let seq = 0
/** Set by the mounted overlay frame: refocus it (a repeated shortcut press or click). */
let refocusOpen: (() => void) | null = null

export function setOverlayRefocus(fn: (() => void) | null): void {
  refocusOpen = fn
}

export const useOverlayStore = create<OverlayState>((set, get) => ({
  open: null,
  show: (appId, route, options = {}) => {
    const { openedBy, height, anchor = 'center', opener } = options
    const cur = get().open
    const again = cur?.openedBy && openedBy && cur.openedBy.kind === openedBy.kind && cur.openedBy.id === openedBy.id
    if (again && cur.appId === appId && cur.route === route) {
      refocusOpen?.()
      return
    }
    // Replacing another overlay keeps the focus target of the first open.
    if (!cur) {
      const active = document.activeElement
      returnFocus = opener ?? (active instanceof HTMLElement && active !== document.body ? active : null)
      handOff = null
    }
    set({
      open: {
        appId,
        ...(openedBy !== undefined ? { openedBy } : {}),
        route,
        ...(height !== undefined ? { height } : {}),
        anchor,
        seq: ++seq
      }
    })
  },
  resize: (height) => {
    const cur = get().open
    if (cur && cur.height !== height) set({ open: { ...cur, height } })
  },
  close: () => {
    if (!get().open) return
    set({ open: null })
    const target = returnFocus
    const take = handOff
    returnFocus = null
    handOff = null
    if (take) take()
    else if (target?.isConnected) giveKeyboard(target)
  },
  focusOnClose: (take) => {
    if (get().open) handOff = take
  }
}))
