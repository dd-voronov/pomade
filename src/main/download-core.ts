// Pomade — T-373: what happens to one download of the browser's session, without Electron: the
// Save window's answer, where the bytes wait meanwhile, and the notice that ends it. `downloads.ts`
// wires it to the session; any later way to save from a page (an image, the page itself) reaches the
// same path by starting a download in that session, or calls `placeFile` and `savedNotice` directly.
//
// Electron takes the save path synchronously, in `will-download`; the Save window is asynchronous. So
// the bytes start into a staging folder of Pomade's own, and move to the path the window answers when
// both the answer and the download are in. Cancel in the window cancels the download and says nothing.
// A download that stops short leaves nothing at the chosen path: the staging folder is removed and a
// notice says so. The first interruption ends it: Chromium would retry a broken connection on its own,
// again and again and never report an end, so the download is cancelled and the page's link tried again.
// A file that appeared at the chosen path after the window asked is never replaced: the new one is saved
// beside it under a numbered name.

import { promises as fs } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'

import type { DrainedNotice } from '@shared/types'

export type DownloadEnd = 'completed' | 'cancelled' | 'interrupted'

/** The part of Electron's `DownloadItem` a download's handling uses. */
export interface DownloadItemLike {
  getFilename(): string
  setSavePath(path: string): void
  cancel(): void
  once(event: 'done', listener: (event: unknown, state: DownloadEnd) => void): unknown
  on(event: 'updated', listener: (event: unknown, state: 'progressing' | 'interrupted') => void): unknown
}

/** What a download's handling needs from outside. */
export interface DownloadEnv {
  /** Where the bytes wait for the Save window, for a file called `name`; the folder is made by Electron. */
  stagedPath(name: string): string
  /** The Save window, suggesting `name`: the path chosen, null for Cancel. */
  ask(name: string): Promise<string | null>
  /** The folder is shown in notices with `~` for the home folder. */
  home: string
  /** Show a notice. */
  announce(notice: Pick<DrainedNotice, 'title' | 'body' | 'action'>): void
}

/** The name a download is suggested under: the name the server or address gave, with nothing that
 *  would climb out of a folder or hide the file. */
export function suggestedName(raw: string): string {
  const name = raw
    .replace(/[\\/\u0000-\u001f]/g, '_')
    .replace(/^[.\s]+/, '')
    .trim()
  if (name === '') return 'download'
  if (name.length <= 200) return name
  const ext = extname(name)
  return name.slice(0, 200 - ext.length) + ext
}

/** `report.pdf` → `report (2).pdf`, in the same folder. */
export function numberedPath(path: string, n: number): string {
  const ext = extname(path)
  return join(dirname(path), `${basename(path, ext)} (${n})${ext}`)
}

/** A folder as a notice shows it: the home folder as `~`. */
export function shownFolder(folder: string, home: string): string {
  return folder === home ? '~' : folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder
}

const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException).code

/** Move `from` to `to`, replacing what is there (the Save window asked for that), across volumes too. */
async function replaceFile(from: string, to: string): Promise<void> {
  try {
    await fs.rename(from, to)
  } catch (err) {
    if (codeOf(err) !== 'EXDEV') throw err
    await fs.copyFile(from, to)
    await fs.rm(from, { force: true })
  }
}

/** Put `from` at `to`. With `replace` the file there is replaced (the Save window asked); without, a
 *  file that is there stays and the new one takes the next numbered name. Returns the path it landed at. */
export async function placeFile(from: string, to: string, replace: boolean): Promise<string> {
  if (replace) {
    await replaceFile(from, to)
    return to
  }
  for (let n = 0; ; n++) {
    const candidate = n === 0 ? to : numberedPath(to, n)
    try {
      await fs.link(from, candidate)
    } catch (err) {
      if (codeOf(err) === 'EEXIST' && n < 1000) continue
      // Another volume, or a disk without hard links (exFAT, many network shares): copy instead.
      try {
        await fs.copyFile(from, candidate, fs.constants.COPYFILE_EXCL)
      } catch (copyErr) {
        if (codeOf(copyErr) === 'EEXIST' && n < 1000) continue
        throw copyErr
      }
    }
    await fs.rm(from, { force: true })
    return candidate
  }
}

/** The notice for a file saved at `path`, which clicks through to Finder. `asked` is the path the
 *  Save window gave when the file landed elsewhere. */
export function savedNotice(path: string, home: string, asked?: string): Pick<DrainedNotice, 'title' | 'body' | 'action'> {
  const where = `Saved to ${shownFolder(dirname(path), home)}`
  return {
    title: `Downloaded ${basename(path)}`,
    body: asked !== undefined && asked !== path ? `${where}, since ${basename(asked)} is already there` : where,
    action: { kind: 'revealInFinder', path }
  }
}

function failedNotice(name: string, end: DownloadEnd): Pick<DrainedNotice, 'title' | 'body'> {
  return {
    title: `Could not download ${name}`,
    body: end === 'cancelled' ? 'The download was cancelled. Nothing was saved.' : 'The download stopped before the file was complete. Nothing was saved.'
  }
}

/** Handle one download from its start, in `will-download`: everything up to the first `await` is
 *  synchronous, as Electron needs the save path before the event returns. */
export async function runDownload(item: DownloadItemLike, env: DownloadEnv): Promise<void> {
  const name = suggestedName(item.getFilename())
  const staged = env.stagedPath(name)
  item.setSavePath(staged)
  let ended = false
  let broke = false
  const end = new Promise<DownloadEnd>((resolve) =>
    item.once('done', (_e, state) => {
      ended = true
      resolve(broke ? 'interrupted' : state)
    })
  )
  item.on('updated', (_e, state) => {
    if (state !== 'interrupted' || ended || broke) return
    broke = true
    item.cancel()
  })
  try {
    const chosen = await env.ask(name).catch(() => null)
    if (chosen === null) {
      if (!ended) item.cancel()
      await end // the staging folder goes only once nothing writes to it
      return
    }
    // The Save window has asked about a file already there; one that appears later is another's.
    const replace = await fs.access(chosen).then(() => true, () => false)
    const state = await end
    if (state !== 'completed') {
      env.announce(failedNotice(name, state))
      return
    }
    try {
      env.announce(savedNotice(await placeFile(staged, chosen, replace), env.home, chosen))
    } catch (err) {
      env.announce({ title: `Could not save ${name}`, body: err instanceof Error ? err.message : String(err) })
    }
  } finally {
    await fs.rm(dirname(staged), { recursive: true, force: true })
  }
}
