// Pomade — T-204: byte-exact copies of discarded files that are no text a draft can hold (pictures, other
// binary files, files over 2 MB, text that is not UTF-8). User data only, beside the drafts:
//
//   <userData>/recovery/discarded/<key>.bin    the exact bytes
//   <userData>/recovery/discarded/<key>.json   its CopyRecord, written last: a copy without one is no copy
//
// The folder is this store's own: a Pomade that knows only `drafts/` never reads it, and local history
// (which lives in the workspace, with its own space) never pushes a copy out nor is pushed out by one.
//
// A copy is streamed, never held whole: written to a temporary file, flushed to the disk, read back and
// compared by its SHA-256, then named. It is kept DRAFT_TTL_MS and never removed earlier to make room:
// when the workspace's space (`DISCARD_SPACE_BYTES`) is full, `keepCopies` refuses and nothing is discarded.
// Every mutation runs on one FIFO queue, so a prune never meets a copy that is being written.

import { app } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, promises as fsp } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { DISCARD_SPACE_BYTES } from '@shared/git-ops'
import type { RemovalSize } from '@shared/local-history'
import {
  besideName,
  DRAFT_TTL_MS,
  draftsBefore,
  draftsToPrune,
  recoveryFileName,
  type DiscardedCopy,
  type DiscardRestore
} from '@shared/recovery'

import { tmpPath, writeFileAtomic } from './atomic-write'
import { abs, requireRoot } from './ws-path'

export interface CopyRecord extends DiscardedCopy {
  /** Absolute workspace root the file belongs to. */
  workspace: string
  /** SHA-256 of the bytes. */
  hash: string
  /** The file's permission bits. */
  mode: number
  /** When the file was last restored after this discard. */
  restoredAt?: number
}

/** Bytes to keep: `size` is what they must come to, `done` whether their source gave them all. */
export interface CopySource {
  id: string
  path: string
  reason: DiscardedCopy['reason']
  size: number
  mode: number
  open: () => { stream: Readable; done?: Promise<boolean> }
}

/** The bytes were not the ones that were asked for: another writer has the file. */
export class SourceChangedError extends Error {
  constructor(readonly path: string) {
    super(`${path} changed while it was copied`)
  }
}

const copiesDir = (): string => join(app.getPath('userData'), 'recovery', 'discarded')
const recordFile = (workspace: string, id: string): string => join(copiesDir(), recoveryFileName(`${workspace}\n${id}`))
const bytesFile = (record: string): string => record.replace(/\.json$/, '.bin')

let queue: Promise<unknown> = Promise.resolve()
function enqueue<T>(op: () => Promise<T>): Promise<T> {
  const next = queue.then(op, op)
  queue = next.catch(() => undefined)
  return next
}

/** Stream `from` into the new file `to`, flushed to the disk; resolves what went through. */
async function streamTo(from: Readable, to: string): Promise<{ hash: string; size: number }> {
  const hash = createHash('sha256')
  let size = 0
  await pipeline(
    from,
    async function* (chunks: AsyncIterable<Buffer>) {
      for await (const chunk of chunks) {
        hash.update(chunk)
        size += chunk.length
        yield chunk
      }
    },
    createWriteStream(to, { flags: 'wx', mode: 0o600, flush: true })
  )
  return { hash: hash.digest('hex'), size }
}

/** The SHA-256 of a file's bytes. */
export async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

interface Entry {
  file: string
  record: CopyRecord
}

const isRecord = (r: unknown): r is CopyRecord => {
  const c = r as CopyRecord | null
  return !!c && typeof c.id === 'string' && typeof c.path === 'string' && typeof c.workspace === 'string' && typeof c.hash === 'string'
}

async function names(): Promise<string[]> {
  try {
    return await fsp.readdir(copiesDir())
  } catch {
    return []
  }
}

async function readAll(): Promise<Entry[]> {
  const files = (await names()).filter((n) => n.endsWith('.json')).map((n) => join(copiesDir(), n))
  const entries = await Promise.all(
    files.map(async (file) => {
      try {
        return { file, record: JSON.parse(await fsp.readFile(file, 'utf8')) as unknown }
      } catch {
        return { file, record: null }
      }
    })
  )
  return entries.filter((e): e is Entry => isRecord(e.record))
}

async function mine(): Promise<Entry[]> {
  const workspace = requireRoot()
  return (await readAll()).filter((e) => e.record.workspace === workspace)
}

/** The record goes first: bytes without one are swept, a record without bytes would name nothing. */
async function remove(files: readonly string[]): Promise<void> {
  for (const file of files) {
    await fsp.rm(file, { force: true })
    await fsp.rm(bytesFile(file), { force: true })
  }
}

const expired = (entries: readonly Entry[], now: number): string[] =>
  draftsToPrune(entries.map((e) => ({ file: e.file, discardedAt: e.record.discardedAt })), now).map((e) => e.file)

const sizeOf = (entries: readonly Entry[]): number => entries.reduce((n, e) => n + e.record.size, 0)

/** The bytes the current workspace can still keep; copies past their time count for nothing. */
export async function spaceLeft(now = Date.now()): Promise<number> {
  const entries = await mine()
  const gone = new Set(expired(entries, now))
  return DISCARD_SPACE_BYTES - sizeOf(entries.filter((e) => !gone.has(e.file)))
}

async function keepOne(source: CopySource, workspace: string, discardedAt: number): Promise<{ file: string; hash: string }> {
  const file = recordFile(workspace, source.id)
  const tmp = tmpPath(bytesFile(file))
  try {
    const { stream, done } = source.open()
    const written = await streamTo(stream, tmp)
    if ((done && !(await done)) || written.size !== source.size) throw new SourceChangedError(source.path)
    if ((await hashFile(tmp)) !== written.hash) throw new Error('the copy on disk is not the same')
    await fsp.rename(tmp, bytesFile(file))
    const { id, path, reason, size, mode } = source
    const record: CopyRecord = { id, path, reason, size, mode, workspace, discardedAt, hash: written.hash }
    await writeFileAtomic(file, JSON.stringify(record, null, 2), { flush: true })
    return { file, hash: written.hash }
  } catch (err) {
    await remove([file])
    throw err
  } finally {
    await fsp.rm(tmp, { force: true })
  }
}

/** Keep every source, or none: resolves each one's hash by its id once all are on the disk and checked. */
export function keepCopies(sources: readonly CopySource[], now = Date.now()): Promise<Map<string, string>> {
  const workspace = requireRoot()
  return enqueue(async () => {
    const hashes = new Map<string, string>()
    if (sources.length === 0) return hashes
    await fsp.mkdir(copiesDir(), { recursive: true })
    await remove(expired(await readAll(), now))
    if (sources.reduce((n, s) => n + s.size, 0) > (await spaceLeft(now))) {
      throw new Error('the space for discarded copies is full')
    }
    const written: string[] = []
    try {
      for (const source of sources) {
        const { file, hash } = await keepOne(source, workspace, now)
        written.push(file)
        hashes.set(source.id, hash)
      }
    } catch (err) {
      await remove(written)
      throw err
    }
    return hashes
  })
}

/** Remove copies kept for a discard that then did not happen. */
export function dropCopies(ids: readonly string[]): Promise<void> {
  const workspace = requireRoot()
  return enqueue(() => remove(ids.map((id) => recordFile(workspace, id))))
}

/** The current workspace's copies, newest first (optionally of one file). */
export async function listCopies(path?: string): Promise<CopyRecord[]> {
  return (await mine())
    .map((e) => e.record)
    .filter((r) => path === undefined || r.path === path)
    .sort((a, b) => b.discardedAt - a.discardedAt)
}

export async function findCopy(path: string, id: string): Promise<CopyRecord | null> {
  return (await listCopies(path)).find((r) => r.id === id) ?? null
}

/** A copy's bytes, whole; null when they are gone or no longer the ones that were kept. */
export async function readCopy(record: CopyRecord): Promise<Buffer | null> {
  try {
    const bytes = await fsp.readFile(bytesFile(recordFile(record.workspace, record.id)))
    return createHash('sha256').update(bytes).digest('hex') === record.hash ? bytes : null
  } catch {
    return null
  }
}

/** Write a copy's exact bytes to the file it was made of. A file that is there is never replaced: the answer
 *  is then `taken`, with the free name beside it that `beside` writes to. */
export async function restoreCopy(record: CopyRecord, beside: boolean): Promise<DiscardRestore> {
  const nameAt = (n: number): string => (beside ? besideName(record.path, n) : record.path)
  const exists = (rel: string): Promise<boolean> => fsp.lstat(abs(rel)).then(() => true, () => false)
  const taken = async (): Promise<DiscardRestore> => {
    let n = 1
    while (await exists(besideName(record.path, n))) n++
    return { kind: 'taken', beside: besideName(record.path, n) }
  }
  if (!beside && (await exists(record.path))) return taken()
  const target = abs(record.path)
  await fsp.mkdir(dirname(target), { recursive: true })
  const tmp = tmpPath(target)
  try {
    const { hash, size } = await streamTo(createReadStream(bytesFile(recordFile(record.workspace, record.id))), tmp).catch(
      (err: NodeJS.ErrnoException) => {
        throw err.code === 'ENOENT' ? new Error('This copy is no longer kept.') : err
      }
    )
    if (hash !== record.hash || size !== record.size) throw new Error('The kept copy is damaged. Nothing was written.')
    await fsp.chmod(tmp, record.mode)
    for (let n = 1; ; n++) {
      const path = nameAt(n)
      try {
        // A link fails where anything exists, so nothing is ever replaced.
        await fsp.link(tmp, abs(path))
        return { kind: 'restored', path }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
        if (!beside) return await taken()
      }
    }
  } finally {
    await fsp.rm(tmp, { force: true })
  }
}

/** Note on the path's copies that the file was restored at `at`. */
export function markCopiesRestored(path: string, at: number): Promise<void> {
  return enqueue(async () => {
    for (const { file, record } of await mine()) {
      if (record.path === path) await writeFileAtomic(file, JSON.stringify({ ...record, restoredAt: at }, null, 2))
    }
  })
}

export function forgetCopies(path: string): Promise<void> {
  return enqueue(async () => remove((await mine()).filter((e) => e.record.path === path).map((e) => e.file)))
}

/** Launch-time housekeeping, across every workspace: copies past their time, and what a crash left behind.
 *  Bytes whose record is missing or unreadable go only once they are that old themselves. */
export function pruneCopies(now = Date.now()): Promise<void> {
  return enqueue(async () => {
    const entries = await readAll()
    const gone = expired(entries, now)
    await remove(gone)
    const known = new Set(entries.flatMap((e) => [e.file, bytesFile(e.file)]))
    for (const name of await names()) {
      const file = join(copiesDir(), name)
      if (known.has(file)) continue
      const old = await fsp.stat(file).then((st) => now - st.mtimeMs > DRAFT_TTL_MS, () => false)
      if (old || name.endsWith('.tmp')) await fsp.rm(file, { force: true })
    }
  })
}

const before = async (moment: number): Promise<Entry[]> => {
  const entries = await mine()
  const picked = new Set(draftsBefore(entries.map((e) => ({ file: e.file, discardedAt: e.record.discardedAt })), moment).map((e) => e.file))
  return entries.filter((e) => picked.has(e.file))
}
const removalOf = (entries: readonly Entry[]): RemovalSize => ({ versions: entries.length, bytes: sizeOf(entries) })

/** What `purgeCopies(moment)` would delete. */
export async function measureCopies(moment: number): Promise<RemovalSize> {
  return removalOf(await before(moment))
}

/** Delete the current workspace's copies discarded before `moment`. */
export function purgeCopies(moment: number): Promise<RemovalSize> {
  return enqueue(async () => {
    const entries = await before(moment)
    await remove(entries.map((e) => e.file))
    return removalOf(entries)
  })
}
