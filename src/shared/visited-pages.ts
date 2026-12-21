// Pomade — E-054: visited pages, the pure half: which address a visit is kept under, and which visited
// pages the address field suggests for typed text. The store is `main/visited-pages.ts`.

import { isWebAddress } from './browser'
import { fileAddress, parseFileAddress, shownAddress } from './local-pages'

/** A page the address field suggests: its address as Pomade shows it, and its title ('' when it has none). */
export interface VisitedPage {
  url: string
  title: string
}

/** A visited page as it is kept. */
export interface Visit extends VisitedPage {
  /** The last visit, in epoch milliseconds. */
  at: number
  /** How many visits. */
  count: number
}

/** The most pages suggested at once. */
export const SUGGESTIONS_MAX = 8

/** A longer address is data more than an address, and is not kept. */
const ADDRESS_MAX = 2048

/** A fragment that is a page of its own (`#/settings`), not a place on one. */
const ROUTE = /^#!?\//

/**
 * The address a visit to `url` is kept under; null for one that is not kept. Only web pages and local
 * files are: a local page by its `file://` address, never the one it is loaded from, whose key is
 * secret. A user name and password are left out, and so is a fragment that names a place on the page
 * (some sites hand a sign-in over in one).
 */
export function visitAddress(url: string): string | null {
  const shown = shownAddress(url)
  const file = parseFileAddress(shown)
  let kept: string
  try {
    if (file) {
      const cut = file.suffix.indexOf('#')
      const place = cut >= 0 && !ROUTE.test(file.suffix.slice(cut))
      kept = fileAddress(file.path, place ? file.suffix.slice(0, cut) : file.suffix)
    } else {
      if (!isWebAddress(shown)) return null
      const u = new URL(shown)
      u.username = ''
      u.password = ''
      if (!ROUTE.test(u.hash)) u.hash = ''
      kept = u.href
    }
  } catch {
    return null
  }
  return kept.length <= ADDRESS_MAX ? kept : null
}

/** An address to read: letters of any script and spaces instead of their codes. */
export function readableAddress(url: string): string {
  try {
    return decodeURI(url)
  } catch {
    return url
  }
}

/** Text to compare: macOS writes a file name's accents apart from their letters, a keyboard does not. */
const plain = (text: string): string => text.normalize('NFC').toLowerCase()

/** An address, whole or in part, without what nobody types. */
const bare = (address: string): string =>
  plain(readableAddress(address.trim())).replace(/^(?:https?|file):\/\//, '').replace(/^www\./, '')

const DAY_MS = 86_400_000

/**
 * The visited pages for the text typed so far, best first: every word of it is in the page's address or
 * title. An address that starts with the text comes first, then pages where each word starts a word,
 * then the rest; among equals, the one visited more often and more lately.
 */
export function suggestPages(visits: Iterable<Visit>, text: string, now: number, limit = SUGGESTIONS_MAX): VisitedPage[] {
  const typed = bare(text)
  const words = typed.split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const found: { visit: Visit; rank: number; weight: number }[] = []
  for (const visit of visits) {
    const address = bare(visit.url)
    const all = `${address} ${plain(visit.title)}`
    if (!words.every((w) => all.includes(w))) continue
    const starts = (word: string): boolean => {
      for (let i = all.indexOf(word); i >= 0; i = all.indexOf(word, i + 1)) {
        if (i === 0 || !/[\p{L}\p{N}]/u.test(all[i - 1])) return true
      }
      return false
    }
    const rank = address.startsWith(typed) ? 0 : words.every(starts) ? 1 : 2
    found.push({ visit, rank, weight: visit.count / (1 + Math.max(0, now - visit.at) / DAY_MS) })
  }
  return found
    .sort((a, b) => a.rank - b.rank || b.weight - a.weight || b.visit.at - a.visit.at)
    .slice(0, limit)
    .map(({ visit }) => ({ url: visit.url, title: visit.title }))
}
