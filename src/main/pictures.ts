// Pomade — E-055: serves the pictures the renderer draws (`shared/pictures.ts` has the address). The
// scheme is on Pomade's own session, which the apps' frames share, so an address proves with its key that
// it was issued to the renderer. Only picture files are served, inside the workspace or outside it, as
// the Editor opens both; an `<img>` runs no script of an SVG and loads nothing for it. An earlier version is
// served from the store that keeps it (`picture-versions.ts`), by an address of the same scheme and key.

import { randomBytes } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import { extname, normalize } from 'node:path'
import { Readable } from 'node:stream'

import { clipboard, ClipboardItem, protocol, type CustomScheme, type ipcMain, type WebContents } from 'electron'

import type { ZoomStep } from '@shared/browser'
import { CH, EV } from '@shared/ipc-api'
import {
  isPicturePath,
  parsePictureUrl,
  PICTURE_SCHEME,
  PICTURE_VERSION_MAX_BYTES,
  pictureUrl,
  pictureVersionUrl,
  type PictureVersion
} from '@shared/pictures'

import { defineHandler } from './ipc'
import { MIME } from './mime'
import { restorePicture } from './picture-restore'
import { findPictureVersion } from './picture-versions'
import { abs, requireAbs } from './ws-path'

/** `corsEnabled` with the answer's `access-control-allow-origin`: the renderer reads a drawn picture's
 *  pixels back to copy it. */
export const PICTURE_SCHEME_PRIVILEGES: CustomScheme = {
  scheme: PICTURE_SCHEME,
  privileges: { standard: true, secure: true, corsEnabled: true, stream: true }
}

const key = randomBytes(24).toString('hex')

const notFound = (): Response => new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } })

const headersFor = (path: string, size: number): Record<string, string> => ({
  'content-type': MIME[extname(path).toLowerCase()],
  'content-length': String(size),
  'cache-control': 'no-store',
  'access-control-allow-origin': '*'
})

async function serveVersion({ ref, state }: { ref: unknown; state: string }): Promise<Response> {
  const found = await findPictureVersion(ref)
  if (found.kind !== 'kept' || found.state !== state || found.size > PICTURE_VERSION_MAX_BYTES) return notFound()
  const bytes = await found.read()
  return bytes ? new Response(new Uint8Array(bytes), { headers: headersFor(found.ref.path, bytes.length) }) : notFound()
}

export async function servePicture(request: Request): Promise<Response> {
  const picture = parsePictureUrl(request.url)
  if (!picture || picture.key !== key || request.method !== 'GET') return notFound()
  try {
    if ('version' in picture) return await serveVersion(picture.version)
    if (!isPicturePath(picture.path)) return notFound()
    const st = await fs.stat(picture.path)
    if (!st.isFile()) return notFound()
    const headers = headersFor(picture.path, st.size)
    if (st.size === 0) return new Response(null, { headers })
    return new Response(Readable.toWeb(createReadStream(picture.path)) as unknown as ReadableStream, { headers })
  } catch {
    return notFound()
  }
}

/** The address of the picture at `path` (workspace-relative, or absolute) as it is on disk now. */
export async function pictureAddress(path: string): Promise<{ src: string; bytes: number }> {
  const target = path.startsWith('/') ? normalize(requireAbs(path)) : abs(path)
  if (!isPicturePath(target)) throw new Error(`Not a picture: ${path}`)
  const st = await fs.stat(target)
  return { src: pictureUrl(key, target, `${st.mtimeMs}-${st.size}`), bytes: st.size }
}

/** The address of an earlier version, or why it has none. */
async function pictureVersion(ref: unknown): Promise<PictureVersion> {
  const found = await findPictureVersion(ref)
  if (found.kind !== 'kept') return found
  const { size, commit } = found
  if (size > PICTURE_VERSION_MAX_BYTES) return { kind: 'too-big', size, commit }
  return { kind: 'picture', src: pictureVersionUrl(key, found.ref, found.state), bytes: size, commit }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Put a PNG on the clipboard. A test run keeps it in `globalThis.__pomadeCopiedPicture` instead: the
 *  clipboard is the whole Mac's. */
async function copyPicture(png: ArrayBuffer): Promise<void> {
  const bytes = Buffer.from(png)
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('Not a PNG')
  if (process.env.NODE_ENV === 'test') {
    ;(globalThis as { __pomadeCopiedPicture?: Buffer }).__pomadeCopiedPicture = bytes
    return
  }
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })])
}

/** The renderer whose picture has the keyboard, for the application menu's zoom items. */
let zooming: WebContents | null = null
const heard = new WeakSet<WebContents>()

/** Zoom the picture that has the keyboard; false when none has. */
export function zoomPicture(step: ZoomStep): boolean {
  if (!zooming || zooming.isDestroyed()) return false
  zooming.send(EV.pictureZoom, step)
  return true
}

function takeZoom(renderer: WebContents, on: boolean): void {
  zooming = on ? renderer : null
  if (heard.has(renderer)) return
  heard.add(renderer)
  // A renderer that reloaded shows no picture yet, and never gave the keys back.
  renderer.on('did-navigate', () => (zooming = null))
}

export function registerPictures(ipc: typeof ipcMain): void {
  defineHandler(ipc, CH.pictures.address, (_e, path) => pictureAddress(path))
  defineHandler(ipc, CH.pictures.version, (_e, ref) => pictureVersion(ref))
  defineHandler(ipc, CH.pictures.copy, (_e, png) => copyPicture(png))
  defineHandler(ipc, CH.pictures.takeZoom, (e, on) => takeZoom(e.sender, on))
  defineHandler(ipc, CH.pictures.restore, (_e, path, ref) => restorePicture(path, ref))
}

/** Run AFTER app `ready`. */
export function startPictures(): void {
  protocol.handle(PICTURE_SCHEME, servePicture)
}
