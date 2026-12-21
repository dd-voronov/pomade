// Pomade — E-055: one picture, drawn, fitted and zoomed. It knows nothing of tabs or files: a caller gives
// it an address (`pictures.address`, or a data URL) and holds the zoom, so two views can share one. It
// carries no header; `PictureControls` has the parts of one.
//
// The picture is an `<img>`, so an SVG runs no script and loads nothing, and Chromium decodes and scales a
// large one off the main thread. While a new address loads, the picture on screen stays.

import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'

import { fitScale, pinchScale, zoomLevel, type PictureZoom, type Size } from '@shared/pictures'
import styles from './Picture.module.css'

/** The free space kept around a fitted picture, each side (`.stage` has the same padding). */
const MARGIN = 24
/** How far a pinch or a Ctrl+wheel notch zooms. */
const PINCH_SPEED = 0.01

export interface PictureHandle {
  /** One zoom level in or out, about the middle of the view. */
  zoomBy(step: 1 | -1): void
  /** Fit ⇄ 100%. */
  toggleZoom(): void
  /** The picture at its own size, as PNG. */
  png(): Promise<Blob>
  focus(): void
  /** The element that scrolls. */
  scroller(): HTMLElement | null
}

/** A place on screen and the point of the picture under it (0…1), which stays there as the zoom changes. */
interface Anchor {
  x: number
  y: number
  fx: number
  fy: number
}

export const PictureView = forwardRef<
  PictureHandle,
  {
    /** Null while the caller has no address yet. */
    src: string | null
    alt: string
    zoom: PictureZoom
    onZoom: (zoom: PictureZoom) => void
    /** The size of a picture shown beside this one in as much room: `fit` is then the scale both fit at. */
    fitWith?: Size | null
    /** The picture is on screen; its own size. */
    onLoad?: (size: Size) => void
    /** What is at `src` cannot be drawn. */
    onError?: () => void
  }
>(function PictureView({ src, alt, zoom, onZoom, fitWith, onLoad, onError }, ref) {
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [size, setSize] = useState<Size | null>(null)
  const [room, setRoom] = useState<Size>({ width: 0, height: 0 })
  const anchorRef = useRef<Anchor | null>(null)

  useLayoutEffect(() => {
    const el = scrollerRef.current!
    // The box without its scrollbars' effect: a fitted picture has none.
    const measure = (): void => {
      const box = el.getBoundingClientRect()
      if (box.width > 0) setRoom({ width: box.width, height: box.height })
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const fitOf = (s: Size): number => fitScale(s, { width: room.width - 2 * MARGIN, height: room.height - 2 * MARGIN })
  const fit = size ? Math.min(fitOf(size), fitWith ? fitOf(fitWith) : 1) : 1
  const scale = zoom === 'fit' ? fit : zoom

  /** Change the zoom about a place on screen, the middle of the view when none is given. */
  const change = (next: PictureZoom, at?: { clientX: number; clientY: number }): void => {
    const img = imgRef.current?.getBoundingClientRect()
    if (img?.width && img.height && (next === 'fit' ? fit : next) !== scale) {
      const view = scrollerRef.current!.getBoundingClientRect()
      const x = at?.clientX ?? view.left + view.width / 2
      const y = at?.clientY ?? view.top + view.height / 2
      anchorRef.current = { x, y, fx: (x - img.left) / img.width, fy: (y - img.top) / img.height }
    }
    onZoom(next)
  }
  const toggle = (at?: { clientX: number; clientY: number }): void => change(zoom === 'fit' ? 1 : 'fit', at)
  const latest = useRef({ scale, fit, change, toggle })
  latest.current = { scale, fit, change, toggle }

  useLayoutEffect(() => {
    const anchor = anchorRef.current
    const box = imgRef.current?.getBoundingClientRect()
    anchorRef.current = null
    if (!anchor || !box) return
    const el = scrollerRef.current!
    el.scrollLeft += box.left + anchor.fx * box.width - anchor.x
    el.scrollTop += box.top + anchor.fy * box.height - anchor.y
  }, [scale])

  // Not a React prop: React's wheel listeners are passive, and Chromium would scroll as well.
  useEffect(() => {
    const el = scrollerRef.current!
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const now = latest.current
      now.change(pinchScale(now.scale, Math.exp(-e.deltaY * PINCH_SPEED), now.fit), e)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      zoomBy: (step) => {
        const now = latest.current
        now.change(zoomLevel(now.scale, step, now.fit))
      },
      toggleZoom: () => latest.current.toggle(),
      png: () => pngOf(imgRef.current),
      focus: () => scrollerRef.current?.focus({ preventScroll: true }),
      scroller: () => scrollerRef.current
    }),
    []
  )

  return (
    <div ref={scrollerRef} className={styles.scroller} tabIndex={-1} data-testid="picture-view" data-zoom={zoom}>
      <div className={styles.stage}>
        {src !== null && (
          <img
            ref={imgRef}
            className={styles.picture}
            // Its pixels may be read back (`png`), which another origin's may not.
            crossOrigin="anonymous"
            decoding="async"
            draggable={false}
            data-testid="picture"
            alt={alt}
            src={src}
            style={
              size
                ? { width: Math.max(1, Math.floor(size.width * scale)), height: Math.max(1, Math.floor(size.height * scale)) }
                : { visibility: 'hidden' }
            }
            onDoubleClick={toggle}
            onLoad={(e) => {
              const { naturalWidth: width, naturalHeight: height } = e.currentTarget
              if (width === 0 || height === 0) return onError?.()
              setSize({ width, height })
              onLoad?.({ width, height })
            }}
            onError={() => onError?.()}
          />
        )}
      </div>
    </div>
  )
})

async function pngOf(img: HTMLImageElement | null): Promise<Blob> {
  if (!img?.naturalWidth) throw new Error('The picture is not loaded')
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('The picture is too large to copy')
  context.drawImage(img, 0, 0, canvas.width, canvas.height)
  const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
  if (!png) throw new Error('The picture is too large to copy')
  return png
}
