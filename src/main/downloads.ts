// Pomade — T-373: the browser session's downloads, handled in one place. Every download a page starts —
// a link, a `download` attribute, a file type the page cannot show, and later an image or a page saved
// from the context menu through `webContents.downloadURL` — reaches `will-download` of the browser's
// session, which opens the standard Save window (suggesting the file's name in the Downloads folder) and
// posts a Pomade notice that shows the file in Finder (`download-core.ts`). The download belongs to the
// session, not to the tab: it goes on when its tab closes. `Save page as…` (`page-save.ts`) uses the same
// Save window and notice.
//
// Under NODE_ENV=test the Save window is `dialog.showSaveDialog`, which a spec replaces.

import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { app, BrowserWindow, dialog, type Session, type WebContents } from 'electron'

import { EV } from '@shared/ipc-api'
import { runDownload, type DownloadEnv } from './download-core'
import { focusedOrFirstWindow, safeBroadcast } from './windows'

/** Where the bytes wait while the Save window is open. */
function stagingRoot(): string {
  return join(app.getPath('userData'), 'browser-downloads')
}

/** The window the download's page is in, else the one in front. */
function windowOf(page: WebContents | undefined): BrowserWindow | undefined {
  const host = page && !page.isDestroyed() ? page.hostWebContents : null
  const win = host ? BrowserWindow.fromWebContents(host) : null
  return win ?? focusedOrFirstWindow()
}

/** What handling a save of `page`'s asks of Pomade: its Save window and the notice. */
export function environment(page: WebContents | undefined): DownloadEnv {
  // A download's page can close before its Save window does; the window is fixed at the start.
  const win = windowOf(page)
  return {
    stagedPath: (name) => join(stagingRoot(), randomUUID(), name),
    ask: async (name) => {
      const options = {
        defaultPath: join(app.getPath('downloads'), name),
        properties: ['createDirectory', 'showOverwriteConfirmation'] as ('createDirectory' | 'showOverwriteConfirmation')[]
      }
      const answer = win && !win.isDestroyed() ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      return answer.canceled || !answer.filePath ? null : answer.filePath
    },
    home: homedir(),
    announce: (notice) => safeBroadcast(EV.noticesQueued, [{ ...notice, source: 'pomade', postedAt: new Date().toISOString() }])
  }
}

/** Handle the downloads of `s`. Whatever an earlier run left in the staging folder is dropped: no
 *  download outlives Pomade. */
export function watchDownloads(s: Session): void {
  rmSync(stagingRoot(), { recursive: true, force: true })
  s.on('will-download', (_event, item, page) => {
    void runDownload(item, environment(page)).catch((err: unknown) => {
      console.warn('[downloads]', err)
    })
  })
}
