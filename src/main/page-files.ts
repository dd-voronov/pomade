// Pomade — E-054: what one browser tab's local page was made from: the files it has loaded, and the
// Editor's text it is served in place of its own file while the disk holds another one.
//
// **Changes on disk.** Every file served to the page is watched and remembered by its content as it was
// served. When one changes the tab is told, once the changes pause, and only when the content really
// differs: a touched file, Pomade's own save of what the page already shows, a file the page has read
// again meanwhile, or one the tab was told of already say nothing. A file that is gone says nothing either
// (the page stays); once it is back with other content it does. The page never loads again for another
// writer's change: the tab asks the Owner. It does for Pomade's own save of a file it loaded.

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'

import { createChangeBatch } from '@shared/change-batch'
import { isHtmlPath, parseLocalPageUrl, type EditorText, type PageChange } from '@shared/local-pages'
import { FileWatch } from './file-watch'

/** How long a page's files must be quiet before it is told: a build or an agent writes several. */
const QUIET_MS = 200
/** A page with files in more folders than this is watched for the first ones, its own among them. */
const MAX_FOLDERS = 256

/** Up to this size a file is read whole and known by its content; a larger one by its size and time. */
const wholeMax = (path: string): number => (isHtmlPath(path) ? 64 : 4) * 1024 * 1024
export const readsWhole = (path: string, size: number): boolean => size <= wholeMax(path)

/** A file's content, or a file that is not there (''). */
export type Signature = string
const MISSING: Signature = ''
export const signatureOfBytes = (bytes: Uint8Array | string): Signature => createHash('sha1').update(bytes).digest('hex')
export const signatureOfStat = (st: { size: number; mtimeMs: number }): Signature => `${st.size}:${st.mtimeMs}`

async function signatureNow(real: string): Promise<Signature> {
  try {
    const st = await fs.stat(real)
    if (!st.isFile()) return MISSING
    return readsWhole(real, st.size) ? signatureOfBytes(await fs.readFile(real)) : signatureOfStat(st)
  } catch {
    return MISSING
  }
}

/** The last content Pomade itself wrote to a file, by real path: such a change is no other writer's. */
const written = new Map<string, Signature>()
const WRITTEN_MAX = 500

function remember(real: string, signature: Signature): void {
  written.delete(real)
  written.set(real, signature)
  if (written.size > WRITTEN_MAX) written.delete(written.keys().next().value!)
}

/** Pomade wrote `content` to the file at `path`. */
export async function notePomadeWrite(path: string, content: string | Uint8Array): Promise<void> {
  try {
    const real = await fs.realpath(path)
    const bytes = typeof content === 'string' ? Buffer.from(content) : content
    const signature = readsWhole(real, bytes.length) ? signatureOfBytes(bytes) : signatureOfStat(await fs.stat(real))
    remember(real, signature)
  } catch {
    /* gone again: nothing to tell apart */
  }
}

/** The same for a file of any size that Pomade put at `path` without holding its bytes. */
export async function notePomadeChange(path: string): Promise<void> {
  try {
    const real = await fs.realpath(path)
    remember(real, await signatureNow(real))
  } catch {
    /* gone again: nothing to tell apart */
  }
}

/** One load of a page. */
interface Load {
  /** The page's path in its address. */
  path: string
  /** Its file's real path. */
  real: string
  /** Every file served to it, by real path. */
  files: Map<string, Signature>
  /** The content on disk the tab was last told of, by real path. */
  told: Map<string, Signature>
}

/** The Editor's text of the file at `path`, whose real path is `real`. */
interface Held extends EditorText {
  path: string
  real: string
}

export class PageFiles {
  /** The page on screen; null when it is not a local one. */
  private shown: Load | null = null
  /** The page being loaded, until it takes the screen. Meanwhile both may ask for files. */
  private coming: Load | null = null
  private held: Held | null = null
  private watch = new FileWatch((path) => this.batch.add(path, true), MAX_FOLDERS)
  private batch = createChangeBatch<true>((changes) => void this.check(changes), QUIET_MS)

  constructor(private changed: (change: PageChange) => void) {}

  /** The page at `path` starts to load. */
  loads(path: string, real: string): void {
    this.coming = { path, real, files: new Map(), told: new Map() }
  }

  /** `url` took the screen. */
  shows(url: string): void {
    const path = parseLocalPageUrl(url)?.path
    this.shown = path !== undefined && this.coming?.path === path ? this.coming : null
    this.coming = null
    this.rewatch()
  }

  /** The page's address changed without a load: its file was renamed or moved. */
  movedTo(path: string, real: string): void {
    const page = this.shown
    if (!page || page.path === path) return
    const own = page.files.get(page.real)
    Object.assign(page, { path, real })
    if (own !== undefined) page.files.set(real, own)
    this.watch.add(real)
  }

  /** The file at `real` is about to be read for the page: watched from now, so no write is missed. */
  reads(real: string): void {
    this.watch.add(real)
  }

  /** The file at `real` was served with this content; null when it is not there. */
  served(real: string, signature: Signature | null): void {
    for (const page of [this.shown, this.coming]) page?.files.set(real, signature ?? MISSING)
    this.watch.add(real)
    // The Editor's text came while the file was being read.
    const held = this.heldAt(real)
    if (held !== null && signature !== signatureOfBytes(held)) this.changed('stale')
  }

  /** The Editor's text to serve for the file at `real`; null when the disk holds it. */
  heldAt(real: string): string | null {
    return this.held?.real === real ? this.held.text : null
  }

  /** The Editor's text of the page's file (null: the disk holds it). True when the page shows another
   *  one and should load again. A page that says its file is missing stays so until Retry. */
  async setEditorText(path: string, real: string, held: EditorText | null): Promise<boolean> {
    this.held = held && { ...held, path, real }
    const now = held === null ? await signatureNow(real) : signatureOfBytes(held.text)
    const shown = (this.coming ?? this.shown)?.files.get(real)
    if (held === null && shown === MISSING) return false
    return shown !== undefined && now !== MISSING && now !== shown
  }

  /** Whether going to `url` would leave the page's file while it has unsaved edits. */
  leavesUnsaved(url: string): boolean {
    const path = this.held?.unsaved ? this.held.path : undefined
    return path !== undefined && this.shown?.path === path && parseLocalPageUrl(url)?.path !== path
  }

  /** How many folders are watched for the page. */
  get watched(): number {
    return this.watch.size
  }

  close(): void {
    this.batch.cancel()
    this.watch.close()
    this.shown = this.coming = this.held = null
  }

  private rewatch(): void {
    this.watch.set([...(this.shown?.files.keys() ?? []), ...(this.coming?.files.keys() ?? [])])
  }

  private async check(changes: Map<string, true> | null): Promise<void> {
    // A folder that was deleted and made again is watched again.
    this.rewatch()
    const page = this.shown
    if (!page) return
    const found = new Set<PageChange>()
    for (const real of [...(changes ?? page.files).keys()]) {
      if (!page.files.has(real)) continue
      const now = await signatureNow(real)
      if (this.shown !== page) return
      if (now === MISSING || now === page.files.get(real) || now === page.told.get(real)) continue
      page.told.set(real, now)
      found.add(real === page.real ? 'page' : written.get(real) === now ? 'stale' : 'files')
    }
    for (const change of found) this.changed(change)
  }
}
