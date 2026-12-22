// Pomade — T-387 (E-057): the comments on documents, stored ONLY in user data (never in the document, the
// workspace or git): `<userData>/doc-reviews/<key>.json`, one file per review (workspace + subject, see
// `subjectKey`). Every write is atomic, and all operations run in order on one queue, so a rename never
// crosses a write. A review with nothing in it has no file.
//
// The screenshots of drawn areas are files beside them, `<userData>/doc-review-shots/<id>.png`. A comment holds only the
// id, so a rename has nothing to carry. Nobody gives main a path: it is worked out from an id of the one
// form main gives out. A file goes when no comment has its id any more: at the write of a review that lost it, at
// `dropShot`, and at the start for what a crash left behind.
//
// A rename or move that Pomade makes carries the reviews along (`moveReviews`, called where local history is
// told of it) and tells the windows, which hold open reviews by subject.

import { app, type IpcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'

import {
  emptyReview,
  isEmptyReview,
  movedSubject,
  SESSION_CLOSE_DELAY_MS,
  shotsOf,
  subjectKey,
  type Review,
  type ReviewsMoved,
  type ReviewSubject
} from '@shared/doc-comments'
import { CH, EV } from '@shared/ipc-api'
import { recoveryFileName } from '@shared/recovery'

import { setSessionDone } from './agent-sessions'
import { writeFileAtomic, writeJsonAtomic } from './atomic-write'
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

const shotsDir = (): string => join(app.getPath('userData'), 'doc-review-shots')
const SHOT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The file of the screenshot `id`; null when that is no id of one. */
const shotFile = (id: unknown): string | null => (typeof id === 'string' && SHOT_ID.test(id) ? join(shotsDir(), `${id}.png`) : null)

const reviewFiles = async (): Promise<string[]> =>
  (await fsp.readdir(reviewsDir()).catch(() => [])).filter((n) => n.endsWith('.json')).map((n) => join(reviewsDir(), n))

/** Delete those of the screenshots `ids` that no comment has. While a review cannot be read, none: it may have them. */
async function dropUnused(ids: readonly unknown[]): Promise<void> {
  const files = ids.flatMap((id) => shotFile(id) ?? [])
  if (files.length === 0) return
  const used = new Set<string>()
  for (const file of await reviewFiles()) {
    const review = await readReview(file).catch(() => undefined)
    if (review === undefined) return
    for (const id of shotsOf(review?.comments ?? [])) used.add(shotFile(id) ?? '')
  }
  for (const file of files) if (!used.has(file)) await fsp.rm(file, { force: true })
}

/** Keep a screenshot: its id. */
export async function keepShot(png: Buffer): Promise<string> {
  const id = randomUUID()
  return enqueue(async () => {
    await fsp.mkdir(shotsDir(), { recursive: true })
    await writeFileAtomic(join(shotsDir(), `${id}.png`), png)
    return id
  })
}

async function shotPaths(ids: readonly unknown[]): Promise<Record<string, string>> {
  const paths: Record<string, string> = {}
  for (const id of ids) {
    const file = shotFile(id)
    if (file && (await fsp.stat(file).catch(() => null))?.isFile()) paths[id as string] = file
  }
  return paths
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
    const had = shotsOf((await readReview(file).catch(() => null))?.comments ?? [])
    if (isEmptyReview(review)) await fsp.rm(file, { force: true })
    else {
      await fsp.mkdir(reviewsDir(), { recursive: true })
      await writeJsonAtomic(file, { ...review, workspace } satisfies StoredReview)
    }
    const has = shotsOf(review.comments)
    await dropUnused(had.filter((id) => !has.includes(id)))
  })
}

/** Pomade renamed or moved `from` (a file or a folder) to `to`: their reviews follow. */
export async function moveReviews(from: string, to: string): Promise<void> {
  if (from === to) return
  const workspace = requireRoot()
  const move: ReviewsMoved = { from, to }
  await enqueue(async () => {
    for (const file of await reviewFiles()) {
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
  defineHandler(ipc, CH.comments.shotPaths, (_e, ids) => shotPaths(ids))
  defineHandler(ipc, CH.comments.dropShot, (_e, id) => enqueue(() => dropUnused([id])))
  void enqueue(async () => {
    const names = await fsp.readdir(shotsDir()).catch(() => [])
    await dropUnused(names.map((n) => n.replace(/\.png$/, '')))
  }).catch(() => undefined) // tried again at the next start
}
