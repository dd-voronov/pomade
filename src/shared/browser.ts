// Pomade — the browser's pure rules, shared by main and the renderer: what the address field
// turns typed text into, which addresses a page may show, the plain words for a page that cannot
// load, the tab's title, and which chords Pomade takes from a focused page.

import { chordMatches, parseChord, type ChordEvent } from 'pomade-kit/protocol'

import { isLocalPageUrl, parseFileAddress, type FileAddress } from './local-pages'
import type { AppSettings } from './types'

/** The browser's one session: lasting sign-ins and cookies, shared by every project, kept in
 *  `<userData>/Partitions/browser`. Every page runs in it; main forces it on each `<webview>`. */
export const BROWSER_PARTITION = 'persist:browser'

/** The address a blank browser tab shows (the field itself stays empty). */
export const BLANK_PAGE = 'about:blank'

/** A blank browser tab's title. */
export const NEW_TAB_TITLE = 'New tab'

/** Where words typed into the address field are searched. */
export const SEARCH_URL = 'https://www.google.com/search?q='

/** What the address field does with the text typed into it. */
export type AddressInput =
  | { kind: 'url'; url: string }
  /** Words to search with Google; `path` is the text when it could also be a file's relative path. */
  | { kind: 'search'; url: string; path?: string }
  /** A file on this Mac: a `file://` link, an absolute path or one from the home folder (`~/…`). */
  | ({ kind: 'file' } & FileAddress)
  /** An address with a scheme the browser does not open (`mailto:`, `javascript:`, …). */
  | { kind: 'unsupported'; scheme: string }

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(:\d{1,5})?(?:[/?#].*)?$/i
const SCHEME = /^([a-z][a-z0-9+.-]*):/i
const HOST_PORT = /^[a-z0-9.-]+:\d{1,5}(?:[/?#].*)?$/i

const SOURCE_PREFIX = 'view-source:'

/** The address of a web page's source: Chromium's own read-only view of the text the site answers with.
 *  Nothing in that text runs. */
export function pageSourceAddress(url: string): string {
  return SOURCE_PREFIX + url
}

/** The web page whose source `url` shows; null when it is no such address. */
export function sourcePage(url: string): string | null {
  if (!url.toLowerCase().startsWith(SOURCE_PREFIX)) return null
  const page = url.slice(SOURCE_PREFIX.length)
  return isWebAddress(page) ? page : null
}

/** Turn the address field's text into what to load; null for empty text. `file://` links and paths
 *  name files; loopback addresses and host:port open over http, other bare host names over https, and anything that is not an
 *  address is searched with Google. */
export function parseAddress(text: string): AddressInput | null {
  const t = text.trim()
  if (!t) return null
  const file = parseFileAddress(t)
  if (file) return { kind: 'file', ...file }
  if (t.startsWith('/') || t.startsWith('~/')) {
    const [, path, suffix] = /^(.+?\.html?)([?#].*)$/i.exec(t) ?? [t, t, '']
    return { kind: 'file', path, suffix }
  }
  if (LOOPBACK.test(t) || HOST_PORT.test(t)) return asUrl(`http://${t}`) ?? search(t)
  const scheme = SCHEME.exec(t)?.[1]?.toLowerCase()
  if (scheme === 'http' || scheme === 'https') return asUrl(t) ?? search(t)
  const page = sourcePage(t)
  if (page !== null) {
    const of = asUrl(page)
    if (of) return { kind: 'url', url: pageSourceAddress(of.url) }
  }
  if (t.toLowerCase() === BLANK_PAGE) return { kind: 'url', url: BLANK_PAGE }
  if (scheme && !/\s/.test(t) && !t.slice(scheme.length + 1).match(/^\d/)) return { kind: 'unsupported', scheme }
  if (/\s/.test(t)) return search(t)
  const url = asUrl(`https://${t}`)
  if (url && looksLikeHost(t.split(/[/?#]/)[0], new URL(url.url).hostname)) return url
  return search(t)
}

function asUrl(text: string): { kind: 'url'; url: string } | null {
  try {
    const u = new URL(text)
    if (!u.hostname) return null
    return { kind: 'url', url: u.href }
  } catch {
    return null
  }
}

function search(words: string): AddressInput {
  return { kind: 'search', url: SEARCH_URL + encodeURIComponent(words), ...(words.includes('/') ? { path: words } : {}) }
}

/** A host worth trying as an address: an IPv4 address written in full (`typed` — the URL parser
 *  reads "3.14" as one too), or a dotted name ending in a letters-only or punycode label. */
function looksLikeHost(typed: string, host: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return /^\d{1,3}(\.\d{1,3}){3}$/.test(typed)
  const labels = host.split('.')
  return labels.length > 1 && labels.every((l) => l.length > 0) && /^([a-z]{2,63}|xn--[a-z0-9-]+)$/i.test(labels[labels.length - 1])
}

/** The addresses a page may lead to: web pages, the blank page and local pages, whose address main
 *  also checks. */
export function isBrowsableUrl(url: string): boolean {
  if (url === BLANK_PAGE || isLocalPageUrl(url)) return true
  try {
    const p = new URL(url).protocol
    return p === 'http:' || p === 'https:'
  } catch {
    return false
  }
}

/** What Pomade itself loads in a page: any address a page may lead to, and a web page's source. */
export function isLoadableUrl(url: string): boolean {
  return isBrowsableUrl(url) || sourcePage(url) !== null
}

/** An address of the web, http or https: the links the "Web links open in" setting is about. */
export function isWebAddress(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

/** Where web links open (`AppSettings.webLinksOpenIn`): a browser tab, or the Mac's default browser. */
export type WebLinkPlace = AppSettings['webLinksOpenIn']

/** The keys held while a link was clicked; a mouse event is one. */
export interface LinkGesture {
  metaKey: boolean
  shiftKey: boolean
}

/** Where a clicked web link opens: Cmd+click, and a plain click where one opens links, go where the
 *  setting says; Cmd+Shift+click goes to the other place. */
export function webLinkPlace(setting: WebLinkPlace, gesture?: LinkGesture): WebLinkPlace {
  if (!gesture?.metaKey || !gesture.shiftKey) return setting
  return setting === 'pomade' ? 'default-browser' : 'pomade'
}

/** What the address field shows for the page's address: nothing on the blank page. */
export function addressShown(url: string): string {
  return url === BLANK_PAGE ? '' : url
}

/** The host to name in titles and messages (`localhost:5173`, `example.com`); the address itself
 *  when it has none. */
export function hostOf(url: string): string {
  try {
    const u = new URL(sourcePage(url) ?? url)
    return u.host || url
  } catch {
    return url
  }
}

/** A browser tab's title: the page's own, else its host, else "New tab"; a page's source is named by
 *  its address. */
export function pageTitle(title: string, url: string): string {
  const source = sourcePage(url)
  if (source !== null) return `Source: ${source.replace(/^https?:\/\//i, '')}`
  const t = title.trim()
  if (t && t !== url && t !== BLANK_PAGE) return t
  if (!url || url === BLANK_PAGE) return NEW_TAB_TITLE
  return hostOf(url)
}

/** What a page that cannot load says, in plain words. */
export interface LoadFailure {
  headline: string
  hint: string
}

/** Chromium's net error codes (`net/base/net_error_list.h`) a page load ends with, in plain words;
 *  null for a load that was only cut short (a new navigation, Stop), which says nothing. */
export function loadFailure(code: number, url: string): LoadFailure | null {
  const host = hostOf(url)
  if (code === -3) return null // ERR_ABORTED
  const file = parseFileAddress(url)
  if (file) return fileFailure(500, file.path)
  if (code === -102 || code === -15) {
    return { headline: `Nothing is running at ${host}`, hint: 'Start the server, then try again.' }
  }
  if (code === -105 || code === -137) {
    return { headline: `Can't find ${host}`, hint: 'Check the address for typos, then try again.' }
  }
  if (code === -106) return { headline: 'No internet connection', hint: 'Check your connection, then try again.' }
  if (code === -7 || code === -118) {
    return { headline: `${host} took too long to answer`, hint: 'The site may be busy or down. Try again in a moment.' }
  }
  if (code === -100 || code === -101 || code === -324) {
    return { headline: `${host} closed the connection`, hint: 'The site may be restarting. Try again in a moment.' }
  }
  if (code <= -200 && code > -300) {
    return { headline: `${host}'s certificate can't be trusted`, hint: 'The connection is not private, so the page was not opened.' }
  }
  if (code === -300) return { headline: "That address isn't valid", hint: 'Check the address, then try again.' }
  if (code === -301 || code === -20) {
    return { headline: "Pomade's browser can't open this address", hint: 'It opens web pages (http and https).' }
  }
  return { headline: `Couldn't load ${host}`, hint: 'Something went wrong while loading the page. Try again.' }
}

/** What a local page that cannot be shown says, by the status main served it with; null when it was
 *  served. */
export function fileFailure(status: number, path: string): LoadFailure | null {
  if (status < 400) return null
  const name = path.slice(path.lastIndexOf('/') + 1) || path
  if (status === 404) return { headline: `Can't find ${name}`, hint: 'The file may have been moved, renamed or deleted.' }
  if (status === 403) return { headline: `Can't open ${name}`, hint: "Its name or folder is hidden, so Pomade's browser does not read it." }
  return { headline: `Can't open ${name}`, hint: 'Something went wrong while reading the file. Try again.' }
}

// ─── Zoom ─────────────────────────────────────────────────────────────────────

/** A zoom command: in, out, or back to 100%. */
export type ZoomStep = 1 | -1 | 0

/** The zoom levels a page steps through: Chrome's. */
const ZOOM_FACTORS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]

/** The zoom factor one step from `factor`, which may lie between two levels. */
export function nextZoom(factor: number, step: ZoomStep): number {
  if (step === 0) return 1
  // Chromium keeps the factor as a logarithm, so a level comes back a hair off.
  const near = 0.005
  if (step > 0) return ZOOM_FACTORS.find((f) => f > factor + near) ?? ZOOM_FACTORS[ZOOM_FACTORS.length - 1]
  return ZOOM_FACTORS.filter((f) => f < factor - near).pop() ?? ZOOM_FACTORS[0]
}

// ─── Chords taken from a focused page ─────────────────────────────────────────

/** The fields of Electron's `Input` a page chord match reads. */
export interface PageKeyInput {
  type: string
  key: string
  code: string
  meta: boolean
  control: boolean
  alt: boolean
  shift: boolean
}

/** Focuses the address field of the visible browser tab. */
export const ADDRESS_CHORD = 'Cmd+L'

/** Pomade's window-level chords a page never gets: they run in Pomade as if pressed outside the
 *  page. */
export const PAGE_FORWARDED_CHORDS: readonly string[] = ['Cmd+Shift+G', 'Cmd+Shift+H']

/** Comments on the selection of a page that takes comments, or opens its Comments panel. */
export const COMMENT_CHORD = 'Cmd+Shift+M'

/** Saves the file on a local page. */
export const SAVE_CHORD = 'Cmd+S'

/** The application menu's chords a page never gets, by menu item id — tabs always open, close and
 *  reopen, as in any browser. The menu's other accelerators (Cmd+B, Cmd+F, Cmd+R, …) reach it once
 *  the page has left them unhandled, so a page's own use of one (bold in a web editor) works. */
export const PAGE_MENU_CHORDS: Readonly<Record<string, string>> = {
  'Cmd+T': 'menu-new-terminal-tab',
  'Cmd+W': 'menu-close-tab',
  'Cmd+Shift+T': 'menu-reopen-closed-tab'
}

/** What Pomade does with a key a focused page is about to get: focus the address field (Cmd+L),
 *  run a menu item, or run it as Pomade's own chord (Pomade's window-level chords, the apps'
 *  shortcuts, on a local page Save, on a page that takes comments Comment); null lets the page have it. */
export type PageKeyAction = { kind: 'address' } | { kind: 'menu'; itemId: string } | { kind: 'forward' }

export function pageKeyAction(
  input: PageKeyInput,
  appChords: readonly string[],
  page: { localPage?: boolean; takesComments?: boolean } = {}
): PageKeyAction | null {
  if (input.type !== 'keyDown' || !input.meta) return null
  const e: ChordEvent = { code: input.code, metaKey: input.meta, ctrlKey: input.control, altKey: input.alt, shiftKey: input.shift }
  const is = (key: string): boolean => {
    const chord = parseChord(key)
    return !!chord && chordMatches(chord, e)
  }
  if (is(ADDRESS_CHORD)) return { kind: 'address' }
  const menu = Object.entries(PAGE_MENU_CHORDS).find(([key]) => is(key))
  if (menu) return { kind: 'menu', itemId: menu[1] }
  if (page.localPage && is(SAVE_CHORD)) return { kind: 'forward' }
  if (page.takesComments && is(COMMENT_CHORD)) return { kind: 'forward' }
  if (PAGE_FORWARDED_CHORDS.some(is) || appChords.some(is)) return { kind: 'forward' }
  return null
}
