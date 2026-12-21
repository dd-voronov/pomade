// Pomade — E-054: local html pages in the browser, the pure half shared by main and the renderer.
//
// A local page has two addresses. The **file address** (`file:///Users/me/report.html#costs`) is the
// one Pomade shows, stores and is given. The **page address** (`local-page://<area>/<key>/Users/me/…`)
// is what the page is loaded from: main issues it (`main/local-pages.ts`), its host is what the page
// may read and its key proves that the address was issued. Only `PageView` and main see page addresses.

/** The private scheme local pages are served through, on the browser's session only. */
export const LOCAL_PAGE_SCHEME = 'local-page'

/** A file and what follows its path in an address (`?query#fragment`, or ''). */
export interface FileAddress {
  path: string
  suffix: string
}

/** The files the browser shows as a page. */
export function isHtmlPath(path: string): boolean {
  return /[^/]\.html?$/i.test(path)
}

export function isLocalPageUrl(url: string): boolean {
  return url.toLowerCase().startsWith(`${LOCAL_PAGE_SCHEME}:`)
}

/** The file address of an absolute path. Only what would change its meaning is escaped, so the path
 *  stays readable in the address field in any script. */
export function fileAddress(path: string, suffix = ''): string {
  return `file://${path.replace(/[%?#"<>\s]/g, (c) => encodeURIComponent(c))}${suffix}`
}

/** Read a `file:` address; null when it is not one, names another machine or no path. */
export function parseFileAddress(url: string): FileAddress | null {
  if (!/^file:/i.test(url.trim())) return null
  try {
    const u = new URL(url.trim())
    if (u.host && u.host !== 'localhost') return null
    return { path: decodeURIComponent(u.pathname), suffix: u.search + u.hash }
  } catch {
    return null
  }
}

/** The file a page address names; null for any other address. */
export function parseLocalPageUrl(url: string): (FileAddress & { area: string; key: string }) | null {
  if (!isLocalPageUrl(url)) return null
  try {
    const u = new URL(url)
    const m = /^\/([^/]+)(\/.*)$/.exec(u.pathname)
    if (!m) return null
    return { area: u.hostname, key: m[1], path: decodeURIComponent(m[2]), suffix: u.search + u.hash }
  } catch {
    return null
  }
}

/** Build a page address (main only: the renderer cannot know an area's key). */
export function localPageUrl(area: string, key: string, path: string, suffix = ''): string {
  return `${LOCAL_PAGE_SCHEME}://${area}/${key}${path.split('/').map(encodeURIComponent).join('/')}${suffix}`
}

/** The address to show for the address a page reports: a local page's file address, else itself. */
export function shownAddress(url: string): string {
  const local = parseLocalPageUrl(url)
  return local ? fileAddress(local.path, local.suffix) : url
}

/** The Editor's text of a page's file, served in place of the file on disk. */
export interface EditorText {
  /** As Save would write it. */
  text: string
  /** It has unsaved edits; else it is the text from before another writer changed the file. */
  unsaved: boolean
}

/** What happened to the files a local page was made from:
 *  - `page`: its own file has other content on disk. The Editor decides whether another writer did it;
 *  - `files`: another writer changed a file it loaded (a stylesheet, a script, a picture, data);
 *  - `stale`: Pomade itself saved such a file, or the Editor's text came late: the page loads again. */
export type PageChange = 'page' | 'files' | 'stale'

export interface PageChanged {
  webContentsId: number
  change: PageChange
}
