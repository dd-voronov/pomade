// Pomade — E-032: the closed-Pomade notice queue, served. `<userData>/notices/queue/` (a dev
// Pomade has its own user data) is drained when the renderer attaches — the notices posted while
// Pomade was closed — and watched from then on, so a backend or a command posting while Pomade
// runs is shown within moments. The watch is not a complete record: on macOS every `fs.watch` of
// the process shares one FSEvents stream, which is torn down and rebuilt whenever a watch is added
// or closed anywhere in Pomade, and an event that lands in between is never delivered. So the
// folder is also re-read every RESCAN_MS while watched: a notice whose event was lost shows then.
// Drains are serialized; the folder logic is `notice-queue-core.ts`.

import { mkdirSync, watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'

import { app, type IpcMain } from 'electron'

import { NOTICE_QUEUE_DIR } from 'pomade-kit/protocol'

import { CH, EV } from '@shared/ipc-api'
import type { DrainedQueueItem } from '@shared/types'
import { defineHandler } from './ipc'
import { simulatedLoss } from './fs-watch'
import { drainQueueDir } from './notice-queue-core'
import { safeBroadcast } from './windows'

/** A burst of files (one poster writing several) is drained once. */
const DRAIN_DEBOUNCE_MS = 100
/** The re-read that serves a file whose watch event was lost: one readdir of a (nearly always
 *  empty) folder. */
const RESCAN_MS = 2000

let watcher: FSWatcher | null = null
let chain: Promise<unknown> = Promise.resolve()
let timer: NodeJS.Timeout | null = null
let rescan: NodeJS.Timeout | null = null

function queueDir(): string {
  return join(app.getPath('userData'), NOTICE_QUEUE_DIR)
}

function drain(): Promise<DrainedQueueItem[]> {
  const next = chain.then(() => drainQueueDir(queueDir(), (m) => console.warn(`[pomade] ${m}`)))
  chain = next.catch(() => {})
  return next
}

/** Drain, and push what came out to the renderer. */
function serve(): Promise<void> {
  return drain().then(
    (notices) => {
      if (notices.length > 0) safeBroadcast(EV.noticesQueued, notices)
    },
    (err: unknown) => console.warn(`[pomade] notice queue: ${(err as Error).message}`)
  )
}

function startWatching(): void {
  if (!rescan) {
    let serving = false
    rescan = setInterval(() => {
      if (serving) return
      serving = true
      void serve().finally(() => (serving = false))
    }, RESCAN_MS)
  }
  if (watcher) return
  mkdirSync(queueDir(), { recursive: true })
  const lost = simulatedLoss()
  watcher = watch(queueDir(), (_event, filename) => {
    if (lost?.(filename)) return
    timer ??= setTimeout(() => {
      timer = null
      void serve()
    }, DRAIN_DEBOUNCE_MS)
  })
  watcher.on('error', () => {
    watcher?.close()
    watcher = null
  })
}

export function registerNoticeQueue(ipc: IpcMain): void {
  // The renderer is ready for notices: everything queued so far, then pushes as files arrive.
  defineHandler(ipc, CH.notices.attach, async () => {
    startWatching()
    return drain()
  })
  app.on('will-quit', () => {
    watcher?.close()
    watcher = null
    if (rescan) clearInterval(rescan)
    rescan = null
  })
}
