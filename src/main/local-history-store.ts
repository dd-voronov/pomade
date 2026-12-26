// Pomade — E-044: the local-history snapshot store of one workspace. It lives in the workspace
// (`Apps/Pomade/local-history/`, shared/local-history.ts `localHistoryStoreDir`), so it travels with
// a copy of the workspace; it keeps itself out of git with its own `.gitignore`. Pruned by age and by
// size. A workspace has one per kind of version (`VersionKind`): the texts in that folder, the pictures
// in `pictures/` inside it. They differ in how content is named: a text's hash is the one the renderer
// computes too (`blobHash`), any other content's is its SHA-256, checked again when it is read.
//
//   <dir>/packs/<machine>/<day>-<random>.pack   what one Mac kept on one day (local-history-pack.ts); a pack
//                                               that reaches PACK_BYTES is finished and another begun
//   <dir>/packs/<machine>/<day>-<random>.idx    a finished pack's index
//   <dir>/blobs/, <dir>/paths/                  an older Pomade's versions, read beside the packs
//                                               (local-history-loose.ts)
//
// The folder is synced between Macs file by file, so a Mac writes in its own `packs/<machine>/` only, a file
// that still grows stays small, and whatever arrives may be incomplete or late. Every Mac reads all packs
// as one log and comes to the same history, in whatever order they arrive:
//
//   a version   belongs to the path it was observed at, and from there to wherever later moves took it
//   a move      takes the versions observed at the old path until then, whichever Mac kept them
//   a floor     removes every version observed before a moment, whichever Mac kept them. The size cap and
//               the user's Delete write one; the 7 days need none, each Mac knows the time
//
// What a floor or the 7 days remove is out of the history at once. Its bytes go when nothing else is left in
// their pack: a whole file is deleted, none rewritten. A `hard` floor, the user's own request, rewrites the
// packs it cuts through, so the bytes go at once; another Mac does the same with its packs when it learns of it.
//
// Paths, times and hashes of all versions are held in memory, contents never. Every mutation runs on ONE FIFO
// queue. The clock, the retention and the size cap are injected (tests pin them); the cap is the user's
// setting and changes while the store is open (`setCap`).

import { createHash, randomBytes } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { basename, join } from 'node:path'
import { setImmediate as breathe } from 'node:timers/promises'

import {
  PICTURES_STORE_DIR,
  SNAPSHOT_CAP_BYTES,
  SNAPSHOT_TTL_MS,
  blobHash,
  capFloor,
  removalBefore,
  snapshotRef,
  type KeptSnapshot,
  type RemovalSize,
  type SnapshotEntry,
  type SnapshotOrigin,
  type SnapshotRef
} from '@shared/local-history'
import { localDay } from '@shared/perf-log'

import { writeFileAtomic } from './atomic-write'
import { LooseVersions } from './local-history-loose'
import {
  appendToPack,
  contentRecord,
  encodeRecord,
  flushPack,
  isPackName,
  packBody,
  packOfIndex,
  readBody,
  readPack,
  readRecord,
  removePack,
  writeIndex,
  type FloorMeta,
  type Meta,
  type MoveMeta,
  type PackRecord,
  type VersionMeta
} from './local-history-pack'

export interface LocalHistoryStoreOptions {
  /** The store's root directory. */
  dir: string
  /** What the content is: texts (the default), or bytes of any kind. */
  content?: 'text' | 'bytes'
  /** This Mac's own folder under `packs/` (`machineId`). */
  machine?: () => Promise<string>
  now?: () => number
  ttlMs?: number
  capBytes?: number
  packBytes?: number
  /** Other Macs' packs are looked at again after this long. */
  lookEveryMs?: number
}

/** The folders of both of a workspace's stores (`createStoreDirs`), `dir` being the texts'. */
export async function createLocalHistoryDirs(dir: string): Promise<void> {
  await createStoreDirs(dir)
  await createStoreDirs(join(dir, PICTURES_STORE_DIR))
}

/** A store's folders and its `.gitignore` (`*`: nothing in the store is ever committed); what is
 *  already there is left as it is. The workspace bootstrap calls it when a workspace becomes
 *  active, before any watcher runs, so a first snapshot never creates folders mid-session. */
export async function createStoreDirs(dir: string): Promise<void> {
  await fsp.mkdir(join(dir, 'packs'), { recursive: true })
  const ignore = join(dir, '.gitignore')
  if (!(await fsp.stat(ignore).then(() => true, () => false))) await writeFileAtomic(ignore, '*\n')
}

const DAY_MS = 24 * 60 * 60 * 1000
/** The least a secured snapshot has left of its time. */
const SPARE_MS = DAY_MS
/** A pack takes no more records at this size: a folder sync sends the whole file again after each one. */
const PACK_BYTES = 4 * 1024 * 1024
const LOOK_EVERY_MS = 5000
/** Records handled between two breaths of the event loop. */
const SLICE = 5000

/** A record, and the Mac whose pack it is in. */
type Stored = PackRecord & { by: string }
type StoredVersion = Stored & { meta: VersionMeta }

interface Pack {
  file: string
  by: string
  size: number
  mtimeMs: number
  /** Where its readable records end. */
  good: number
  indexed: boolean
  records: Stored[]
  /** content hash → the record whose body it is. */
  contents: Map<string, Stored>
}

/** A record about to be appended. */
interface Item {
  meta: Meta
  bytes: Buffer
  body: number
  /** It comes from another pack, so the history has it. */
  carried?: true
}

/** A version as the history lists it, and the Mac that kept it ('' for a loose file's). */
type Held = SnapshotEntry & { by: string }

const isVersion = (r: Stored): r is StoredVersion => r.meta.k === 'v'

function item(meta: Meta, body?: Uint8Array): Item {
  return { meta, bytes: encodeRecord(meta, body), body: body?.length ?? 0 }
}

function heldOf(r: StoredVersion): Held {
  const { at, h, s, o, f } = r.meta
  return f === undefined ? { at, hash: h, size: s, origin: o, by: r.by } : { at, hash: h, size: s, origin: o, from: f, by: r.by }
}

/** What all packs together say. */
class History {
  /** path → the packs' versions that belong to it now, oldest first. */
  readonly byPath = new Map<string, StoredVersion[]>()
  /** path → the moves away from it, oldest first. */
  private readonly away = new Map<string, MoveMeta[]>()
  /** path → the paths something was moved from to it. */
  private readonly sources = new Map<string, Set<string>>()
  /** path → the time of the last move from or to it. */
  private readonly movedAt = new Map<string, number>()
  /** The latest floor, and the latest hard one. */
  floor = 0
  hard = 0

  constructor(private readonly now: () => number) {}

  addMove(m: MoveMeta): void {
    const away = this.away.get(m.f) ?? []
    let i = away.length
    while (i > 0 && away[i - 1].at > m.at) i--
    away.splice(i, 0, m)
    this.away.set(m.f, away)
    this.sources.set(m.t, (this.sources.get(m.t) ?? new Set()).add(m.f))
    for (const p of [m.f, m.t]) this.movedAt.set(p, Math.max(this.lastMove(p), m.at))
  }

  addFloor(x: FloorMeta): void {
    // A floor ahead of time comes from a Mac whose clock is wrong: it would hide all that is kept until then.
    if (x.b > this.now() + DAY_MS) return
    this.floor = Math.max(this.floor, x.b)
    if (x.hard) this.hard = Math.max(this.hard, x.b)
  }

  /** Where a version observed at `path` belongs now. */
  resolve(path: string, at: number): string {
    for (;;) {
      const next = this.away.get(path)?.find((m) => m.at >= at)
      if (!next) return path
      path = next.t
      at = next.at + 1
    }
  }

  lastMove(path: string): number {
    return this.movedAt.get(path) ?? 0
  }

  /** Every other path whose versions may have come to `path`. */
  cameFrom(path: string): Set<string> {
    const all = new Set([path])
    for (const p of all) for (const from of this.sources.get(p) ?? []) all.add(from)
    all.delete(path)
    return all
  }

  /** Put a version at the path it belongs to; one that is there already, from a copy of its pack, once. */
  place(r: StoredVersion, path = this.resolve(r.meta.p, r.meta.at)): void {
    const list = this.byPath.get(path)
    if (!list) {
      this.byPath.set(path, [r])
      return
    }
    let i = list.length
    while (i > 0 && list[i - 1].meta.at > r.meta.at) i--
    for (let j = i - 1; j >= 0 && list[j].meta.at === r.meta.at; j--) if (list[j].meta.h === r.meta.h) return
    list.splice(i, 0, r)
  }

  /** This Mac's own move, made now: all that is at the old path goes along. */
  move(m: MoveMeta): void {
    this.addMove(m)
    const moving = this.byPath.get(m.f) ?? []
    this.byPath.delete(m.f)
    for (const r of moving) this.place(r, m.t)
  }

  /** Forget the versions observed before `floor`. */
  dropBefore(floor: number): void {
    for (const [path, list] of this.byPath) {
      if (list[0].meta.at >= floor) continue
      const kept = list.filter((r) => r.meta.at >= floor)
      if (kept.length > 0) this.byPath.set(path, kept)
      else this.byPath.delete(path)
    }
  }
}

export class LocalHistoryStore {
  private readonly dir: string
  private readonly bytes: boolean
  private readonly machine: () => Promise<string>
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly packBytes: number
  private readonly lookEveryMs: number
  private readonly loose: LooseVersions
  private capBytes: number
  private queue: Promise<unknown> = Promise.resolve()

  /** This Mac's folder name. */
  private me = ''
  private packs = new Map<string, Pack>()
  /** This Mac's pack that takes the next record. */
  private open: Pack | null = null
  private history: History | null = null
  private lookedAt = 0
  private lastMoment = 0
  /** Every path's newest snapshot, loose files included; made when it is first needed (`known`). */
  private tips: Map<string, KeptSnapshot> | null = null
  /** The loose files `tips` was made from. */
  private tipsOf: unknown = null
  /** Prunes up to this moment have been told to the caller. */
  private told = 0

  constructor(opts: LocalHistoryStoreOptions) {
    this.dir = opts.dir
    this.bytes = opts.content === 'bytes'
    this.machine = opts.machine ?? (() => Promise.resolve('this-mac'))
    this.now = opts.now ?? Date.now
    this.ttlMs = opts.ttlMs ?? SNAPSHOT_TTL_MS
    this.capBytes = opts.capBytes ?? SNAPSHOT_CAP_BYTES
    this.packBytes = opts.packBytes ?? PACK_BYTES
    this.lookEveryMs = opts.lookEveryMs ?? LOOK_EVERY_MS
    this.loose = new LooseVersions(this.dir, this.bytes ? '.bin' : '.txt')
  }

  /** The hash this store names `content` by. */
  hashOf(content: string | Uint8Array): string {
    if (this.bytes) return createHash('sha256').update(content).digest('hex')
    return blobHash(typeof content === 'string' ? content : Buffer.from(content).toString('utf8'))
  }

  /** The store's folders and its `.gitignore` (`*`: nothing in the store is ever committed). */
  ensureDirs(): Promise<void> {
    return createStoreDirs(this.dir)
  }

  private enqueue<T>(op: (history: History) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => op(await this.ready())
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => undefined)
    return next
  }

  // ── reading the packs ─────────────────────────────────────────────────────

  /** The history as all packs have it: read on first need, then kept current with what other Macs add. */
  private async ready(): Promise<History> {
    if (!this.history) {
      this.me = await this.machine()
      await this.loose.open()
      await this.look(true)
      const today = localDay(new Date(this.now()))
      for (const p of this.own()) {
        const takesMore = !p.indexed && p.good === p.size && p.size > 0 && p.size < this.packBytes
        if (takesMore && basename(p.file).startsWith(today) && p.mtimeMs > (this.open?.mtimeMs ?? 0)) this.open = p
      }
    } else if (Date.now() - this.lookedAt >= this.lookEveryMs) {
      await this.look(false)
    }
    return this.history!
  }

  private own(): Pack[] {
    return [...this.packs.values()].filter((p) => p.by === this.me)
  }

  /** Read the packs that are new or have changed: every Mac's the first time, then the others' only. */
  private async look(first: boolean): Promise<void> {
    this.lookedAt = Date.now()
    const root = join(this.dir, 'packs')
    const found = new Set<string>()
    const fresh: Stored[] = []
    const strings = new Map<string, string>()
    let again = first
    for (const by of (await fsp.readdir(root).catch(() => [])).sort()) {
      if (by === this.me && !first) continue
      for (const name of (await fsp.readdir(join(root, by)).catch(() => [])).filter(isPackName).sort()) {
        const file = join(root, by, name)
        const st = await fsp.stat(file).catch(() => null)
        if (!st) continue
        found.add(file)
        const known = this.packs.get(file)
        if (known && known.size === st.size && known.mtimeMs === st.mtimeMs) continue
        const pack = await this.load(file, by, st, strings)
        if (!pack) continue
        // A pack only grows: what was read of it before stays as it is placed.
        const before = known?.records.length ?? 0
        const last = known?.records[before - 1]
        if (known && last && pack.records[before - 1]?.off !== last.off) again = true
        else if (known) pack.records = known.records.concat(pack.records.slice(before))
        this.packs.set(file, pack)
        for (let i = before; i < pack.records.length; i++) fresh.push(pack.records[i])
      }
    }
    for (const p of [...this.packs.values()]) {
      if (p.by === this.me || found.has(p.file)) continue
      this.packs.delete(p.file)
      again = true
    }
    if (again || fresh.some((r) => r.meta.k === 'm' || r.meta.k === 'x')) await this.rebuild()
    else for (const r of fresh) if (isVersion(r)) this.placed(this.history!, r)
  }

  private async load(file: string, by: string, st: { size: number; mtimeMs: number }, strings: Map<string, string>): Promise<Pack | null> {
    const read = await readPack(file, st.size)
    if (!read) return null
    // Equal paths and hashes are held once.
    const one = (s: string): string => {
      const known = strings.get(s)
      if (known === undefined) strings.set(s, s)
      return known ?? s
    }
    const pack: Pack = { file, by, size: st.size, mtimeMs: st.mtimeMs, good: read.good, indexed: read.indexed, records: [], contents: new Map() }
    for (const r of read.records) {
      const m = r.meta
      if (m.k === 'v') {
        m.p = one(m.p)
        if (m.f !== undefined) m.f = one(m.f)
      } else if (m.k === 'm') {
        m.f = one(m.f)
        m.t = one(m.t)
      }
      if (m.k === 'v' || m.k === 'b') m.h = one(m.h)
      this.hold(pack, r)
    }
    return pack
  }

  private hold(pack: Pack, r: PackRecord): Stored {
    const stored: Stored = { ...r, by: pack.by }
    pack.records.push(stored)
    if ((r.meta.k === 'v' || r.meta.k === 'b') && r.body > 0) pack.contents.set(r.meta.h, stored)
    return stored
  }

  private async rebuild(): Promise<void> {
    const history = new History(this.now)
    const packs = [...this.packs.values()].sort((a, b) => (basename(a.file) < basename(b.file) ? -1 : 1))
    for (const p of packs) {
      for (const { meta } of p.records) {
        if (meta.k === 'm') history.addMove(meta)
        else if (meta.k === 'x') history.addFloor(meta)
      }
    }
    if (!this.history) this.told = history.floor
    let n = 0
    for (const p of packs) {
      for (const r of p.records) {
        // One that is past its time is held until a prune has told so.
        if (isVersion(r) && r.meta.at >= this.told) history.place(r)
        if (++n % SLICE === 0) await breathe()
      }
    }
    this.history = history
    this.tips = null
  }

  private placed(history: History, r: StoredVersion): void {
    history.place(r)
    this.tip(history.resolve(r.meta.p, r.meta.at), { at: r.meta.at, hash: r.meta.h, size: r.meta.s })
  }

  private tip(path: string, e: KeptSnapshot): void {
    if (this.tips && e.at >= (this.tips.get(path)?.at ?? 0)) this.tips.set(path, e)
  }

  /** What was observed before this moment is removed. */
  private floor(history: History): number {
    return Math.max(history.floor, this.now() - this.ttlMs)
  }

  /** The path's versions, oldest first, one entry per record. */
  private async held(history: History, path: string): Promise<Held[]> {
    const floor = this.floor(history)
    const all = (history.byPath.get(path) ?? []).filter((r) => r.meta.at >= floor).map(heldOf)
    const packed = all.length
    for (const raw of [path, ...[...history.cameFrom(path)].filter((p) => this.loose.has(p))]) {
      for (const e of await this.loose.entriesOf(raw)) {
        if (e.at >= floor && history.resolve(raw, e.at) === path) all.push({ ...e, by: '' })
      }
    }
    return all.length > packed ? all.sort((a, b) => a.at - b.at) : all
  }

  /** Every version there is, with the path it belongs to. The loose files are as they were last read. */
  private *everything(history: History): Generator<KeptSnapshot & { path: string }> {
    const floor = this.floor(history)
    for (const [path, list] of history.byPath) {
      for (const { meta: m } of list) if (m.at >= floor) yield { path, at: m.at, hash: m.h, size: m.s }
    }
    for (const [raw, list] of this.loose.all()) {
      for (const e of list) if (e.at >= floor) yield { path: history.resolve(raw, e.at), at: e.at, hash: e.hash, size: e.size }
    }
  }

  // ── writing this Mac's packs ──────────────────────────────────────────────

  /** Append records to this Mac's packs, then take them into the history. Those of one call that fit one
   *  pack are written at once. */
  private async append(history: History, items: readonly Item[], flush = false): Promise<void> {
    let batch: Item[] = []
    let size = 0
    for (const i of items) {
      if (batch.length > 0 && size + i.bytes.length > this.packBytes) {
        await this.write(history, batch, flush)
        batch = []
        size = 0
      }
      batch.push(i)
      size += i.bytes.length
    }
    if (batch.length > 0) await this.write(history, batch, flush)
  }

  private async write(history: History, items: readonly Item[], flush: boolean): Promise<void> {
    const bytes = Buffer.concat(items.map((i) => i.bytes))
    const today = localDay(new Date(this.now()))
    const current = this.open
    // Until the write is done nobody knows what the pack ends with.
    this.open = null
    const pack = (current && (await this.extend(current, bytes, today, flush)) ? current : null) ?? (await this.begin(bytes, today, flush))
    for (const i of items) {
      const r = this.hold(pack, { meta: i.meta, off: pack.size, len: i.bytes.length, body: i.body })
      pack.size += i.bytes.length
      if (i.carried) continue
      if (isVersion(r)) this.placed(history, r)
      else if (i.meta.k === 'm') history.move(i.meta)
      else if (i.meta.k === 'x') history.addFloor(i.meta)
    }
    pack.good = pack.size
    this.open = pack
  }

  /** Append `bytes` to the pack; false when it takes no more: it is full, of another day, or not as it was left. */
  private async extend(pack: Pack, bytes: Buffer, today: string, flush: boolean): Promise<boolean> {
    let done = false
    try {
      const fits = basename(pack.file).startsWith(today) && pack.size + bytes.length <= this.packBytes
      done = fits && (await appendToPack(pack.file, pack.size, bytes, flush))
    } finally {
      if (!done) await this.finish(pack)
    }
    return done
  }

  /** A new pack that starts with `bytes`. */
  private async begin(bytes: Buffer, today: string, flush: boolean): Promise<Pack> {
    await this.ensureDirs()
    const own = join(this.dir, 'packs', this.me)
    await fsp.mkdir(own, { recursive: true })
    const file = join(own, `${today}-${randomBytes(4).toString('hex')}.pack`)
    try {
      await appendToPack(file, 0, bytes, flush)
    } catch (err) {
      await fsp.rm(file, { force: true }).catch(() => undefined)
      throw err
    }
    const pack: Pack = { file, by: this.me, size: 0, mtimeMs: 0, good: 0, indexed: false, records: [], contents: new Map() }
    this.packs.set(file, pack)
    return pack
  }

  /** No record is added to the pack any more: write its index. Without one the pack is read whole. */
  private async finish(pack: Pack): Promise<void> {
    if (this.open === pack) this.open = null
    try {
      await flushPack(pack.file)
      const { size } = await fsp.stat(pack.file)
      await writeIndex(pack.file, size, pack)
      pack.size = size
      pack.indexed = true
    } catch {
      // The next prune tries again.
    }
  }

  /** This Mac's record that holds the content. */
  private ownContent(hash: string): { pack: Pack; record: Stored } | null {
    for (const pack of this.own()) {
      const record = pack.contents.get(hash)
      if (record) return { pack, record }
    }
    return null
  }

  /** The content as a record's body. Pictures are compressed already. */
  private body(content: Buffer): Promise<{ z?: 1; body: Uint8Array }> {
    return this.bytes ? Promise.resolve({ body: content }) : packBody(content)
  }

  /** When a version observed now at `path` was observed: after all that is known of the path. */
  private moment(history: History, path: string, newest: Held | undefined): number {
    const at = Math.max(this.now(), (newest?.at ?? 0) + 1, history.lastMove(path) + 1, history.floor)
    // Versions of one moment are removed together, so those of a burst get a moment each.
    this.lastMoment = at <= this.lastMoment && this.lastMoment - at < 1000 ? this.lastMoment + 1 : at
    return this.lastMoment
  }

  // ── the API ───────────────────────────────────────────────────────────────

  /** The hash of the path's newest snapshot; null when it has none. */
  async newestHash(path: string): Promise<string | null> {
    const history = await this.enqueue((h) => Promise.resolve(h))
    return (await this.held(history, path)).at(-1)?.hash ?? null
  }

  /** Keep `content` as a new snapshot of the path unless its newest snapshot already holds exactly
   *  it — a rename (origin 'renamed', `from` = the old path) is kept even then: it marks when the
   *  file arrived under this name (unless the newest snapshot is that very rename). Resolves the
   *  snapshot when one was added. */
  async record(path: string, content: string | Uint8Array, origin: SnapshotOrigin, from?: string): Promise<SnapshotRef | null> {
    const hash = this.hashOf(content)
    const renamed = origin === 'renamed'
    return this.enqueue(async (history) => {
      const newest = (await this.held(history, path)).at(-1)
      // The same rename twice (two jobs racing for one arrival) is kept once.
      if (newest?.hash === hash && (!renamed || (newest.origin === 'renamed' && newest.from === from))) return null
      const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content)
      const known = this.ownContent(hash)
      const there = known !== null && (await fsp.stat(known.pack.file).then((s) => s.size >= known.record.off + known.record.len, () => false))
      const { z, body } = there ? { body: undefined } : await this.body(bytes)
      const entry: SnapshotEntry = { at: this.moment(history, path, newest), hash, size: bytes.length, origin }
      if (renamed && from) entry.from = from
      await this.append(history, [item(versionMeta(path, entry, z), body)])
      return snapshotRef(entry)
    })
  }

  /** Keep `content` as the path's newest snapshot, for a caller about to replace the file that holds it:
   *  resolves only once the store has exactly these bytes and they have reached the disk itself. Rejects when
   *  they cannot be kept. Bytes that already are the newest snapshot get a new one when that one has little
   *  time left, or would be pruned for the `incoming` bytes that are to be kept next. */
  async secure(path: string, content: Uint8Array, origin: SnapshotOrigin, incoming = 0): Promise<void> {
    const hash = this.hashOf(content)
    await this.loose.refresh()
    return this.enqueue(async (history) => {
      const known = this.ownContent(hash)
      const intact = known !== null && (await readBody(known.pack.file, known.record))?.equals(content) === true
      const newest = (await this.held(history, path)).at(-1)
      // Only this Mac's own packs are sure to stay as they are.
      const stays = newest?.hash === hash && newest.by === this.me && newest.at >= this.floorWith(history, incoming)
      const { z, body } = intact ? { body: undefined } : await this.body(Buffer.from(content))
      if (!stays) {
        const at = this.moment(history, path, newest)
        await this.append(history, [item(versionMeta(path, { at, hash, size: content.byteLength, origin }, z), body)], true)
      } else if (!intact) {
        await this.append(history, [item(z ? { k: 'b', h: hash, z } : { k: 'b', h: hash }, body)], true)
      }
      const written = new Set([intact ? known.pack.file : undefined, stays ? this.open?.file : undefined])
      for (const file of written) if (file) await flushPack(file)
    })
  }

  /** The floor there would be a day from now, with `incoming` more bytes kept. */
  private floorWith(history: History, incoming: number): number {
    const now = this.now()
    const all = [...this.everything(history), { at: now, hash: '', size: incoming }]
    return Math.max(now - this.ttlMs + SPARE_MS, capFloor(all, this.capBytes))
  }

  /** The bytes of all distinct content kept. */
  usedBytes(): Promise<number> {
    return this.measure(() => Number.POSITIVE_INFINITY).then((all) => all.bytes)
  }

  private async makeTips(history: History): Promise<Map<string, KeptSnapshot>> {
    const loose = this.loose.all()
    if (this.tips && this.tipsOf === loose) return this.tips
    const tips = new Map<string, KeptSnapshot>()
    let n = 0
    for (const { path, at, hash, size } of this.everything(history)) {
      if (at >= (tips.get(path)?.at ?? 0)) tips.set(path, { at, hash, size })
      if (++n % SLICE === 0) await breathe()
    }
    this.tips = tips
    this.tipsOf = loose
    return tips
  }

  /** The paths with snapshots that are `under` itself or inside the folder `under`, or whose
   *  newest snapshot holds the content `newest`. */
  async known(filter: { under: string } | { newest: string }): Promise<string[]> {
    await this.loose.refresh()
    return this.enqueue(async (history) => {
      const out: string[] = []
      for (const [path, e] of await this.makeTips(history)) {
        if ('under' in filter ? path === filter.under || path.startsWith(`${filter.under}/`) : e.hash === filter.newest) out.push(path)
      }
      return out
    })
  }

  /** Carry `from`'s snapshots to `to` (a rename or move), where they join any `to` already has.
   *  Resolves true when there was anything to carry. */
  move(from: string, to: string): Promise<boolean> {
    if (from === to) return Promise.resolve(false)
    return this.enqueue(async (history) => {
      const moving = (await this.held(history, from)).at(-1)
      if (!moving) return false
      const there = (await this.held(history, to)).at(-1)
      const at = Math.max(this.moment(history, from, moving), this.moment(history, to, there))
      await this.append(history, [item({ k: 'm', f: from, t: to, at })])
      const tip = this.tips?.get(from)
      this.tips?.delete(from)
      if (tip) this.tip(to, tip)
      return true
    })
  }

  /** The path's snapshots, newest first. Two Macs that saw one change each kept it: it is listed once. */
  async list(path: string): Promise<SnapshotRef[]> {
    const history = await this.enqueue((h) => Promise.resolve(h))
    const out: Held[] = []
    for (const e of await this.held(history, path)) {
      const last = out.at(-1)
      const same = last !== undefined && last.hash === e.hash && last.by !== e.by
      if (!same || (e.origin === 'renamed' && (last.origin !== 'renamed' || last.from !== e.from))) out.push(e)
    }
    return out.reverse().map(({ by: _by, ...entry }) => snapshotRef(entry))
  }

  /** One snapshot; null when it is gone (pruned). */
  async find(path: string, id: string): Promise<SnapshotRef | null> {
    return (await this.list(path)).find((e) => e.id === id) ?? null
  }

  /** One snapshot's bytes; null when it is gone (pruned) or unreadable, or, in a store of bytes, when they
   *  are not the ones that were kept. */
  async readBytes(path: string, id: string): Promise<Buffer | null> {
    const entry = await this.find(path, id)
    if (!entry) return null
    if (entry.size === 0) return Buffer.alloc(0)
    const right = (bytes: Buffer | null): bytes is Buffer => bytes !== null && (!this.bytes || this.hashOf(bytes) === entry.hash)
    // Twice: a prune may take a pack away, its content by then being in another.
    for (let attempt = 0; attempt < 2; attempt++) {
      for (const pack of [...this.packs.values()]) {
        const record = pack.contents.get(entry.hash)
        const bytes = record ? await readBody(pack.file, record) : null
        if (right(bytes)) return bytes
      }
    }
    const loose = await this.loose.content(entry.hash)
    return right(loose) ? loose : null
  }

  /** One snapshot's text; null when there is none. */
  async read(path: string, id: string): Promise<string | null> {
    return (await this.readBytes(path, id))?.toString('utf8') ?? null
  }

  // ── removing ──────────────────────────────────────────────────────────────

  /** The size cap from now on; the next prune applies it. */
  setCap(capBytes: number): void {
    this.capBytes = capBytes
  }

  /** The size of removing what was observed before `floorOf` all that is kept. */
  private async measure(floorOf: (all: Iterable<KeptSnapshot>) => number): Promise<RemovalSize> {
    await this.loose.refresh()
    return this.enqueue((history) => {
      const all = [...this.everything(history)]
      return Promise.resolve(removalBefore(all, floorOf(all)))
    })
  }

  /** What a prune under `capBytes` would remove now. */
  measurePrune(capBytes: number): Promise<RemovalSize> {
    return this.measure((all) => capFloor(all, capBytes))
  }

  /** What `purge(before)` would remove. */
  measurePurge(before: number): Promise<RemovalSize> {
    return this.measure(() => before)
  }

  /** Remove snapshots past their retention, then the oldest until the distinct content fits the cap. Resolves
   *  the paths whose snapshots changed. `hard`: the user lowered the cap, so what it removes leaves the disk
   *  now; otherwise it does with the files that hold nothing else. */
  async prune(hard = false): Promise<string[]> {
    await this.loose.refresh()
    const { paths, hardFloor } = await this.enqueue(async (history) => {
      const now = this.now()
      const cut = capFloor(this.everything(history), this.capBytes)
      // Content dated ahead (another Mac's clock) must not take what is kept from now on with it.
      if (cut > 0) await this.append(history, [item(floorMeta(cut > now + DAY_MS ? now : cut, hard))], hard)
      const paths = this.lost(history)
      await this.tidy(history)
      return { paths, hardFloor: history.hard }
    })
    // Also what another Mac's user removed, or a removal that was interrupted.
    if ([...this.loose.all().values()].some((list) => list.some((e) => e.at < hardFloor))) await this.loose.removeBefore(hardFloor)
    await this.loose.expire(this.now() - this.ttlMs)
    return paths
  }

  /** Remove every snapshot observed before `before` (epoch ms), whatever its age and the cap. */
  async purge(before: number): Promise<{ removed: RemovalSize; paths: string[] }> {
    await this.loose.refresh()
    const done = await this.enqueue(async (history) => {
      const removed = removalBefore(this.everything(history), before)
      await this.append(history, [item(floorMeta(before, true))], true)
      const paths = this.lost(history)
      await this.tidy(history)
      return { removed, paths }
    })
    await this.loose.removeBefore(before)
    return done
  }

  /** The paths that lost versions since the last time this was asked; forgets those versions. */
  private lost(history: History): string[] {
    const floor = this.floor(history)
    const paths = new Set<string>()
    for (const [path, list] of history.byPath) if (list[0].meta.at < floor) paths.add(path)
    for (const [raw, list] of this.loose.all()) {
      for (const e of list) if (e.at >= this.told && e.at < floor) paths.add(history.resolve(raw, e.at))
    }
    this.told = Math.max(this.told, floor)
    history.dropBefore(floor)
    this.tips = null
    return [...paths].sort()
  }

  /** Delete this Mac's packs that hold nothing that is kept, rewrite those a hard floor cuts through, and
   *  index the finished ones. What another record still needs of a pack goes into the current one first. */
  private async tidy(history: History): Promise<void> {
    const floor = this.floor(history)
    const oldest = this.now() - this.ttlMs
    const needed = new Set<string>()
    for (const p of this.own()) for (const r of p.records) if (isVersion(r) && r.meta.at >= floor) needed.add(r.meta.h)

    const leaves = (p: Pack): boolean => {
      let events = false
      let live = false
      let useful = false
      let cut = false
      for (const { meta: m } of p.records) {
        if (m.k === 'v' || m.k === 'm') {
          events = true
          if (m.at >= floor) live = true
          if (m.at < history.hard) cut = true
        } else if (m.k === 'x' ? m.b >= oldest : needed.has(m.h)) useful = true
        else if (m.k === 'b' && history.hard > 0) cut = true
      }
      return live || (useful && !events) ? cut : true
    }
    for (const pack of this.own().filter(leaves)) {
      if (this.open === pack) this.open = null
      const others = this.own().filter((p) => p !== pack)
      const carried = new Set<string>()
      const items: Item[] = []
      for (const r of pack.records) {
        const m = r.meta
        const wanted =
          r.body > 0 && (m.k === 'v' || m.k === 'b') && needed.has(m.h) && !carried.has(m.h) && !others.some((p) => p.contents.has(m.h))
        const stays =
          m.k === 'v' || m.k === 'm'
            ? m.at >= floor
            : m.k === 'x'
              ? m.b >= oldest && !others.some((p) => p.records.some(({ meta: o }) => o.k === 'x' && o.b >= m.b && (o.hard ?? 0) >= (m.hard ?? 0)))
              : wanted
        if (!stays && !wanted) continue
        const raw = await readRecord(pack.file, r)
        if (!raw) continue
        if (stays) items.push({ meta: m, bytes: raw, body: r.body, carried: true })
        else {
          const alone = contentRecord(raw)
          if (alone) items.push({ ...alone, body: r.body, carried: true })
        }
        if (r.body > 0 && (m.k === 'v' || m.k === 'b')) carried.add(m.h)
      }
      await this.append(history, items, true)
      this.packs.delete(pack.file)
      await removePack(pack.file)
    }
    for (const p of this.own()) if (p !== this.open && !p.indexed) await this.finish(p)
    await this.sweep()
  }

  /** Remove what an interrupted write or removal left in this Mac's folder. */
  private async sweep(): Promise<void> {
    const own = join(this.dir, 'packs', this.me)
    for (const name of await fsp.readdir(own).catch(() => [])) {
      const pack = packOfIndex(name)
      if (name.endsWith('.tmp') || (pack && !this.packs.has(join(own, pack)))) await fsp.rm(join(own, name), { force: true })
    }
  }
}

function versionMeta(path: string, e: SnapshotEntry, z?: 1): VersionMeta {
  const meta: VersionMeta = { k: 'v', p: path, at: e.at, h: e.hash, s: e.size, o: e.origin }
  if (e.from !== undefined) meta.f = e.from
  if (z) meta.z = z
  return meta
}

const floorMeta = (b: number, hard: boolean): FloorMeta => (hard ? { k: 'x', b, hard: 1 } : { k: 'x', b })
