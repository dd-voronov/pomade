// Pomade — E-054: the pages visited in browser tabs, for the address field's suggestions. They live in
// `<userData>/browser-visited.json`, on this Mac like the sign-ins.
//
// **What is a visit.** A page that a browser tab went to and that answered, by the address of
// `visitAddress` (shared/visited-pages.ts). Not kept: a page that did not load or answered with an error,
// a page's source, the blank page, and the windows of sign-ins (`page-windows.ts`). Loading the same
// page again is no visit, so a page that is open while the visits are cleared does not come back by a
// reload.
//
// **Writing.** Changes are written together after a short pause and at quit. Every write is synchronous
// and replaces the file in one step: a crash leaves the old file or the new one, and none is still under
// way when the visits are cleared.

import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { app, type WebContents } from 'electron'

import { sourcePage } from '@shared/browser'
import { LOCAL_PAGE_SCHEME } from '@shared/local-pages'
import { suggestPages, visitAddress, type Visit, type VisitedPage } from '@shared/visited-pages'
import { writeFileAtomicSync } from './atomic-write'

/** The pages kept; the one visited longest ago goes first. */
export const VISITS_MAX = 2000
const TITLE_MAX = 300
const SAVE_DELAY_MS = 1000

/** Read the visits file's text; whatever is not a visit is dropped. */
export function parseVisits(text: string): Visit[] {
  let pages: unknown
  try {
    pages = (JSON.parse(text) as { pages?: unknown } | null)?.pages
  } catch {
    return []
  }
  if (!Array.isArray(pages)) return []
  return (pages as (Partial<Visit> | null)[]).flatMap((p) => {
    if (!p || typeof p.url !== 'string' || visitAddress(p.url) !== p.url) return []
    const number = (n: unknown, otherwise: number): number => (typeof n === 'number' && n >= 0 ? n : otherwise)
    return [{ url: p.url, title: typeof p.title === 'string' ? p.title : '', at: number(p.at, 0), count: number(p.count, 1) }]
  })
}

/** The visited pages, by address. `changed` is called after each change except `clear`. */
export class VisitBook {
  /** The page visited last is the last one. */
  private visits = new Map<string, Visit>()

  constructor(
    visits: readonly Visit[],
    private changed: () => void
  ) {
    for (const visit of [...visits].sort((a, b) => a.at - b.at)) this.visits.set(visit.url, visit)
    this.prune()
  }

  /** `url` (from `visitAddress`) was visited. */
  visit(url: string, now: number): void {
    const known = this.visits.get(url)
    this.visits.delete(url)
    this.visits.set(url, { url, title: known?.title ?? '', at: now, count: (known?.count ?? 0) + 1 })
    this.prune()
    this.changed()
  }

  /** The visited page `url` has this title; a page that is not kept gets none. */
  name(url: string, title: string): void {
    const visit = this.visits.get(url)
    const text = title.trim().slice(0, TITLE_MAX)
    if (!visit || !text || visit.title === text) return
    visit.title = text
    this.changed()
  }

  suggest(text: string, now: number): VisitedPage[] {
    return suggestPages(this.visits.values(), text, now)
  }

  clear(): void {
    this.visits.clear()
  }

  list(): Visit[] {
    return [...this.visits.values()]
  }

  private prune(): void {
    for (const url of this.visits.keys()) {
      if (this.visits.size <= VISITS_MAX) return
      this.visits.delete(url)
    }
  }
}

const file = (): string => join(app.getPath('userData'), 'browser-visited.json')

let book: VisitBook | null = null
let saveTimer: NodeJS.Timeout | null = null

function save(): void {
  if (!saveTimer) return
  clearTimeout(saveTimer)
  saveTimer = null
  try {
    writeFileAtomicSync(file(), JSON.stringify({ pages: visits().list() }))
  } catch (err) {
    console.warn('[browser] visited pages not saved:', err)
  }
}

/** The visits of this Mac's Pomade. After the user data folder is settled. */
function visits(): VisitBook {
  if (book) return book
  let text = ''
  try {
    text = readFileSync(file(), 'utf8')
  } catch {
    /* no visits yet */
  }
  book = new VisitBook(parseVisits(text), () => {
    saveTimer ??= setTimeout(save, SAVE_DELAY_MS)
  })
  app.on('will-quit', save)
  return book
}

/** The visited pages to suggest for the text typed so far, best first. */
export function suggestVisited(text: string): VisitedPage[] {
  return visits().suggest(text, Date.now())
}

/** Forget every visit. Throws when the file cannot be removed. */
export function clearVisited(): void {
  visits().clear()
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  rmSync(file(), { force: true })
}

/** Keep the visits of a browser tab's page. */
export function watchVisits(page: WebContents): void {
  /** The page's address as a visit; null when it is none. */
  let at: string | null = null
  let title = ''
  const arrive = (url: string | null): void => {
    const to = url === null ? null : visitAddress(url)
    if (to !== null && to !== at) {
      visits().visit(to, Date.now())
      visits().name(to, title)
    }
    at = to
  }
  page.on('did-navigate', (_event, url, status) => {
    title = ''
    // Electron names a page whose source is shown by the page's own address.
    arrive(status >= 400 || sourcePage(page.getURL()) !== null ? null : url)
  })
  page.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame) arrive(url)
  })
  page.on('page-title-updated', (_event, text, explicitSet) => {
    // A page without a title is named by its address, a local one by the address with the key.
    if (!explicitSet || text.includes(`${LOCAL_PAGE_SCHEME}:`)) return
    title = text
    if (at !== null) visits().name(at, text)
  })
}
