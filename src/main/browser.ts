// Pomade — E-054: the browser's main-process half. Every page runs in a `<webview>` that the
// renderer's one page component creates; main locks each one as it attaches and watches its guest:
//
// - **The lock** (`will-attach-webview`): no preload of the page's choosing, Node off, context
//   isolation and the sandbox on, web security on, only the browser's own session
//   (`BROWSER_PARTITION`, kept in `<userData>/Partitions/browser`, shared by every project), and only
//   web addresses and local pages Pomade issued an address for (`local-pages.ts`). A page never
//   reaches `window.pomade`, Node or Pomade's own scheme.
// - **The guest**: a page's new-window request opens a tab (`EV.browserOpen`), or a small window when it
//   needs its opener (`page-windows.ts`); what a page asks the Owner is `page-questions.ts`'s. A navigation to
//   anything but a web address or, from a local page, a local file is refused. While a local page's file has
//   unsaved edits, a link that leaves it opens in a new tab. A local page's link to
//   an html file stays in the tab, to any other file it opens that file's usual tab; the chords Pomade never leaves to a page are taken
//   before it (`pageKeyAction`, and Cmd+Shift+B as in the window) — a menu item runs here, the rest
//   goes to the window (`EV.browserPageKey`). The window reports which page's tab has keyboard focus
//   (`browser.pageFocus`), so the application menu's Reload, zoom and Toggle Developer Tools act on that page.
// - **Zoom**: Chromium keeps it per site in the browser's session, for every tab and after a restart.
//   Pomade's window has its own (`zoomWindow`).
// - **The session**: the user agent without Electron's and Pomade's tokens (sites treat it as the
//   Chrome it is); permissions are asked per site (`page-questions.ts`); page icons are
//   fetched in it for the tab strip (`browser.favicon`); its downloads open the Save window and end in
//   a notice (`downloads.ts`). The visited pages (`visited-pages.ts`) are kept beside it, and Clear
//   browser data… empties both (`browser-data.ts`).

import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { promisify } from 'node:util'

import { app, Menu, session, webContents, type BrowserWindow, type IpcMain, type Session, type WebContents } from 'electron'

import { BROWSER_PARTITION, isBrowsableUrl, isLoadableUrl, nextZoom, pageKeyAction, type ZoomStep } from '@shared/browser'
import { CH, EV } from '@shared/ipc-api'
import { fileAddress, isHtmlPath, isLocalPageUrl, LOCAL_PAGE_SCHEME, parseFileAddress, parseLocalPageUrl, type PageChanged } from '@shared/local-pages'
import { commentedPage, type PageCommentsSaid } from '@shared/page-comments'
import type { BrowserOpenRequest, BrowserPageKey } from '@shared/types'
import { listApps } from './app-registry'
import { clearBrowserData } from './browser-data'
import { configStore, recordTestUrl } from './config-store'
import { watchDownloads } from './downloads'
import { defineHandler } from './ipc'
import { LocalPages, realPathOf } from './local-pages'
import { keepShot } from './comments-store'
import { shootArea, tellPageComments, watchPageComments } from './page-comments'
import { answerPermissions, answerQuestion, mayClose, POMADE_WORLD, setSitePermission, sitePermissionsOf, watchQuestions } from './page-questions'
import { readSpot, watchSpots } from './page-quote'
import { savePageAs } from './page-save'
import { allowWindows } from './page-windows'
import { suggestVisited, watchVisits } from './visited-pages'
import { isToggleSidePanel } from './window-shortcuts'
import { safeBroadcast } from './windows'

/** The largest page icon the tab strip takes. */
const FAVICON_MAX_BYTES = 256 * 1024
const FAVICON_TIMEOUT_MS = 10_000

/** The guest id of the page whose browser tab has keyboard focus, as the window reports it. */
let focusedPage: number | null = null

/** The pages on their way to an address: started, and not yet on screen. */
const underWay = new Set<number>()

const localPages = new LocalPages(
  () => configStore.getRoot(),
  (id, change) => safeBroadcast(EV.browserPageChanged, { webContentsId: id, change } satisfies PageChanged)
)

/** The browser's one session. */
export function browserSession(): Session {
  return session.fromPartition(BROWSER_PARTITION)
}

/** The user agent minus the tokens that tell sites this is Electron and Pomade. */
export function cleanUserAgent(ua: string, appName: string): string {
  const name = appName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return ua.replace(new RegExp(`\\s(?:Electron|${name})/\\S+`, 'gi'), '')
}

/** Set the browser's session up and register its IPC. After app `ready`. */
export function registerBrowser(ipc: IpcMain): void {
  const s = browserSession()
  s.setUserAgent(cleanUserAgent(s.getUserAgent(), app.getName()))
  answerPermissions(s)
  localPages.register(s)
  watchDownloads(s)
  defineHandler(ipc, CH.browser.localPage, (_e, path) => localPages.addressOf(path))
  defineHandler(ipc, CH.browser.refresh, (_e, id) => {
    const page = webContents.fromId(id)
    if (!page || underWay.has(id)) return false
    page.reload()
    return true
  })
  defineHandler(ipc, CH.browser.editorText, (_e, id, path, held) =>
    webContents.fromId(id) ? localPages.page(id).setEditorText(path, realPathOf(path), held) : false
  )
  defineHandler(ipc, CH.browser.historyAddress, (_e, id, step) => {
    const history = webContents.fromId(id)?.navigationHistory
    return history?.getEntryAtIndex(history.getActiveIndex() + step)?.url ?? null
  })
  defineHandler(ipc, CH.browser.favicon, (_e, url) => fetchFavicon(url))
  defineHandler(ipc, CH.browser.openFileOutside, (_e, address) => openFileOutside(address))
  defineHandler(ipc, CH.browser.spot, (_e, id) => {
    const page = pages().find((p) => p.id === id)
    return page ? readSpot(page, POMADE_WORLD) : null
  })
  defineHandler(ipc, CH.browser.comments, (_e, id, message) => tellPageComments(id, message))
  defineHandler(ipc, CH.browser.shootArea, async (_e, id) => {
    try {
      const png = await shootArea(id)
      return png && (await keepShot(png))
    } catch (err) {
      console.error('[pomade] no picture of the area:', err)
      return null
    }
  })
  defineHandler(ipc, CH.browser.answer, (_e, id, answer) => answerQuestion(id, answer))
  defineHandler(ipc, CH.browser.mayClose, (_e, id) => mayClose(id))
  defineHandler(ipc, CH.browser.sitePermissions, (_e, id) => sitePermissionsOf(id))
  defineHandler(ipc, CH.browser.setSitePermission, (_e, key, permission, answer) => setSitePermission(key, permission, answer))
  defineHandler(ipc, CH.browser.savePage, (_e, id) => {
    const page = pages().find((p) => p.id === id)
    if (!page) throw new Error('There is nothing to save here.')
    return savePageAs(page, (request) => localPages.serve(request))
  })
  defineHandler(ipc, CH.browser.suggestPages, (_e, text) => suggestVisited(text))
  defineHandler(ipc, CH.browser.clearData, () => clearBrowserData(s))
  defineHandler(ipc, CH.browser.pageFocus, (_e, id) => {
    focusedPage = id
  })
}

/** Open a local html file in the Mac's default browser: the application that opens web addresses, which
 *  need not be the one html files open in. */
async function openFileOutside(address: string): Promise<void> {
  const file = parseFileAddress(address)
  if (!file || !isHtmlPath(file.path)) throw new Error('Only html files open in the default browser.')
  if (!(await stat(file.path).catch(() => null))?.isFile()) throw new Error(`There is no file at ${file.path}`)
  const url = fileAddress(file.path, file.suffix)
  if (recordTestUrl(url)) return
  const { path } = await app.getApplicationInfoForProtocol('https://')
  await promisify(execFile)('/usr/bin/open', ['-a', path, url])
}

/** Lock every `<webview>` the window attaches and watch its guest. The window itself opens no other
 *  window: one would carry Pomade's preload to whatever page it shows. */
export function attachBrowser(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    delete prefs.preload
    prefs.nodeIntegration = false
    prefs.nodeIntegrationInSubFrames = false
    prefs.nodeIntegrationInWorker = false
    prefs.contextIsolation = true
    prefs.sandbox = true
    prefs.webSecurity = true
    prefs.allowRunningInsecureContent = false
    prefs.webviewTag = false
    prefs.navigateOnDragDrop = false
    prefs.safeDialogs = true
    prefs.partition = BROWSER_PARTITION
    // The tag's `allowpopups`: new-window requests reach the guest's window-open handler, which
    // answers every one. (A preference Electron sets on a guest and leaves out of its types.)
    Object.assign(prefs, { disablePopups: false })
    params['partition'] = BROWSER_PARTITION
    const src = params['src'] ?? ''
    if (!isLoadableUrl(src) || (isLocalPageUrl(src) && !localPages.isIssued(src))) event.preventDefault()
  })
  win.webContents.on('did-attach-webview', (_e, guest) => watchPage(win, guest))
}

function watchPage(win: BrowserWindow, guest: WebContents): void {
  const send = (channel: string, payload: BrowserPageKey | BrowserOpenRequest | PageCommentsSaid): void => {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }

  const { id } = guest
  /** The page's file has unsaved edits, so its way to `url` opens in a new tab. A page nobody has
   *  clicked or typed in since it loaded goes there by itself: it stays, and no tab opens, or each
   *  reload would open one more. */
  const openBeside = async (url: string): Promise<void> => {
    const used = (await guest.executeJavaScriptInIsolatedWorld(POMADE_WORLD, [
      { code: 'navigator.userActivation.hasBeenActive' }
    ])) as boolean
    if (used) send(EV.browserOpen, { webContentsId: id, url, background: false })
  }

  watchQuestions(guest, null)
  watchVisits(guest)
  allowWindows(win, guest, guest, (url, background) => {
    const local = isLocalPageUrl(url)
    if (isBrowsableUrl(url) && (!local || (isLocalPageUrl(guest.getURL()) && localPages.isIssued(url)))) {
      send(EV.browserOpen, { webContentsId: id, url, background })
    }
  })
  guest.on('will-navigate', (event) => {
    const { url } = event
    if (!isBrowsableUrl(url)) return event.preventDefault()
    const file = parseLocalPageUrl(url)
    const leaves = localPages.page(id).leavesUnsaved(url)
    if (!file) {
      if (!leaves) return
      event.preventDefault()
      void openBeside(url).catch(() => undefined) // the page is gone
      return
    }
    // Only a local page leads to a local file, and it keeps the address its own area was issued.
    const from = event.initiator?.origin
    if (from !== `${LOCAL_PAGE_SCHEME}://${file.area}` || !localPages.isIssued(url)) return event.preventDefault()
    if (!isHtmlPath(file.path)) {
      event.preventDefault()
      send(EV.browserOpen, { webContentsId: guest.id, url, background: false })
      return
    }
    if (leaves) {
      event.preventDefault()
      void openBeside(url).catch(() => undefined)
      return
    }
    // The page it leads to has its own rights: the address of its own area.
    const own = localPages.addressOf(file.path, file.suffix)
    if (parseLocalPageUrl(own)?.area === file.area) return
    event.preventDefault()
    void guest.loadURL(own).catch(() => undefined) // the page's own failure
  })
  guest.on('will-redirect', (event) => {
    if (!isBrowsableUrl(event.url) || isLocalPageUrl(event.url)) event.preventDefault()
  })
  guest.on('did-start-navigation', (e) => {
    if (e.isMainFrame && !e.isSameDocument) underWay.add(id)
  })
  guest.on('did-stop-loading', () => underWay.delete(id))
  guest.on('did-navigate', (_e, url) => {
    underWay.delete(id)
    localPages.page(id).shows(url)
  })
  guest.on('did-navigate-in-page', (_e, url, isMainFrame) => {
    const at = isMainFrame ? parseLocalPageUrl(url) : null
    if (at) localPages.page(id).movedTo(at.path, realPathOf(at.path))
  })
  guest.once('destroyed', () => {
    underWay.delete(id)
    localPages.closePage(id)
  })
  // The developer tools have a window of their own, which would stay when the page's tab closes.
  guest.on('devtools-opened', () => {
    const tools = guest.devToolsWebContents
    const close = (): void => {
      if (tools && !tools.isDestroyed()) tools.close()
    }
    guest.once('destroyed', close)
    guest.once('devtools-closed', () => guest.off('destroyed', close))
  })
  guest.on('dom-ready', () => watchSpots(guest, POMADE_WORLD))
  watchPageComments(guest, POMADE_WORLD, (messages) => send(EV.browserPageComments, { webContentsId: id, messages }))

  guest.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.meta) return
    if (isToggleSidePanel(input, process.platform)) {
      event.preventDefault()
      if (!input.isAutoRepeat && !win.isDestroyed()) win.webContents.send(EV.toggleFileTree)
      return
    }
    const action = pageKeyAction(input, appChords(), {
      localPage: isLocalPageUrl(guest.getURL()),
      takesComments: commentedPage(guest.getURL()) !== null
    })
    if (!action) return
    event.preventDefault()
    if (input.isAutoRepeat) return
    if (action.kind === 'menu') {
      Menu.getApplicationMenu()?.getMenuItemById(action.itemId)?.click(undefined, win)
      return
    }
    send(EV.browserPageKey, {
      webContentsId: guest.id,
      action: action.kind,
      key: input.key,
      code: input.code,
      meta: input.meta,
      ctrl: input.control,
      alt: input.alt,
      shift: input.shift
    })
  })
}

/** The apps' live shortcuts: Pomade's chords too, so a page never gets them. */
function appChords(): string[] {
  return listApps()
    .filter((a) => !a.unavailable)
    .flatMap((a) => a.shortcuts.map((k) => k.key))
}

/** Reload the page whose browser tab has keyboard focus, as its bar's Reload does (the tab knows whether a
 *  file's text is read again too); false when none has. The application menu's Reload. */
export function reloadFocusedPage(): boolean {
  return onFocusedPage((page) => safeBroadcast(EV.browserPageReload, page.id))
}

/** Zoom the page whose browser tab has keyboard focus; false when none has. */
export function zoomFocusedPage(step: ZoomStep): boolean {
  return onFocusedPage((page) => page.setZoomFactor(nextZoom(page.getZoomFactor(), step)))
}

/** Open or close the developer tools of the page whose browser tab has keyboard focus; false when none
 *  has. */
export function toggleFocusedPageDevTools(): boolean {
  return onFocusedPage((page) => page.toggleDevTools())
}

function onFocusedPage(act: (page: WebContents) => void): boolean {
  const page = focusedPage === null ? undefined : webContents.fromId(focusedPage)
  if (!page || page.isDestroyed()) return false
  act(page)
  return true
}

const pages = (): WebContents[] => webContents.getAllWebContents().filter((wc) => wc.getType() === 'webview')

/** Zoom Pomade's window. Electron gives every page inside a window the window's new zoom, so each page's
 *  own is put back. */
export function zoomWindow(win: BrowserWindow, step: ZoomStep): void {
  const own = pages().map((page) => ({ page, factor: page.getZoomFactor() }))
  const wc = win.webContents
  wc.setZoomLevel(step === 0 ? 0 : wc.getZoomLevel() + step * 0.5)
  for (const { page, factor } of own) page.setZoomFactor(factor)
}

/** Close the page developer tools that have keyboard focus: their window is not one of Pomade's, and
 *  its Cmd+W must not reach Pomade's tabs. False when none has. */
export function closeFocusedPageDevTools(): boolean {
  const focused = webContents.getFocusedWebContents()
  const page = focused && pages().find((p) => p.devToolsWebContents === focused)
  page?.closeDevTools()
  return !!page
}

/** A page icon as a data URL, fetched in the browser's session; null when it is no image, too
 *  large or unreachable. */
async function fetchFavicon(url: string): Promise<string | null> {
  if (/^data:image\//i.test(url)) return url.length <= FAVICON_MAX_BYTES * 2 ? url : null
  if (!/^https?:\/\//i.test(url)) return null
  try {
    const res = await browserSession().fetch(url, { signal: AbortSignal.timeout(FAVICON_TIMEOUT_MS) })
    if (!res.ok) return null
    const declared = Number(res.headers.get('content-length') ?? '0')
    if (declared > FAVICON_MAX_BYTES) return null
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length === 0 || bytes.length > FAVICON_MAX_BYTES) return null
    const mime = imageType(bytes, res.headers.get('content-type') ?? '')
    return mime ? `data:${mime};base64,${bytes.toString('base64')}` : null
  } catch {
    return null
  }
}

/** The image type of an icon's bytes: by their signature first (servers often send `.ico` as
 *  `application/octet-stream`), then by the declared type; null when it is no image. */
export function imageType(bytes: Uint8Array, declared: string): string | null {
  const starts = (...sig: number[]): boolean => sig.every((b, i) => bytes[i] === b)
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (starts(0x00, 0x00, 0x01, 0x00)) return 'image/x-icon'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp'
  const head = Buffer.from(bytes.subarray(0, 512)).toString('utf8').trimStart().toLowerCase()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  const type = declared.split(';')[0].trim().toLowerCase()
  return type.startsWith('image/') && type !== 'image/svg+xml' ? type : null
}
