// Pomade — T-387 (E-057): the comments on documents, stored ONLY in user data (never in the document, the
// workspace or git): `<userData>/doc-reviews/<key>.json`, one file per review (workspace + subject, see
// `subjectKey`). Every write is atomic, and all operations run in order on one queue, so a rename never
// crosses a write. A review with nothing in it has no file.
//
// A rename or move that Pomade makes carries the reviews along (`moveReviews`, called where local history is
// told of it) and tells the windows, which hold open reviews by subject.

import { app, type IpcMain } from 'electron'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'

import {
  emptyReview,
  isEmptyReview,
  movedSubject,
  SESSION_CLOSE_DELAY_MS,
  subjectKey,
  type Review,
  type ReviewsMoved,
  type ReviewSubject
} from '@shared/doc-comments'
import { CH, EV } from '@shared/ipc-api'
import { recoveryFileName } from '@shared/recovery'

import { setSessionDone } from './agent-sessions'
import { writeJsonAtomic } from './atomic-write'
import { requireRoot } from './fs-shared'
import { defineHandler } from './ipc'
import { tunedMs } from './test-tuning'
import { safeBroadcast } from './windows'

const CLOSE_DELAY_MS = tunedMs('POMADE_TEST_SESSION_CLOSE_DELAY_MS', SESSION_CLOSE_DELAY_MS)

interface StoredReview extends Review {
  /** Absolute workspace root the subject belongs to. */
  workspace: string
}

const reviewsDir = (): string => join(app.getPath('userData'), 'doc-reviews')
const fileOf = (workspace: string, subject: ReviewSubject): string =>
  join(reviewsDir(), recoveryFileName(`${workspace}\n${subjectKey(subject)}`))

let queue: Promise<unknown> = Promise.resolve()
function enqueue<T>(op: () => Promise<T>): Promise<T> {
  const next = queue.then(op, op)
  queue = next.catch(() => undefined)
  return next
}

async function readReview(file: string): Promise<StoredReview | null> {
  let text: string
  try {
    text = await fsp.readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  return JSON.parse(text) as StoredReview
}

async function getReview(subject: ReviewSubject): Promise<Review | null> {
  const workspace = requireRoot()
  return enqueue(async () => {
    const stored = await readReview(fileOf(workspace, subject))
    if (!stored) return null
    const { workspace: _workspace, ...review } = stored
    return { ...emptyReview(subject), ...review }
  })
}

async function putReview(review: Review): Promise<void> {
  const workspace = requireRoot()
  const file = fileOf(workspace, review.subject)
  return enqueue(async () => {
    if (isEmptyReview(review)) {
      await fsp.rm(file, { force: true })
      return
    }
    await fsp.mkdir(reviewsDir(), { recursive: true })
    await writeJsonAtomic(file, { ...review, workspace } satisfies StoredReview)
  })
}

/** Pomade renamed or moved `from` (a file or a folder) to `to`: their reviews follow. */
export async function moveReviews(from: string, to: string): Promise<void> {
  if (from === to) return
  const workspace = requireRoot()
  const move: ReviewsMoved = { from, to }
  await enqueue(async () => {
    const names = await fsp.readdir(reviewsDir()).catch(() => [])
    for (const name of names.filter((n) => n.endsWith('.json'))) {
      const file = join(reviewsDir(), name)
      const stored = await readReview(file).catch(() => null)
      const subject = stored?.workspace === workspace ? movedSubject(stored.subject, move) : null
      if (!stored || !subject) continue
      await writeJsonAtomic(fileOf(workspace, subject), { ...stored, subject } satisfies StoredReview)
      await fsp.rm(file, { force: true })
    }
  })
  safeBroadcast(EV.reviewsMoved, move)
}

export function registerCommentsStore(ipc: IpcMain): void {
  defineHandler(ipc, CH.comments.get, (_e, subject) => getReview(subject))
  defineHandler(ipc, CH.comments.put, (_e, review) => putReview(review))
  defineHandler(ipc, CH.comments.closeDelay, () => CLOSE_DELAY_MS)
  defineHandler(ipc, CH.comments.sessionDone, (_e, sessionId) => (typeof sessionId === 'string' ? setSessionDone(sessionId) : false))
}
