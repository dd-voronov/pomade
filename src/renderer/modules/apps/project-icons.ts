// Pomade — T-408: a project's or group's icon as the Host API gives it (`ProjectIcon`,
// docs/HOST-API.md §4 "project.read"): what the Projects panel draws (`ProjectIcon` / `GroupIcon`),
// in a form an app's frame can draw under its own sandbox.
//
//   emoji glyph          → { kind: 'emoji', text }
//   library mark (lib:…) → { kind: 'picture', url: <SVG data: URL>, tint: true } — drawn in the app's colour
//   chosen picture       → { kind: 'picture', url: <WebP data: URL>, tint: false } — a square of
//                          PROJECT_ICON_PICTURE_SIZE px, cropped to its middle as the panel crops it
//   none, or a picture that does not load, or an unknown library id → null (the panel's default glyph)
//
// A `data:` URL loads in any frame whatever its origin, from a backend too, and needs no key of
// Pomade's; the square keeps the size small whatever the user picked. Pictures are made once per
// file and kept for the run.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PROJECT_ICON_PICTURE_SIZE, type ProjectIcon } from 'pomade-kit/protocol'

import { getLibraryIcon, isLibraryIcon } from '../projects-panel/icon-library'

/** What decides a project's or group's icon: its emoji or library id (`icon`), else its picture (`image`). */
export interface IconOwner {
  icon?: string
  image?: string
}

/** The icon's source as one string: equal strings, the same icon. `''` = none. */
export function iconKey(owner: IconOwner): string {
  if (owner.icon) return `icon:${owner.icon}`
  if (owner.image) return `image:${owner.image}`
  return ''
}

/** A library mark as a standalone SVG `data:` URL; null for an unknown id. */
export function libraryMarkUrl(id: string): string | null {
  const mark = getLibraryIcon(id)
  if (!mark) return null
  const svg = renderToStaticMarkup(
    createElement('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 24 24' }, mark.render())
  )
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/** The picture at the workspace-relative `path` as a square WebP `data:` URL; null when it does not load. */
async function squarePicture(path: string): Promise<string | null> {
  const img = new Image()
  img.src = await window.pomade.fs.readDataUrl(path)
  await img.decode()
  const size = PROJECT_ICON_PICTURE_SIZE
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.imageSmoothingQuality = 'high'
  const w = img.naturalWidth
  const h = img.naturalHeight
  // An SVG without a size of its own fills the square.
  if (w === 0 || h === 0) ctx.drawImage(img, 0, 0, size, size)
  else {
    const side = Math.min(w, h)
    ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size)
  }
  return canvas.toDataURL('image/webp', 0.9)
}

const pictures = new Map<string, Promise<string | null>>()

function pictureOf(path: string): Promise<string | null> {
  let made = pictures.get(path)
  if (!made) {
    made = squarePicture(path).catch(() => null)
    // A picture that did not load is tried again next time: the file may be there by then.
    void made.then((url) => {
      if (url === null) pictures.delete(path)
    })
    pictures.set(path, made)
  }
  return made
}

/** The icon of one project or group. */
export async function loadIcon(owner: IconOwner): Promise<ProjectIcon | null> {
  if (owner.icon) {
    if (!isLibraryIcon(owner.icon)) return { kind: 'emoji', text: owner.icon }
    const url = libraryMarkUrl(owner.icon)
    return url ? { kind: 'picture', url, tint: true } : null
  }
  if (owner.image) {
    const url = await pictureOf(owner.image)
    return url ? { kind: 'picture', url, tint: false } : null
  }
  return null
}

/** The icons of every owner, looked up by `iconKey`; pictures are made at once. */
export async function loadIcons(owners: readonly IconOwner[]): Promise<(owner: IconOwner) => ProjectIcon | null> {
  const byKey = new Map<string, ProjectIcon | null>()
  const keyed = new Map(owners.map((o) => [iconKey(o), o]))
  await Promise.all([...keyed].map(async ([key, owner]) => byKey.set(key, await loadIcon(owner))))
  return (owner) => byKey.get(iconKey(owner)) ?? null
}
