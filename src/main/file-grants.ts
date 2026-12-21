// Pomade — E-054: what pages may do with the files the Owner picked for them (the File System Access
// API: `showOpenFilePicker`, a file dropped on a page). This is the security boundary for a page that
// edits a file; the page's own script decides nothing.
//
// **The rule.** A page gets a file handle only from a pick or a drop. A handle alone reads and changes
// nothing: each read and each change is checked here, by site and exact path, and passes only when the
// Owner has allowed that file for a page of that site which is still open. A folder is never allowed, so
// a pick never reaches beyond its file. Ordinary file inputs do not pass here: the page gets a copy.
//
// **How long.** An answer, yes or no, holds for that page until it goes to another address or its tab or
// window closes. A handle a site stored for later is refused then, until the Owner allows it again.
//
// **How the question comes.** Electron checks a file access with a plain yes or no, and cannot wait. A
// refused check is remembered here as wanted; Pomade's script in the page (`page-script.ts`) then asks,
// naming the file, and tries again. A question is shown only for a file that was really wanted, whatever
// the page says.

import { basename } from 'node:path'

import type { FileAccess } from '@shared/page-questions'

/** Refused checks kept for a question, per site. */
const WANTED_MAX = 50

interface PageGrants {
  origin: string
  allowed: Map<string, FileAccess>
  refused: Set<string>
}

/** `https://example.com/` and `https://example.com` are one origin. */
const originOf = (origin: string): string => origin.replace(/\/$/, '')

export class FileGrants {
  private pages = new Map<number, PageGrants>()
  private wanted = new Map<string, string[]>()

  /** Whether a page of `origin` may do this now. */
  check(origin: string, path: string, access: FileAccess, isDirectory: boolean): boolean {
    if (isDirectory) return false
    const site = originOf(origin)
    for (const page of this.pages.values()) {
      const given = page.origin === site ? page.allowed.get(path) : undefined
      if (given === 'change' || (given === 'read' && access === 'read')) return true
    }
    const wanted = (this.wanted.get(site) ?? []).filter((p) => p !== path)
    this.wanted.set(site, [...wanted, path].slice(-WANTED_MAX))
    return false
  }

  /** The file called `name` the page `id` was just refused: the path to ask about, or null when there is
   *  none or the Owner has already said no to it for this page. */
  toAsk(id: number, origin: string, name: string): string | null {
    const site = originOf(origin)
    const path = [...(this.wanted.get(site) ?? [])].reverse().find((p) => basename(p) === name)
    if (path === undefined) return null
    const page = this.pages.get(id)
    return page?.origin === site && page.refused.has(path) ? null : path
  }

  /** The Owner's answer for the page `id`; `none` refuses. */
  answer(id: number, origin: string, path: string, access: FileAccess | 'none'): void {
    const site = originOf(origin)
    let page = this.pages.get(id)
    if (page?.origin !== site) this.pages.set(id, (page = { origin: site, allowed: new Map(), refused: new Set() }))
    // A no leaves what the Owner allowed before.
    if (access === 'none') page.refused.add(path)
    else page.allowed.set(path, access)
  }

  /** The page `id` went to another address or closed. */
  leave(id: number): void {
    const page = this.pages.get(id)
    this.pages.delete(id)
    if (page && ![...this.pages.values()].some((p) => p.origin === page.origin)) this.wanted.delete(page.origin)
  }
}
