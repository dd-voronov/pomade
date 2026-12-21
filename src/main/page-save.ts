// Pomade — T-375: `Save page as…`, the Electron half. The page of a browser tab is saved as a complete html
// (`page-save-core.ts` has the rest): a web page by Chromium (`webContents.savePage`, 'HTMLComplete': the
// file and a folder of its resources beside it), a local page from a snapshot of what it shows, read
// through the reading rules. The Save window and the notice are the downloads'.
//
// Nothing is saved from a page that shows nothing: a blank page, a page that failed to load, a source.

import { basename, dirname, extname, join } from 'node:path'

import type { WebContents } from 'electron'

import { hostOf, isWebAddress } from '@shared/browser'
import { isLocalPageUrl, parseLocalPageUrl } from '@shared/local-pages'
import { environment } from './downloads'
import { isSnapshot, pageFileName, runPageSave, snapshotScript, writeLocalPage, type PageSnapshot } from './page-save-core'
import { POMADE_WORLD } from './page-questions'

/** How long the page has to hand over its snapshot: one that is busy or has not finished loading
 *  does not hold the Save window back for ever. */
const SNAPSHOT_MS = 15_000

/** Whether the page shows something that can be saved. */
export function isSavable(url: string): boolean {
  return isWebAddress(url) || isLocalPageUrl(url)
}

async function snapshotOf(page: WebContents): Promise<PageSnapshot> {
  const read = page.executeJavaScriptInIsolatedWorld(POMADE_WORLD, [{ code: snapshotScript }]) as Promise<unknown>
  const timeout = new Promise<never>((_, fail) => setTimeout(() => fail(new Error('The page did not answer.')), SNAPSHOT_MS))
  const value = await Promise.race([read, timeout])
  if (!isSnapshot(value)) throw new Error('The page could not be read.')
  return value
}

/** Chromium names a page without a title by its address; that is no name. */
function titleOf(page: WebContents): string {
  const title = page.getTitle()
  const url = page.getURL()
  return title === url || title === url.replace(/^https?:\/\//i, '') ? '' : title
}

/** Save `page` as the Save window asks. Rejects when the page shows nothing that can be saved; any
 *  other failure is a notice. */
export async function savePageAs(page: WebContents, serve: (request: Request) => Promise<Response>): Promise<void> {
  const url = page.getURL()
  if (page.isDestroyed() || !isSavable(url)) throw new Error('There is nothing to save here.')
  const env = environment(page)
  const local = parseLocalPageUrl(url)
  const snapshot = local ? await snapshotOf(page) : null
  await runPageSave({
    ...env,
    name: () =>
      Promise.resolve(
        pageFileName(
          snapshot ? snapshot.title : titleOf(page),
          local ? basename(local.path, extname(local.path)) : hostOf(url)
        )
      ),
    write: async (html, folderName) => {
      if (snapshot) {
        await writeLocalPage(snapshot, url, { html, folder: join(dirname(html), folderName) }, serve)
        return
      }
      try {
        await page.savePage(html, 'HTMLComplete')
      } catch {
        throw new Error('The page could not be saved.')
      }
    }
  })
}
