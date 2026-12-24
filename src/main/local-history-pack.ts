// Pomade — T-317: the file format of local history's packs (local-history-store.ts owns what is in them).
//
// A pack is a row of records, only ever appended to by the one Mac that owns it:
//
//   record   'PLH1' · u32 length of the meta · u32 length of the body · u32 CRC-32 of both · meta · body
//            (little-endian; the meta is JSON, one of `Meta` below)
//   body     a version's or a content's bytes, deflated when `z` is set; empty for the other kinds
//
// A pack is readable up to its first damaged or incomplete record, so one that was cut off by a crash, or
// that a folder sync has delivered in part, gives everything before that point. Every record is checked
// again when its body is read.
//
// An index (`<pack>.idx`) lists a finished pack's records without their bodies, so opening a store does not
// read the content of every pack. It is one record of the same form, written once, and only a shortcut: it
// counts while the pack has exactly the size it names, else the pack itself is read.

import { constants, promises as fsp } from 'node:fs'
import { promisify } from 'node:util'
import { crc32, deflateRaw, inflateRaw } from 'node:zlib'

import type { SnapshotOrigin } from '@shared/local-history'

import { writeFileAtomic } from './atomic-write'

const deflate = promisify<Uint8Array, Buffer>(deflateRaw)
const inflate = promisify<Uint8Array, Buffer>(inflateRaw)

const MAGIC = 0x31484c50 // 'PLH1'
const HEAD = 16

/** One version of the file at `p`: its content is the body, or, with an empty body, elsewhere in the same Mac's packs. */
export interface VersionMeta {
  k: 'v'
  p: string
  at: number
  h: string
  s: number
  o: SnapshotOrigin
  f?: string
  z?: 1
}
/** Content alone, for versions in other packs of the same Mac. */
export interface ContentMeta {
  k: 'b'
  h: string
  z?: 1
}
/** Every version observed at the path `f` until `at` belongs to the path `t` since. */
export interface MoveMeta {
  k: 'm'
  f: string
  t: string
  at: number
}
/** Every version observed before `b`, by any Mac, is removed. `hard`: at the user's request, so its bytes go
 *  too, not only when the pack that holds them has nothing else left. */
export interface FloorMeta {
  k: 'x'
  b: number
  hard?: 1
}
export type Meta = VersionMeta | ContentMeta | MoveMeta | FloorMeta

export interface PackRecord {
  meta: Meta
  /** Where the record starts in its pack, and its length in all. */
  off: number
  len: number
  /** The length of its body. */
  body: number
}

/** A pack's readable records; `good` is where the last of them ends. */
export interface PackContents {
  records: PackRecord[]
  good: number
}

function frame(meta: unknown, body: Uint8Array): Buffer {
  const text = Buffer.from(JSON.stringify(meta), 'utf8')
  const head = Buffer.alloc(HEAD)
  head.writeUInt32LE(MAGIC, 0)
  head.writeUInt32LE(text.length, 4)
  head.writeUInt32LE(body.length, 8)
  head.writeUInt32LE(crc32(body, crc32(text)), 12)
  return Buffer.concat([head, text, body])
}

/** The record that starts at `off`; null when there is no whole, undamaged one. */
function unframe(buf: Buffer, off: number): { meta: unknown; body: Buffer; len: number } | null {
  if (off + HEAD > buf.length || buf.readUInt32LE(off) !== MAGIC) return null
  const metaEnd = off + HEAD + buf.readUInt32LE(off + 4)
  const end = metaEnd + buf.readUInt32LE(off + 8)
  if (end > buf.length) return null
  const body = buf.subarray(metaEnd, end)
  const text = buf.subarray(off + HEAD, metaEnd)
  if (crc32(body, crc32(text)) !== buf.readUInt32LE(off + 12)) return null
  try {
    return { meta: JSON.parse(text.toString('utf8')), body, len: end - off }
  } catch {
    return null
  }
}

/** The bytes of one record. `z` in the meta says that `body` is deflated (`packBody`). */
export function encodeRecord(meta: Meta, body: Uint8Array = Buffer.alloc(0)): Buffer {
  return frame(meta, body)
}

/** Content as a record's body: deflated when that makes it smaller. */
export async function packBody(content: Uint8Array): Promise<{ z?: 1; body: Uint8Array }> {
  const small = await deflate(content)
  return small.length < content.length ? { z: 1, body: small } : { body: content }
}

export function scanPack(buf: Buffer): PackContents {
  const records: PackRecord[] = []
  let good = 0
  for (let r = unframe(buf, 0); r; r = unframe(buf, good)) {
    records.push({ meta: r.meta as Meta, off: good, len: r.len, body: r.body.length })
    good += r.len
  }
  return { records, good }
}

const indexFile = (pack: string): string => `${pack.slice(0, -'.pack'.length)}.idx`

type IndexRow = [meta: Meta, off: number, len: number, body: number]

/** Write the index of a pack that is finished; `size` is the pack's size on disk. */
export async function writeIndex(pack: string, size: number, contents: PackContents): Promise<void> {
  const rows: IndexRow[] = contents.records.map((r) => [r.meta, r.off, r.len, r.body])
  await writeFileAtomic(indexFile(pack), frame({ size, good: contents.good }, await deflate(Buffer.from(JSON.stringify(rows)))))
}

/** A pack's records, from its index when that fits the pack as it is; null when the pack is gone. */
export async function readPack(pack: string, size: number): Promise<(PackContents & { indexed: boolean }) | null> {
  try {
    const r = unframe(await fsp.readFile(indexFile(pack)), 0)
    const meta = r?.meta as { size?: number; good?: number } | undefined
    if (r && meta?.size === size && typeof meta.good === 'number') {
      const rows = JSON.parse((await inflate(r.body)).toString('utf8')) as IndexRow[]
      return { records: rows.map(([m, off, len, body]) => ({ meta: m, off, len, body })), good: meta.good, indexed: true }
    }
  } catch {
    // No index, or not a whole one: the pack says it all.
  }
  try {
    return { ...scanPack(await fsp.readFile(pack)), indexed: false }
  } catch {
    return null
  }
}

/** The bytes of one record as they are in the pack; null when they are not there undamaged. */
export async function readRecord(pack: string, r: Pick<PackRecord, 'off' | 'len'>): Promise<Buffer | null> {
  let file: fsp.FileHandle | undefined
  try {
    file = await fsp.open(pack, 'r')
    const buf = Buffer.alloc(r.len)
    const { bytesRead } = await file.read(buf, 0, r.len, r.off)
    return bytesRead === r.len && unframe(buf, 0)?.len === r.len ? buf : null
  } catch {
    return null
  } finally {
    await file?.close()
  }
}

/** The body of a record, as `packBody` made it; null when it is not there undamaged. */
export async function readBody(pack: string, r: Pick<PackRecord, 'off' | 'len'>): Promise<Buffer | null> {
  const raw = await readRecord(pack, r)
  const found = raw && unframe(raw, 0)
  if (!found) return null
  try {
    return (found.meta as { z?: 1 }).z ? await inflate(found.body) : found.body
  } catch {
    return null
  }
}

/** `raw`, a version's record, as a record of its content alone. */
export function contentRecord(raw: Buffer): { meta: ContentMeta; bytes: Buffer } | null {
  const found = unframe(raw, 0)
  if (!found) return null
  const { h, z } = found.meta as VersionMeta
  const meta: ContentMeta = z ? { k: 'b', h, z } : { k: 'b', h }
  return { meta, bytes: frame(meta, found.body) }
}

/** The pack's bytes so far have reached the disk itself. */
export async function flushPack(pack: string): Promise<void> {
  const file = await fsp.open(pack, 'r+')
  try {
    await file.sync()
  } finally {
    await file.close()
  }
}

/** Append `bytes` to the pack, which ends at `size` (0: it is new). False, with nothing written, when the
 *  file is not the one this Mac left there. `flush`: the bytes have reached the disk itself. */
export async function appendToPack(pack: string, size: number, bytes: Uint8Array, flush: boolean): Promise<boolean> {
  const flags = constants.O_WRONLY | constants.O_APPEND | (size === 0 ? constants.O_CREAT | constants.O_EXCL : 0)
  let file: fsp.FileHandle
  try {
    file = await fsp.open(pack, flags)
  } catch (err) {
    if (size > 0 && (err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
  try {
    if (size > 0 && (await file.stat()).size !== size) return false
    await file.writeFile(bytes)
    if (flush) await file.sync()
    return true
  } finally {
    await file.close()
  }
}

/** Remove a pack, then its index. */
export async function removePack(pack: string): Promise<void> {
  await fsp.rm(pack, { force: true })
  await fsp.rm(indexFile(pack), { force: true })
}

/** Is `name` a pack's file? A copy a folder sync made of one (`… (1).pack`) is read like any other. */
export const isPackName = (name: string): boolean => name.endsWith('.pack')
export const packOfIndex = (name: string): string | null => (name.endsWith('.idx') ? `${name.slice(0, -'.idx'.length)}.pack` : null)
