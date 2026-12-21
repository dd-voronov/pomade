// Pomade — E-054: what a page asks the Owner, the pure half shared by main and the renderer: site
// permissions, a page's edits of a file, its dialogs and its leave question, which new-window request
// gets a window of its own, and the words each question uses. Main asks and keeps the answers
// (main/page-questions.ts, site-permissions.ts, file-grants.ts, page-windows.ts); the tab shows them.

import { BLANK_PAGE } from './browser'
import { isLocalPageUrl, parseLocalPageUrl } from './local-pages'

/** What a site can be allowed; every other permission is refused without asking. */
export const SITE_PERMISSIONS = ['camera', 'microphone', 'location', 'notifications'] as const
export type SitePermission = (typeof SITE_PERMISSIONS)[number]

/** The Owner's remembered answer; none = the site asks. */
export type SiteAnswer = 'allow' | 'block'
export type SiteAnswers = Partial<Record<SitePermission, SiteAnswer>>

/** A site's remembered answers, as its tab shows them. `key` is what they are kept under (`siteKey`),
 *  `site` names it for the Owner. */
export interface SitePermissions {
  key: string
  site: string
  answers: SiteAnswers
}

/** How a page may use a picked file. */
export type FileAccess = 'read' | 'change'

export type PageAsk =
  | { kind: 'permission'; permissions: SitePermission[] }
  | { kind: 'file'; path: string; access: FileAccess }
  | {
      kind: 'dialog'
      dialog: 'alert' | 'confirm' | 'prompt'
      message: string
      defaultText: string
      /** Not the page's first message: the Owner can stop the rest. */
      again: boolean
    }
  /** The page asks not to be left. `closing`: its tab is what goes; `form`: it was sending a form, which
   *  the Owner has to send again. */
  | { kind: 'leave'; closing: boolean; form: boolean }

/** A question of the page in the web contents `webContentsId`, waiting for the Owner. */
export interface PageQuestion {
  id: number
  webContentsId: number
  site: string
  ask: PageAsk
}

export interface PageAnswer {
  /** Allow, OK, Leave. */
  ok: boolean
  /** `prompt`: the text typed. */
  text?: string
  /** A dialog: show no more messages of this site. */
  mute?: boolean
  /** A file: what the page may do with it. */
  access?: FileAccess
}

/** The longest message a page's dialog shows. */
export const MESSAGE_MAX = 2000

export function clipMessage(message: string): string {
  return message.length > MESSAGE_MAX ? `${message.slice(0, MESSAGE_MAX)}…` : message
}

/** What answers are remembered under: a website's origin, a local page's file. Null for a page that is
 *  neither (a blank one). */
export function siteKey(origin: string, pageUrl: string): string | null {
  if (isLocalPageUrl(origin)) {
    const file = parseLocalPageUrl(pageUrl)
    return file ? `file://${file.path}` : null
  }
  try {
    const u = new URL(origin)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null
  } catch {
    return null
  }
}

/** The name of a site for the Owner: `example.com`, `localhost:3000`, `report.html`; an address that is
 *  not encrypted says so with its scheme, except on this Mac. */
export function siteName(key: string): string {
  if (key.startsWith('file://')) return key.slice(key.lastIndexOf('/') + 1)
  try {
    const u = new URL(key)
    const own = u.hostname === 'localhost' || u.hostname === '[::1]' || /^127\./.test(u.hostname)
    return u.protocol === 'http:' && !own ? u.origin : u.host
  } catch {
    return key
  }
}

const USE: Record<SitePermission, string> = {
  camera: 'use your camera',
  microphone: 'use your microphone',
  location: 'know your location',
  notifications: 'show notifications'
}

/** `example.com wants to use your camera and your microphone.` without the site. */
export function permissionWish(permissions: readonly SitePermission[]): string {
  if (permissions.includes('camera') && permissions.includes('microphone')) return 'use your camera and microphone'
  return permissions.map((p) => USE[p]).join(' and ')
}

export const PERMISSION_LABEL: Record<SitePermission, string> = {
  camera: 'Camera',
  microphone: 'Microphone',
  location: 'Location',
  notifications: 'Notifications'
}

// ─── New windows ──────────────────────────────────────────────────────────────

/** The parts of a new-window request that tell what the site wants. */
export interface WindowRequest {
  url: string
  /** The third argument of `window.open`; '' for a link. */
  features: string
  disposition: string
}

/** Whether a new-window request gets a small window of its own, which keeps the page that opened it
 *  (`window.opener`), as a sign-in needs: the site asks for a window by its features (a size, `popup`),
 *  or for a blank one to send somewhere next. Links, a plain `window.open(address)` and a request that
 *  gives its opener up are ordinary: a browser tab. */
export function wantsOwnWindow(request: WindowRequest, opener: string): boolean {
  if (/(^|,)\s*(noopener|noreferrer)\b(?!\s*=\s*(0|no|false)\b)/i.test(request.features)) return false
  if (request.url === '' || request.url === BLANK_PAGE) return !isLocalPageUrl(opener)
  if (!/^https?:/i.test(request.url)) return false
  return request.disposition === 'new-window' && request.features.trim() !== ''
}

/** The longest host a window's title shows whole. */
const TITLE_HOST_MAX = 60

/** The title of a page's own window: its address, which is all that tells the Owner where they type a
 *  password. The query stays out; a long host keeps its end, the part that names the owner of the site. */
export function windowTitle(url: string): string {
  if (!url || url === BLANK_PAGE) return 'Blank page'
  try {
    const u = new URL(url)
    const host = u.host.length > TITLE_HOST_MAX ? `…${u.host.slice(-TITLE_HOST_MAX)}` : u.host
    const path = u.pathname === '/' ? '' : u.pathname
    return `${u.protocol}//${host}${path}`
  } catch {
    return url
  }
}
