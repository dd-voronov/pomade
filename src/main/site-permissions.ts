// Pomade — E-054: which sites may use the camera, the microphone, the location and notifications. The
// Owner answers once per site; the answers live in `<userData>/browser-permissions.json`, on this Mac
// like the sign-ins, and are taken back in the browser bar's "Site permissions…". Everything else a page
// can ask for is refused without a question.
//
// macOS has its own camera and microphone permission for Pomade as a whole: it is asked for only after
// the Owner has allowed a site, and a site stays without the device while macOS refuses.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { app, systemPreferences } from 'electron'

import { SITE_PERMISSIONS, type SiteAnswer, type SiteAnswers, type SitePermission } from '@shared/page-questions'
import { writeJsonAtomic } from './atomic-write'

/** Read the answers file's text; whatever is not an answer is dropped, so a damaged file asks again. */
export function parseSiteAnswers(text: string): Map<string, SiteAnswers> {
  const sites = new Map<string, SiteAnswers>()
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return sites
  }
  const entries = (raw as { sites?: unknown } | null)?.sites
  if (!entries || typeof entries !== 'object') return sites
  for (const [site, given] of Object.entries(entries)) {
    if (!given || typeof given !== 'object') continue
    const answers: SiteAnswers = {}
    for (const permission of SITE_PERMISSIONS) {
      const answer = (given as Record<string, unknown>)[permission]
      if (answer === 'allow' || answer === 'block') answers[permission] = answer
    }
    if (Object.keys(answers).length > 0) sites.set(site, answers)
  }
  return sites
}

/** The remembered answers. `save` gets the file's whole content after each change. */
export class SiteAnswerBook {
  constructor(
    private sites: Map<string, SiteAnswers>,
    private save: (data: { sites: Record<string, SiteAnswers> }) => void
  ) {}

  answers(site: string): SiteAnswers {
    return { ...this.sites.get(site) }
  }

  allowed(site: string | null, permission: SitePermission): boolean {
    return site !== null && this.sites.get(site)?.[permission] === 'allow'
  }

  /** Remember an answer; null forgets it, and the site asks again. */
  set(site: string, permissions: readonly SitePermission[], answer: SiteAnswer | null): void {
    const answers = this.answers(site)
    for (const permission of permissions) {
      if (answer) answers[permission] = answer
      else delete answers[permission]
    }
    if (Object.keys(answers).length > 0) this.sites.set(site, answers)
    else this.sites.delete(site)
    this.save({ sites: Object.fromEntries(this.sites) })
  }

  /** Forget every answer. */
  clear(): void {
    this.sites.clear()
    this.save({ sites: {} })
  }
}

const file = (): string => join(app.getPath('userData'), 'browser-permissions.json')

let book: SiteAnswerBook | null = null
let saving: Promise<void> = Promise.resolve()

/** The answers of this Mac's Pomade. After the user data folder is settled. */
export function siteAnswers(): SiteAnswerBook {
  if (book) return book
  let text = ''
  try {
    text = readFileSync(file(), 'utf8')
  } catch {
    /* no answers yet */
  }
  book = new SiteAnswerBook(parseSiteAnswers(text), (data) => {
    saving = saving
      .then(() => writeJsonAtomic(file(), data))
      .catch((err: unknown) => console.warn('[browser] site permissions not saved:', err))
  })
  return book
}

/** Ask macOS for the camera or the microphone on Pomade's behalf; false when it refuses. A test run
 *  never asks: it uses Chromium's made-up devices. */
export async function macAllows(permissions: readonly SitePermission[]): Promise<boolean> {
  if (process.platform !== 'darwin' || process.env['NODE_ENV'] === 'test') return true
  for (const permission of permissions) {
    if (permission !== 'camera' && permission !== 'microphone') continue
    if (!(await systemPreferences.askForMediaAccess(permission).catch(() => false))) return false
  }
  return true
}
