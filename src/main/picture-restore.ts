// Pomade — E-055: Restore for a picture that is no text. An editor would take a version as an unsaved edit;
// a picture has no editor, so the version goes to disk at once, byte for byte. The rule is that no picture is
// ever lost by it:
//
//   1. the version is read and checked by its store;
//   2. the picture on disk is read, and kept as a local version (`keepReplacedPicture`), flushed to the disk;
//      when that fails, Restore refuses and the file is as it was;
//   3. the version is written to a file beside it, which takes the picture's place by a rename, only while the
//      picture is still the one that was kept. Another writer's change in between starts again at 2.
//
// The check and the rename are two system calls in a row, as in `writeFileAtomic`: another process can land a
// write only between them.

import { execFile } from 'node:child_process'
import { constants, promises as fsp, renameSync, statSync, type Stats } from 'node:fs'
import { basename, dirname } from 'node:path'
import { promisify } from 'node:util'

import { EV } from '@shared/ipc-api'
import { MAX_FILE_BYTES } from '@shared/local-history'
import { isRasterPath, type PictureRestore, type PictureRestored } from '@shared/pictures'

import { createFileAtomic, tmpPath } from './atomic-write'
import { keepReplacedPicture, noteRestoredPicture } from './local-history'
import { notePomadeWrite } from './page-files'
import { findPictureVersion } from './picture-versions'
import { markRestored } from './recovery-store'
import { safeBroadcast } from './windows'
import { abs } from './ws-path'

const execFileP = promisify(execFile)

/** How often a picture that other writers keep changing is tried, and the pause between two tries. */
const ATTEMPTS = 5
const PAUSE_MS = 150

/** What a repository with Git LFS holds in the place of a large file. */
const LFS_POINTER = Buffer.from('version https://git-lfs.github.com/spec/')

const errorCode = (err: unknown): string | undefined => (err as NodeJS.ErrnoException).code

async function statOrNull(path: string): Promise<Stats | null> {
  try {
    return await fsp.stat(path)
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return null
    throw err
  }
}

/** Is the file one and the same, unwritten, in both? */
const sameState = (a: Stats, b: Stats): boolean =>
  a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs

async function readVersion(ref: unknown): Promise<Buffer> {
  const found = await findPictureVersion(ref)
  if (found.kind === 'absent') throw new Error('The file does not exist in that version.')
  const bytes = found.kind === 'kept' ? await found.read() : null
  if (!bytes || found.kind !== 'kept' || bytes.length !== found.size) throw new Error('This version is no longer kept.')
  if (bytes.subarray(0, LFS_POINTER.length).equals(LFS_POINTER)) {
    throw new Error('The repository holds only a Git LFS pointer to this version, not the picture.')
  }
  return bytes
}

/** Tell the renderer before the watchers can: the picture's tabs show it as Pomade's own change. */
function announce(path: string, mtimeMs: number): void {
  safeBroadcast(EV.pictureRestored, { path, mtimeMs } satisfies PictureRestored)
}

/** Put `next` in place of `target` while that is still as in `expected`; false when it no longer is. */
async function replace(path: string, target: string, next: Buffer, expected: Stats): Promise<boolean> {
  const tmp = tmpPath(target)
  try {
    // A copy first: the file keeps its permissions, its Finder tags and the day it was made.
    await execFileP('/bin/cp', ['-p', target, tmp])
    await fsp.writeFile(tmp, next, { flush: true })
    const { mtimeMs } = await fsp.stat(tmp)
    let now: Stats
    try {
      now = statSync(target)
    } catch {
      return false
    }
    if (!sameState(now, expected)) return false
    renameSync(tmp, target)
    announce(path, mtimeMs)
    return true
  } finally {
    await fsp.rm(tmp, { force: true })
  }
}

/** Put `next` where no file is; false when one has come to be there. */
async function create(path: string, target: string, next: Buffer): Promise<boolean> {
  try {
    // A discard takes the folder it emptied with it.
    await fsp.mkdir(dirname(target), { recursive: true })
    await createFileAtomic(target, next)
  } catch (err) {
    if (errorCode(err) === 'EEXIST') return false
    throw err
  }
  announce(path, statSync(target).mtimeMs)
  return true
}

async function restore(path: string, ref: unknown): Promise<PictureRestore> {
  const next = await readVersion(ref)
  const name = basename(path)
  // A link stays a link: the file it leads to is the one that is written.
  const target = await fsp.realpath(abs(path)).catch(() => abs(path))
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((done) => setTimeout(done, PAUSE_MS))
    const before = await statOrNull(target)
    if (!before) {
      if (!(await create(path, target, next))) continue
    } else {
      if (!before.isFile()) throw new Error(`${name} is not a file.`)
      if (before.size > MAX_FILE_BYTES.pictures) {
        throw new Error(
          `${name} on disk is larger than ${MAX_FILE_BYTES.pictures / 1024 / 1024} MB, too large to keep as a version. Nothing was changed: move it away first.`
        )
      }
      await fsp.access(target, constants.W_OK).catch(() => {
        throw new Error(`${name} is locked or read-only. Nothing was changed.`)
      })
      const current = await fsp.readFile(target)
      const after = await statOrNull(target)
      if (!after || !sameState(before, after)) continue
      if (current.equals(next)) return 'same'
      if (current.length > 0) await keepReplacedPicture(path, current, next.length)
      if (!(await replace(path, target, next, before))) continue
    }
    await notePomadeWrite(target, next)
    // The version is on disk: failing to list it as the newest one takes nothing away.
    await noteRestoredPicture(path, next).catch(() => undefined)
    // The file is back: its row under Discarded goes.
    await fsp.stat(target).then((st) => markRestored(path, st.mtimeMs)).catch(() => undefined)
    return before ? 'restored' : 'created'
  }
  throw new Error(`Another program keeps writing ${name}. Nothing was restored: try again when it is done.`)
}

/** One at a time: two would each take the other's write for another writer's. */
let queue: Promise<unknown> = Promise.resolve()

export function restorePicture(path: unknown, ref: unknown): Promise<PictureRestore> {
  if (typeof path !== 'string' || path.startsWith('/') || !isRasterPath(path)) {
    return Promise.reject(new Error(`Not a picture in this workspace: ${String(path)}`))
  }
  const next = queue.then(() => restore(path, ref))
  queue = next.catch(() => undefined)
  return next
}
