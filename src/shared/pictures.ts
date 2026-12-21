// Pomade — E-055: pictures, the pure half shared by main and the renderer: which files are pictures,
// the address a picture is drawn from, and the zoom arithmetic of the picture view.
//
// A picture is drawn by an `<img>` from its **address**, `pomade-picture://<key>/<path>?v=…`, which main
// issues and serves (`main/pictures.ts`), so its bytes never cross IPC. The key is random for each run
// of Pomade: a page or an app without it can load no picture. `v` names the file's state on disk, so a
// picture on screen stays as it is until the renderer asks for a new address.
//
// An earlier version of a picture has an address of its own, `pomade-picture://<key>/<name>?v=…&version=…`.
// It names the version as the store that keeps it does (`PictureVersionRef`), and main looks it up there
// again when it serves it (`main/picture-versions.ts`).

import type { RevisionInfo } from './compare'

export const PICTURE_SCHEME = 'pomade-picture'

/** The one list of the files Pomade shows as a picture: what Chromium's `<img>` draws. */
export const PICTURE_EXTS: ReadonlySet<string> = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'avif',
  'bmp',
  'ico'
])

const extOf = (path: string): string => /[^/]\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? ''

export function isPicturePath(path: string): boolean {
  return PICTURE_EXTS.has(extOf(path))
}

/** A picture that is text as well: the Editor's Raw shows and edits it. */
export function isSvgPath(path: string): boolean {
  return extOf(path) === 'svg'
}

/** A picture that is no text: its bytes are never read as a text, nor sent over IPC. */
export function isRasterPath(path: string): boolean {
  return isPicturePath(path) && !isSvgPath(path)
}

/** Build the address of the absolute `path` (main only: the renderer cannot know the key). */
export function pictureUrl(key: string, path: string, version: string): string {
  return `${PICTURE_SCHEME}://${key}${path.split('/').map(encodeURIComponent).join('/')}?v=${encodeURIComponent(version)}`
}

/** A version of a picture, by the store that keeps it. Paths are workspace-relative. */
export type PictureVersionRef =
  /** The file at a commit (`rev` = a hash, or `HEAD`). */
  | { kind: 'rev'; repo: string; rev: string; path: string }
  /** One side of an open conflict on the file. */
  | { kind: 'conflict'; repo: string; path: string; side: 'theirs' | 'yours' }
  /** A local version (`localHistory.list`) of a picture that is no text. */
  | { kind: 'snapshot'; path: string; id: string }
  /** What the file held when its changes were discarded (`recovery.pictureCopies`). */
  | { kind: 'discarded'; path: string; id: string }

/** What there is of a version. `absent`: the file did not exist in it; `gone`: the version itself is no
 *  longer kept. */
export type PictureVersion =
  | { kind: 'picture'; src: string; bytes: number; commit?: RevisionInfo }
  | { kind: 'absent'; commit?: RevisionInfo }
  | { kind: 'too-big'; size: number; commit?: RevisionInfo }
  | { kind: 'gone' }

/** The largest version that is drawn: main holds a version whole while it serves it. A file on disk is
 *  streamed and has no limit. */
export const PICTURE_VERSION_MAX_BYTES = 32 * 1024 * 1024

/** What `pictures.restore` did: the version took the place of another picture, is on disk where none was, or
 *  was there already. */
export type PictureRestore = 'restored' | 'created' | 'same'

/** Pomade put a version in place of the picture at the workspace-relative `path`; the file's time now. */
export interface PictureRestored {
  path: string
  mtimeMs: number
}

/** Build the address of a version (main only). `state` names its content in the store. */
export function pictureVersionUrl(key: string, ref: PictureVersionRef, state: string): string {
  const name = encodeURIComponent(ref.path.slice(ref.path.lastIndexOf('/') + 1))
  return `${PICTURE_SCHEME}://${key}/${name}?${new URLSearchParams({ v: state, version: JSON.stringify(ref) }).toString()}`
}

/** What a picture address names, a file or a version (`ref` is as the address has it: unchecked); null for
 *  any other address. */
export function parsePictureUrl(
  url: string
): { key: string; path: string } | { key: string; version: { ref: unknown; state: string } } | null {
  try {
    const u = new URL(url)
    if (u.protocol !== `${PICTURE_SCHEME}:`) return null
    const version = u.searchParams.get('version')
    if (version !== null) {
      return { key: u.hostname, version: { ref: JSON.parse(version) as unknown, state: u.searchParams.get('v') ?? '' } }
    }
    return { key: u.hostname, path: decodeURIComponent(u.pathname) }
  } catch {
    return null
  }
}

/** The picture `step` places from `current` among `names` (a folder's pictures, in order), round the
 *  ends. A `current` that is gone from the folder steps from where it would stand. Null when there is no
 *  other picture. */
export function pictureAt(names: readonly string[], current: string, step: number): string | null {
  const others = names.filter((n) => n !== current)
  if (others.length === 0) return null
  const known = names.indexOf(current)
  if (known >= 0) return names[(((known + step) % names.length) + names.length) % names.length]
  const next = names.findIndex((n) => n.localeCompare(current) > 0)
  const at = (next < 0 ? names.length : next) + (step > 0 ? step - 1 : step)
  return names[((at % names.length) + names.length) % names.length]
}

// ─── Zoom ─────────────────────────────────────────────────────────────────────

export interface Size {
  width: number
  height: number
}

/** How a picture is shown: fitted to its place, or at a scale (1 = one pixel of the picture is one
 *  pixel of the window). */
export type PictureZoom = 'fit' | number

const LEVELS = [0.05, 0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16]
const MAX_SCALE = LEVELS[LEVELS.length - 1]

/** The scale that fits a picture of `size` into `room`, never above 1. */
export function fitScale(size: Size, room: Size): number {
  if (size.width <= 0 || size.height <= 0) return 1
  return Math.min(1, Math.max(0, room.width) / size.width, Math.max(0, room.height) / size.height)
}

/** The smallest scale to zoom out to: the first level, or the fitted scale of a picture larger still. */
const minScale = (fit: number): number => Math.min(LEVELS[0], fit)

/** The level next to `scale`, which may lie between two; `fit` is the picture's fitted scale. */
export function zoomLevel(scale: number, step: 1 | -1, fit: number): number {
  const near = 0.001
  if (step > 0) return LEVELS.find((l) => l > scale + near) ?? MAX_SCALE
  return LEVELS.filter((l) => l < scale - near).pop() ?? minScale(fit)
}

/** `scale` times `factor` (a pinch), within the limits. */
export function pinchScale(scale: number, factor: number, fit: number): number {
  return Math.min(MAX_SCALE, Math.max(minScale(fit), scale * factor))
}

export function zoomLabel(zoom: PictureZoom): string {
  if (zoom === 'fit') return 'Fit'
  const percent = zoom * 100
  return `${percent < 10 ? Number(percent.toFixed(1)) : Math.round(percent)}%`
}
