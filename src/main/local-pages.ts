// Pomade — E-054: local html pages — what each one may read, and the private scheme that serves them
// (`local-page:`, on the browser's session only). This is the security boundary for files on this Mac:
// the renderer and the pages decide nothing.
//
// **The reading rules**, always checked on the real path (every link resolved):
// - a page in the workspace reads any file in the workspace;
// - every page reads its own folder and its subfolders;
// - a hidden file or folder is refused, wherever it lies. A page that itself lies inside a hidden
//   folder still reads its own folder: only what is hidden below it is refused.
//
// **Areas.** Pages that may read the same files share an area, the host of their address and so their
// web origin: `workspace` for the pages that read just the workspace, one area per folder for a page
// outside it or inside a hidden folder. A page is therefore another origin to every page with other
// rights: it can neither script it, nor see its address in the tab's history.
//
// **Who may ask.** Two checks, both needed to be served:
// - the *key* in the address, random for each area and each run of Pomade. A page's origin, which its
//   web requests carry, does not hold it. It is the only check for a worker's request, which Electron
//   reports to nobody;
// - the *asking frame* (`allowRequest`): only a frame of the same area loads an image, a script, data
//   or a frame from it, so a website cannot, even one that somehow got the key.
// Navigations are checked in `browser.ts`.
//
// **Whose page asks.** Each request of a browser tab's page carries that tab's mark, a random one that
// main puts on it (`onBeforeSendHeaders`) and no page sees. By it a tab's page, and no other, gets the
// text of the tab's Editor for that one file, and the files it loads are watched for changes
// (`page-files.ts`). A worker's requests, which Electron reports to nobody, have none.

import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, promises as fs, realpathSync } from 'node:fs'
import { basename, dirname, extname, join, normalize, relative, sep } from 'node:path'
import { Readable } from 'node:stream'

import type { CustomScheme, OnBeforeRequestListenerDetails, OnBeforeSendHeadersListenerDetails, Session } from 'electron'

import { isHtmlPath, LOCAL_PAGE_SCHEME, localPageUrl, parseLocalPageUrl, type PageChange } from '@shared/local-pages'
import { MIME } from './mime'
import { PageFiles, readsWhole, signatureOfBytes, signatureOfStat, type Signature } from './page-files'

/** A real origin for `localStorage`, modules and `fetch`; not `corsEnabled`, so a page of any other
 *  origin cannot `fetch` from it at all. */
export const LOCAL_PAGE_SCHEME_PRIVILEGES: CustomScheme = {
  scheme: LOCAL_PAGE_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
}

/** The header that carries a tab's mark. */
const MARK = 'x-pomade-page'

/** What a page may read, in real paths. */
export interface PageRights {
  /** The workspace, for a page inside it. */
  root: string | null
  /** The page's own folder. */
  dir: string
}

/** `path` below `folder`, or null when it is not under it ('' = the folder itself). */
function below(folder: string, path: string): string | null {
  const rel = relative(folder, path)
  return rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith(sep) ? null : rel
}

const hidden = (rel: string): boolean => rel.split(sep).some((name) => name.startsWith('.'))

/** The reading rules for a file at `real` (a real path). */
export function mayRead(real: string, rights: PageRights): boolean {
  return [rights.dir, rights.root].some((folder) => {
    const rel = folder === null ? null : below(folder, real)
    return rel !== null && !hidden(rel)
  })
}

/** Resolve every link in `path`. What does not exist is kept as written below its deepest existing
 *  folder, so a missing file is judged by the same rules as an existing one. */
export function realPathOf(path: string): string {
  const missing: string[] = []
  let at = normalize(path)
  for (;;) {
    try {
      return join(realpathSync.native(at), ...missing)
    } catch {
      const up = dirname(at)
      if (up === at) return normalize(path)
      missing.unshift(basename(at))
      at = up
    }
  }
}

/** The rights of the page at `real`, with the workspace at `root` (both real paths). */
export function rightsOf(real: string, root: string | null): PageRights {
  const inside = root !== null && below(root, real) !== null
  return { root: inside ? root : null, dir: dirname(real) }
}

interface Area {
  key: string
  rights: PageRights
}

export class LocalPages {
  private areas = new Map<string, Area>()
  private areasRoot: string | null = null

  /** The browser tabs' pages by the id of their web contents, and by their mark. */
  private pages = new Map<number, { mark: string; files: PageFiles }>()
  private byMark = new Map<string, PageFiles>()

  /** `getRoot` — the open workspace's folder; `pageChanged` — something happened to the files
   *  that the page of these web contents was made from. */
  constructor(
    private getRoot: () => string | null,
    private pageChanged: (webContentsId: number, change: PageChange) => void = () => {}
  ) {}

  /** The files of the page in the web contents `id`, from its first use to `closePage`. */
  page(id: number): PageFiles {
    return this.known(id).files
  }

  private known(id: number): { mark: string; files: PageFiles } {
    let page = this.pages.get(id)
    if (!page) {
      page = { mark: randomBytes(24).toString('hex'), files: new PageFiles((change) => this.pageChanged(id, change)) }
      this.pages.set(id, page)
      this.byMark.set(page.mark, page.files)
    }
    return page
  }

  /** The page's tab is gone. */
  closePage(id: number): void {
    const page = this.pages.get(id)
    if (!page) return
    page.files.close()
    this.pages.delete(id)
    this.byMark.delete(page.mark)
  }

  /** The headers of a page's request, with its tab's mark. */
  markRequest(
    details: Pick<OnBeforeSendHeadersListenerDetails, 'url' | 'resourceType' | 'webContentsId' | 'requestHeaders'>
  ): Record<string, string> {
    const { [MARK]: _, ...headers } = details.requestHeaders
    if (details.webContentsId === undefined) return headers
    const { mark, files } = this.known(details.webContentsId)
    const path = details.resourceType === 'mainFrame' ? parseLocalPageUrl(details.url)?.path : undefined
    if (path !== undefined) files.loads(path, realPathOf(path))
    return { ...headers, [MARK]: mark }
  }

  /** The areas issued for the open workspace: another workspace starts with none. */
  private current(): { areas: Map<string, Area>; root: string | null } {
    const open = this.getRoot()
    const root = open === null ? null : realPathOf(open)
    if (root !== this.areasRoot) {
      this.areas = new Map()
      this.areasRoot = root
    }
    return { areas: this.areas, root }
  }

  /** The address to load the page at the absolute `path` from. */
  addressOf(path: string, suffix = ''): string {
    const { areas, root } = this.current()
    const real = realPathOf(path)
    const own = rightsOf(real, root)
    // Its own folder adds nothing for a page that no hidden folder holds: it shares the workspace's area.
    const shared = own.root !== null && mayRead(own.dir, { root: own.root, dir: own.root })
    const rights: PageRights = shared ? { root: own.root, dir: own.root! } : own
    const area = shared ? 'workspace' : `f-${createHash('sha256').update(own.dir).digest('hex').slice(0, 32)}`
    let known = areas.get(area)
    if (!known) areas.set(area, (known = { key: randomBytes(24).toString('hex'), rights }))
    return localPageUrl(area, known.key, normalize(path), suffix)
  }

  /** The area `url` was issued for; null for an address Pomade did not issue. */
  private areaOf(url: string): Area | null {
    const page = parseLocalPageUrl(url)
    const area = page ? this.current().areas.get(page.area) : undefined
    return area && page && area.key === page.key ? area : null
  }

  isIssued(url: string): boolean {
    return this.areaOf(url) !== null
  }

  async serve(request: Request): Promise<Response> {
    const page = parseLocalPageUrl(request.url)
    const area = this.areaOf(request.url)
    if (!page || !area || page.path.includes('\0')) return refused()
    if (request.method !== 'GET' && request.method !== 'HEAD') return refused()
    const origin = request.headers.get('origin')
    if (origin !== null && origin !== `${LOCAL_PAGE_SCHEME}://${page.area}`) return refused()

    const real = realPathOf(page.path)
    if (!mayRead(real, area.rights)) return refused()
    const files = this.byMark.get(request.headers.get(MARK) ?? '')
    const held = files?.heldAt(real) ?? null
    if (held !== null) {
      files?.served(real, signatureOfBytes(held))
      return new Response(held, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } })
    }
    files?.reads(real)
    try {
      const st = await fs.stat(real)
      if (!st.isFile()) throw new Error('not a file')
      return await fileResponse(real, st, request, (signature) => files?.served(real, signature))
    } catch {
      files?.served(real, null)
      return missing()
    }
  }

  /** Whether the asking frame may load `details.url` (the second check above). A page's own
   *  navigation is `browser.ts`'s to judge; a frame inside a page belongs to the page around it. */
  allowRequest(details: Pick<OnBeforeRequestListenerDetails, 'url' | 'resourceType' | 'frame'>): boolean {
    if (details.resourceType === 'mainFrame') return true
    const page = parseLocalPageUrl(details.url)
    if (!page) return false
    try {
      const asking = details.resourceType === 'subFrame' ? details.frame?.parent : details.frame
      // No frame: one that is already gone, whose answer reaches nobody.
      return !!asking && asking.origin === `${LOCAL_PAGE_SCHEME}://${page.area}`
    } catch {
      return false
    }
  }

  /** Serve the scheme in the browser's session. */
  register(session: Session): void {
    session.protocol.handle(LOCAL_PAGE_SCHEME, (request) => this.serve(request))
    session.webRequest.onBeforeRequest({ urls: [`${LOCAL_PAGE_SCHEME}://*/*`] }, (details, callback) =>
      callback({ cancel: !this.allowRequest(details) })
    )
    session.webRequest.onBeforeSendHeaders({ urls: [`${LOCAL_PAGE_SCHEME}://*/*`] }, (details, callback) =>
      callback({ requestHeaders: this.markRequest(details) })
    )
  }
}

const plain = (status: number, text: string): Response =>
  new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-cache' } })
const refused = (): Response => plain(403, 'Pomade does not let this page read this file.')
const missing = (): Response => plain(404, 'There is no such file.')

async function fileResponse(
  real: string,
  st: { size: number; mtimeMs: number },
  request: Request,
  served: (signature: Signature) => void
): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': MIME[extname(real).toLowerCase()] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
    'accept-ranges': 'bytes'
  }
  const bytes = readsWhole(real, st.size) ? new Uint8Array(await fs.readFile(real)) : null
  served(bytes ? signatureOfBytes(bytes) : signatureOfStat(st))
  if (bytes && isHtmlPath(real)) {
    headers['content-type'] = htmlType(bytes)
    return new Response(request.method === 'HEAD' ? null : bytes, { headers })
  }
  const size = bytes?.length ?? st.size
  const range = byteRange(request.headers.get('range'), size)
  if (range === 'invalid') return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
  const { start, end } = range ?? { start: 0, end: size - 1 }
  headers['content-length'] = String(end - start + 1)
  if (range) headers['content-range'] = `bytes ${start}-${end}/${size}`
  const status = range ? 206 : 200
  if (request.method === 'HEAD' || size === 0) return new Response(null, { status, headers })
  const body = bytes
    ? bytes.subarray(start, end + 1)
    : (Readable.toWeb(createReadStream(real, { start, end })) as unknown as ReadableStream)
  return new Response(body, { status, headers })
}

/** A page that is valid UTF-8 is said to be, so one that names no encoding shows its text right;
 *  any other keeps the encoding it names itself. */
export function htmlType(bytes: Uint8Array): string {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return 'text/html; charset=utf-8'
  } catch {
    return 'text/html'
  }
}

/** One `Range: bytes=…` (a video or sound seeking); null when none is asked for or it asks for
 *  several (the whole file answers those). */
export function byteRange(header: string | null, size: number): { start: number; end: number } | 'invalid' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '')
  if (!m || (m[1] === '' && m[2] === '')) return null
  const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1])
  const end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  return start > end || start >= size ? 'invalid' : { start, end }
}
