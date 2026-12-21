// Pomade — E-055: what the picture popup shows. Whoever has pictures to show calls `showPictures` with a
// list and the one to start at; the popup (`PicturePopup.tsx`, one for the window) knows nothing of where
// they come from.

import { create } from 'zustand'

export interface PopupPicture {
  /** As a document tab names a file: relative to the workspace, or absolute outside it. */
  path: string
}

export interface PopupRequest {
  id: number
  pictures: readonly PopupPicture[]
  start: number
  /** What had the keyboard when the popup opened. */
  focused: Element | null
  /** Puts the keyboard back, for an opener that `focused` alone does not serve. */
  returnFocus?: () => void
}

let requests = 0

export const usePicturePopup = create<{ request: PopupRequest | null }>(() => ({ request: null }))

/** Show `pictures` over the window, `start` (an index) first. */
export function showPictures(
  pictures: readonly PopupPicture[],
  { start = 0, returnFocus }: { start?: number; returnFocus?: () => void } = {}
): void {
  if (pictures.length === 0) return
  usePicturePopup.setState({
    request: {
      id: ++requests,
      pictures,
      start: Math.min(Math.max(0, start), pictures.length - 1),
      focused: document.activeElement,
      returnFocus
    }
  })
}

export function hidePictures(): void {
  usePicturePopup.setState({ request: null })
}
