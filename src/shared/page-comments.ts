// Pomade — T-390 (E-057): which pages in the browser take comments, decided here for main (which runs the
// script in the page) and the renderer (which shows the Comments button) alike: a local html file as
// Pomade shows it, and a page of a site running on this Mac. Any other website takes none.

import type { PageMessage } from 'pomade-kit/page-comments'

import type { ReviewSubject } from './doc-comments'
import { isWebAddress } from './browser'
import { isHtmlPath, parseFileAddress, shownAddress } from './local-pages'

/** What the script in the page `webContentsId` says. Addresses in it are the ones Pomade shows. */
export interface PageCommentsSaid {
  webContentsId: number
  messages: PageMessage[]
}

/** Whether a host without its port names this Mac itself. */
export function runsOnThisMac(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]'
}

/** What a comment on the page at `address` (as shown, or a local page's own) belongs to: the file by its
 *  absolute path, or the site's page by its address without query, hash, user name and password. Null: the
 *  page takes no comments. */
export function commentedPage(address: string): ReviewSubject | null {
  const file = parseFileAddress(shownAddress(address))
  if (file) return isHtmlPath(file.path) ? { kind: 'file', path: file.path } : null
  if (!isWebAddress(address)) return null
  try {
    const u = new URL(address)
    return runsOnThisMac(u.hostname) ? { kind: 'page', address: u.origin + u.pathname } : null
  } catch {
    return null
  }
}
