// Pomade — E-055: what became of the picture a `PictureView` was given: its size once it is drawn, that it
// cannot be drawn, and copying it.

import { useState, type RefObject } from 'react'

import type { Size } from '@shared/pictures'
import { cleanIpcError } from '../../../lib/ipc-errors'
import type { PictureHandle } from './PictureView'

export interface DrawnPicture {
  /** The picture on screen: while a new address loads, still the one before. Null when `src` cannot be drawn. */
  size: Size | null
  /** What is on screen is `src` itself. */
  settled: boolean
  failed: boolean
  onLoad: (size: Size) => void
  onError: () => void
  copyImage: () => void
}

export function useDrawnPicture(
  src: string | null,
  viewRef: RefObject<PictureHandle>,
  toast: (message: string, tone?: 'info' | 'error') => void
): DrawnPicture {
  const [drawn, setDrawn] = useState<{ src: string; size: Size } | null>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const failed = src !== null && failedSrc === src
  const size = failed ? null : (drawn?.size ?? null)
  return {
    size,
    settled: size !== null && drawn?.src === src,
    failed,
    onLoad: (loaded) => {
      if (src !== null) setDrawn({ src, size: loaded })
    },
    onError: () => setFailedSrc(src),
    copyImage: () => {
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
  }
}
