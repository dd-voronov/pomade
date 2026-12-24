import { createHash, randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { blobHash, type SnapshotEntry } from '@shared/local-history'
import { recoveryFileName } from '@shared/recovery'

import { encodeRecord, scanPack, writeIndex, type PackRecord } from './local-history-pack'
import { LocalHistoryStore, createStoreDirs, type LocalHistoryStoreOptions } from './local-history-store'

const DAY = 24 * 60 * 60 * 1000
let dir: string
let clock: number

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pomade-lh-'))
  clock = 1_000 * DAY
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const make = (capBytes?: number, more: Partial<LocalHistoryStoreOptions> = {}): LocalHistoryStore =>
  new LocalHistoryStore({ dir, now: () => clock, capBytes, lookEveryMs: 0, ...more })
/** The store as another Mac opens it. */
const onMac = (name: string, more: Partial<LocalHistoryStoreOptions> = {}): LocalHistoryStore =>
  make(undefined, { machine: () => Promise.resolve(name), ...more })

const packs = (machine = 'this-mac', of = dir): string[] => {
  const folder = join(of, 'packs', machine)
  return existsSync(folder) ? readdirSync(folder).filter((n) => n.endsWith('.pack')).sort().map((n) => join(folder, n)) : []
}
const records = (machine?: string, of?: string): PackRecord[] => packs(machine, of).flatMap((f) => scanPack(readFileSync(f)).records)
/** The hashes of the contents in a Mac's packs. */
const blobs = (machine?: string): string[] =>
  records(machine).flatMap((r) => (r.body > 0 && (r.meta.k === 'v' || r.meta.k === 'b') ? [r.meta.h] : []))
/** Text that does not get smaller when it is deflated. */
const randomText = (n: number): string => randomBytes(n).toString('base64').slice(0, n)
const texts = async (s: LocalHistoryStore, path: string): Promise<(string | null)[]> =>
  Promise.all((await s.list(path)).map((e) => s.read(path, e.id)))

/** Versions in the layout of an older Pomade; the files are as old as their versions. */
function seedLoose(versions: readonly { path: string; text: string; at: number; from?: string }[]): void {
  mkdirSync(join(dir, 'blobs'), { recursive: true })
  mkdirSync(join(dir, 'paths'), { recursive: true })
  const byPath = new Map<string, SnapshotEntry[]>()
  for (const { path, text, at, from } of versions) {
    const hash = blobHash(text)
    const blob = join(dir, 'blobs', `${hash}.txt`)
    writeFileSync(blob, text)
    utimesSync(blob, at / 1000, at / 1000)
    const entry: SnapshotEntry = { at, hash, size: text.length, origin: from ? 'renamed' : 'disk' }
    if (from) entry.from = from
    byPath.set(path, [...(byPath.get(path) ?? []), entry])
  }
  for (const [path, entries] of byPath) {
    const file = join(dir, 'paths', recoveryFileName(path))
    writeFileSync(file, JSON.stringify({ path, entries }, null, 2))
    const at = entries[entries.length - 1].at / 1000
    utimesSync(file, at, at)
  }
}
const looseFiles = (): string[] =>
  ['blobs', 'paths'].flatMap((d) => (existsSync(join(dir, d)) ? readdirSync(join(dir, d)).map((n) => `${d}/${n}`) : [])).sort()

describe('LocalHistoryStore', () => {
  it('keeps a snapshot per change, newest first, and reads each back', async () => {
    const s = make()
    expect(await s.record('a.md', 'one', 'disk')).not.toBeNull()
    clock += 1000
    await s.record('a.md', 'two', 'saved')
    clock += 1000
    await s.record('a.md', 'three', 'disk')
    const list = await s.list('a.md')
    expect(list.map((e) => e.origin)).toEqual(['disk', 'saved', 'disk'])
    expect(await Promise.all(list.map((e) => s.read('a.md', e.id)))).toEqual(['three', 'two', 'one'])
    expect(list.map((e) => e.size)).toEqual([5, 3, 3])
  })

  it('keeps no snapshot when the newest one already holds the content', async () => {
    const s = make()
    await s.record('a.md', 'same', 'disk')
    expect(await s.record('a.md', 'same', 'saved')).toBeNull()
    expect(await s.list('a.md')).toHaveLength(1)
    // …even through a fresh instance reading the same directory.
    expect(await make().record('a.md', 'same', 'disk')).toBeNull()
  })

  it('keeps A → B → A as three snapshots sharing two blobs', async () => {
    const s = make()
    for (const c of ['A', 'B', 'A']) {
      await s.record('a.md', c, 'disk')
      clock += 10
    }
    expect(await s.list('a.md')).toHaveLength(3)
    expect(blobs()).toHaveLength(2)
  })

  it('keys records by the workspace-relative path alone, and keeps itself out of git', async () => {
    const s = make()
    await s.record('a.md', 'x', 'disk')
    await s.record('b.md', 'z', 'disk')
    expect(await s.list('a.md')).toHaveLength(1)
    expect(await s.list('c.md')).toEqual([])
    const only = (await s.list('a.md'))[0]
    expect(await s.read('a.md', only.id)).toBe('x')
    expect(await s.read('b.md', only.id)).toBeNull()
    expect(records().map((r) => (r.meta.k === 'v' ? r.meta.p : null))).toEqual(['a.md', 'b.md'])
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('*\n')
  })

  it('reads the same store from another folder: a copied store keeps its versions', async () => {
    await make().record('docs/a.md', 'kept', 'disk')
    const copy = mkdtempSync(join(tmpdir(), 'pomade-lh-copy-'))
    try {
      cpSync(dir, copy, { recursive: true })
      const t = new LocalHistoryStore({ dir: copy, now: () => clock })
      const [only] = await t.list('docs/a.md')
      expect(await t.read('docs/a.md', only.id)).toBe('kept')
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
  })

  it('gives every snapshot a distinct time even when the clock stands still', async () => {
    const s = make()
    await s.record('a.md', '1', 'disk')
    await s.record('a.md', '2', 'disk')
    const [b, a] = await s.list('a.md')
    expect(b.at).toBeGreaterThan(a.at)
  })

  it('prune removes snapshots older than 7 days and the blobs only they held', async () => {
    const s = make()
    await s.record('a.md', 'old content', 'disk')
    clock += 5 * DAY
    await s.record('a.md', 'middle', 'disk')
    clock += 3 * DAY
    await s.record('a.md', 'fresh', 'disk')
    await s.prune()
    const list = await s.list('a.md')
    expect(await Promise.all(list.map((e) => s.read('a.md', e.id)))).toEqual(['fresh', 'middle'])
    expect(blobs()).toHaveLength(2)
  })

  it('prune drops a path whose snapshots all expired', async () => {
    const s = make()
    await s.record('gone.md', 'x', 'disk')
    clock += 8 * DAY
    await s.prune()
    expect(await s.list('gone.md')).toEqual([])
    expect(packs()).toEqual([])
    // A later change starts a fresh history.
    expect(await s.record('gone.md', 'x', 'disk')).not.toBeNull()
  })

  it('prune applies the size cap oldest first across paths', async () => {
    const s = make(25)
    await s.record('a.md', 'a'.repeat(10), 'disk')
    clock += 1000
    await s.record('b.md', 'b'.repeat(10), 'disk')
    clock += 1000
    await s.record('c.md', 'c'.repeat(10), 'disk')
    await s.prune(true)
    expect(await s.list('a.md')).toEqual([])
    expect(await s.list('b.md')).toHaveLength(1)
    expect(await s.list('c.md')).toHaveLength(1)
    expect(blobs()).toHaveLength(2)
  })

  it('records while a prune runs without losing a blob', async () => {
    const s = make()
    await s.record('a.md', 'one', 'disk')
    clock += 8 * DAY
    const pruning = s.prune()
    const recording = s.record('a.md', 'two', 'disk')
    await Promise.all([pruning, recording])
    const list = await s.list('a.md')
    expect(list).toHaveLength(1)
    expect(await s.read('a.md', list[0].id)).toBe('two')
  })

  it('move carries a path\'s snapshots to the new path; a rename snapshot of the same text is kept', async () => {
    const s = make()
    await s.record('docs/T-2.md', 'one', 'disk')
    clock += 1000
    await s.record('docs/T-2.md', 'two', 'saved')
    clock += 1000
    expect(await s.move('docs/T-2.md', 'docs/T-3.md')).toBe(true)
    expect(await s.list('docs/T-2.md')).toEqual([])
    expect(await s.newestHash('docs/T-2.md')).toBeNull()
    const marker = await s.record('docs/T-3.md', 'two', 'renamed', 'docs/T-2.md')
    expect(marker).toMatchObject({ origin: 'renamed', from: 'docs/T-2.md' })
    const list = await s.list('docs/T-3.md')
    expect(list.map((e) => [e.origin, e.from ?? null])).toEqual([
      ['renamed', 'docs/T-2.md'],
      ['saved', null],
      ['disk', null]
    ])
    expect(await s.read('docs/T-3.md', list[2].id)).toBe('one')
    // The same text again is no new version.
    expect(await s.record('docs/T-3.md', 'two', 'disk')).toBeNull()
    // Nothing to carry: false.
    expect(await s.move('docs/none.md', 'docs/x.md')).toBe(false)
  })

  it('move merges with what the destination already has, by time', async () => {
    const s = make()
    await s.record('b.md', 'b-old', 'disk')
    clock += 1000
    await s.record('a.md', 'a1', 'disk')
    await s.move('a.md', 'b.md')
    expect((await s.list('b.md')).map((e) => e.size)).toEqual([2, 5])
  })

  it('known finds the paths under a folder and the paths whose newest snapshot holds a content', async () => {
    const s = make()
    await s.record('dir/a.md', 'A', 'disk')
    await s.record('dir/sub/b.md', 'B', 'disk')
    await s.record('dirx/c.md', 'A', 'disk')
    // A fresh instance builds its index from disk.
    const t = make()
    expect((await t.known({ under: 'dir' })).sort()).toEqual(['dir/a.md', 'dir/sub/b.md'])
    expect((await t.known({ newest: blobHash('A') })).sort()).toEqual(['dir/a.md', 'dirx/c.md'])
    await t.move('dir/a.md', 'moved/a.md')
    await t.record('dirx/c.md', 'C', 'disk')
    expect((await t.known({ newest: blobHash('A') })).sort()).toEqual(['moved/a.md'])
    clock += 8 * DAY
    await t.prune()
    expect(await t.known({ under: 'moved' })).toEqual([])
  })

  it('purge removes every snapshot kept before the moment, whatever the cap, and reports what went', async () => {
    const s = make()
    await s.record('a.md', 'a1', 'disk')
    clock += DAY
    await s.record('a.md', 'shared', 'disk')
    await s.record('b.md', 'shared', 'disk')
    clock += DAY
    const cut = clock
    await s.record('a.md', 'a3', 'disk')
    const before = await s.measurePurge(cut)
    // a1 + both 'shared' go; 'shared' is one blob.
    expect(before).toEqual({ versions: 3, bytes: 2 + 6 })
    const { removed, paths } = await s.purge(cut)
    expect(removed).toEqual(before)
    expect(paths.sort()).toEqual(['a.md', 'b.md'])
    expect(await Promise.all((await s.list('a.md')).map((e) => s.read('a.md', e.id)))).toEqual(['a3'])
    expect(await s.list('b.md')).toEqual([])
    expect(blobs()).toHaveLength(1)
    expect(await s.measurePurge(cut)).toEqual({ versions: 0, bytes: 0 })
  })

  it('a lower cap measures, then prunes, the oldest first', async () => {
    const s = make()
    for (const c of ['a', 'b', 'c']) {
      await s.record(`${c}.md`, c.repeat(10), 'disk')
      clock += 1000
    }
    expect(await s.measurePrune(1000)).toEqual({ versions: 0, bytes: 0 })
    expect(await s.measurePrune(15)).toEqual({ versions: 2, bytes: 20 })
    expect(await s.prune()).toEqual([])
    s.setCap(15)
    expect(await s.prune(true)).toEqual(['a.md', 'b.md'])
    expect(await s.list('c.md')).toHaveLength(1)
    expect(blobs()).toHaveLength(1)
  })
})

describe('a store of bytes', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0xc3, 0x28])
  /** Damage the bytes of the first picture in the store. */
  const damage = (): void => {
    const [file] = packs('this-mac', join(dir, 'pictures'))
    const bytes = readFileSync(file)
    const [first] = scanPack(bytes).records
    writeFileSync(file, bytes.fill(0, first.off + first.len - 4, first.off + first.len))
  }
  const make2 = (capBytes?: number): LocalHistoryStore =>
    new LocalHistoryStore({ dir: join(dir, 'pictures'), content: 'bytes', now: () => clock, capBytes })

  it('gives back exactly the bytes, and nothing when they are not the ones it kept', async () => {
    const s = make2()
    const ref = await s.record('a.png', PNG, 'disk')
    expect((await s.readBytes('a.png', ref!.id))?.equals(PNG)).toBe(true)
    expect(ref!.hash).toBe(createHash('sha256').update(PNG).digest('hex'))
    damage()
    expect(await s.readBytes('a.png', ref!.id)).toBeNull()
  })

  it('secure keeps the bytes once, and mends a damaged copy of them', async () => {
    const s = make2()
    await s.secure('a.png', PNG, 'disk')
    await s.secure('a.png', PNG, 'disk')
    const [only, ...more] = await s.list('a.png')
    expect(more).toEqual([])
    damage()
    await s.secure('a.png', PNG, 'disk')
    expect((await s.readBytes('a.png', only.id))?.equals(PNG)).toBe(true)
    expect(await s.list('a.png')).toHaveLength(1)
  })

  it('secure gives a new snapshot to bytes whose newest one would soon be pruned, by age or for room', async () => {
    const s = make2(30)
    const a = Buffer.alloc(10, 1)
    const secured = async (incoming: number): Promise<number> => {
      await s.secure('a.png', a, 'disk', incoming)
      return (await s.list('a.png')).length
    }
    await s.record('a.png', a, 'disk')
    clock += 5 * 24 * 60 * 60 * 1000
    expect(await secured(10)).toBe(1)
    clock += 1.5 * 24 * 60 * 60 * 1000
    expect(await secured(10)).toBe(2)
    clock += 1000
    await s.record('b.png', Buffer.alloc(10, 2), 'disk')
    expect(await secured(10)).toBe(2)
    expect(await secured(11)).toBe(3)
    // What it was for: the next picture is kept, and the secured one outlives the prune.
    clock += 1000
    await s.record('a.png', Buffer.alloc(11, 3), 'saved')
    await s.prune()
    const left = await s.list('a.png')
    expect((await s.readBytes('a.png', left[1].id))?.equals(a)).toBe(true)
  })

  it('texts and pictures are counted, pruned and purged apart, though one folder holds both', async () => {
    const texts = make(10)
    const pics = make2(10)
    await texts.record('a.md', 'a'.repeat(8), 'disk')
    for (const n of [1, 2, 3]) {
      clock += 1000
      await pics.record('a.png', Buffer.alloc(8, n), 'disk')
    }
    expect([await texts.usedBytes(), await pics.usedBytes()]).toEqual([8, 24])
    await texts.prune()
    expect(await pics.usedBytes()).toBe(24)
    await pics.prune()
    expect([await texts.usedBytes(), await pics.usedBytes()]).toEqual([8, 8])
    await texts.purge(clock + 1)
    expect([await texts.usedBytes(), await pics.usedBytes()]).toEqual([0, 8])
  })
})

describe('packs', () => {
  it('one Mac keeps a day in one file; a full one is finished with an index and another begun', async () => {
    const s = make(undefined, { packBytes: 400 })
    for (let i = 0; i < 3; i++) await s.record(`a${i}.md`, `${i}`, 'disk')
    expect(packs()).toHaveLength(1)
    await s.record('b.md', randomText(300), 'disk')
    expect(packs()).toHaveLength(2)
    expect(readdirSync(join(dir, 'packs/this-mac')).filter((n) => n.endsWith('.idx'))).toHaveLength(1)
    // Content larger than a pack gets one of its own, whole.
    const large = randomText(5000)
    await s.record('c.md', large, 'disk')
    expect(await texts(make(), 'c.md')).toEqual([large])
    const before = packs().length
    clock += DAY
    await make().record('d.md', 'next day', 'disk')
    expect(packs()).toHaveLength(before + 1)
    expect(await texts(make(), 'a1.md')).toEqual(['1'])
  })

  it('a pack started today is taken up again after a restart', async () => {
    await make().record('a.md', 'one', 'disk')
    clock += 1000
    await make().record('a.md', 'two', 'disk')
    expect(packs()).toHaveLength(1)
    expect(await texts(make(), 'a.md')).toEqual(['two', 'one'])
  })

  it('a torn end loses the last record only, and nothing is added after it', async () => {
    const s = make()
    await s.record('a.md', 'one', 'disk')
    clock += 1000
    await s.record('a.md', 'two', 'disk')
    truncateSync(packs()[0], statSync(packs()[0]).size - 3)
    const t = make()
    expect(await texts(t, 'a.md')).toEqual(['one'])
    clock += 1000
    await t.record('a.md', 'three', 'disk')
    expect(packs()).toHaveLength(2)
    expect(await texts(make(), 'a.md')).toEqual(['three', 'one'])
  })

  it('a pack changed behind its back takes no more records, and what is whole in it stays', async () => {
    const s = make()
    await s.record('a.md', 'one', 'disk')
    writeFileSync(packs()[0], 'junk', { flag: 'a' })
    clock += 1000
    await s.record('a.md', 'two', 'disk')
    expect(packs()).toHaveLength(2)
    expect(await texts(s, 'a.md')).toEqual(['two', 'one'])
    expect(await texts(make(), 'a.md')).toEqual(['two', 'one'])
    // The whole store deleted while it is open: it begins again.
    rmSync(dir, { recursive: true })
    clock += 1000
    await s.record('a.md', 'one', 'disk')
    expect(await texts(make(), 'a.md')).toEqual(['one'])
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('*\n')
  })

  it('an index that is missing, damaged or of another state of the pack is not needed', async () => {
    const s = make(undefined, { packBytes: 100 })
    for (const c of ['one', 'two', 'three']) {
      await s.record('a.md', c, 'disk')
      clock += 1000
    }
    const all = ['three', 'two', 'one']
    const [first, second] = packs().map((f) => f.replace(/pack$/, 'idx')).filter((f) => existsSync(f))
    writeFileSync(first, readFileSync(first).subarray(0, 30))
    rmSync(second)
    expect(await texts(make(), 'a.md')).toEqual(all)
    // An index that is ahead of its pack: the pack is read as far as it goes.
    const [pack] = packs()
    const scanned = scanPack(readFileSync(pack))
    await writeIndex(pack, statSync(pack).size, scanned)
    truncateSync(pack, 10)
    expect((await texts(make(), 'a.md')).filter((t) => t !== null)).toHaveLength(2)
  })

  it('a copy of a pack that a folder sync made adds nothing', async () => {
    const s = make()
    await s.record('a.md', 'one', 'disk')
    cpSync(packs()[0], packs()[0].replace('.pack', ' (1).pack'))
    const t = make()
    expect(await t.list('a.md')).toHaveLength(1)
    expect(await t.measurePurge(clock + 1)).toEqual({ versions: 1, bytes: 3 })
  })

  it('content of a pack that goes by age stays for the versions that need it', async () => {
    const s = make()
    await s.record('a.md', 'shared', 'disk')
    clock += 6 * DAY
    await s.record('b.md', 'shared', 'disk')
    expect(blobs()).toHaveLength(1)
    clock += 2 * DAY
    expect(await s.prune()).toEqual(['a.md'])
    expect(packs()).toHaveLength(2)
    expect(await texts(make(), 'b.md')).toEqual(['shared'])
    clock += 6 * DAY
    await s.prune()
    expect(packs()).toEqual([])
  })

  it('the cap removes whole packs and rewrites none; the user lowering it frees the disk at once', async () => {
    const s = make(25)
    for (const c of ['a', 'b', 'c']) {
      await s.record(`${c}.md`, c.repeat(10), 'disk')
      clock += 1000
    }
    const [only] = packs()
    expect(await s.prune()).toEqual(['a.md'])
    expect(packs()).toEqual([only])
    expect(blobs()).toHaveLength(3)
    // What was removed stays removed for a store that opens later.
    expect(await make().list('a.md')).toEqual([])
    s.setCap(15)
    expect(await s.prune(true)).toEqual(['b.md'])
    expect(blobs()).toEqual([blobHash('c'.repeat(10))])
    expect(packs()).not.toContain(only)
    expect(await texts(make(), 'c.md')).toEqual(['c'.repeat(10)])
  })

  it('a rewritten pack keeps moves in force, and does not move what came later', async () => {
    const s = make()
    await s.record('old.md', 'first', 'disk')
    clock += 1000
    const cut = clock
    await s.record('a.md', 'moved', 'disk')
    clock += 1000
    await s.move('a.md', 'b.md')
    clock += 1000
    await s.record('a.md', 'new at the old path', 'disk')
    const [whole] = packs()
    await s.purge(cut)
    expect(packs()).not.toContain(whole)
    for (const t of [s, make()]) {
      expect(await t.list('old.md')).toEqual([])
      expect(await texts(t, 'b.md')).toEqual(['moved'])
      expect(await texts(t, 'a.md')).toEqual(['new at the old path'])
    }
  })
})

describe('packs of several Macs', () => {
  it('merge into one history per path, and each Mac writes only its own', async () => {
    const [a, b] = [onMac('mac-a'), onMac('mac-b')]
    await a.record('a.md', 'one', 'disk')
    clock += 1000
    await b.record('a.md', 'two', 'saved')
    clock += 1000
    await a.record('a.md', 'three', 'disk')
    for (const s of [a, b, onMac('mac-c')]) {
      expect(await texts(s, 'a.md')).toEqual(['three', 'two', 'one'])
      expect((await s.known({ under: 'a.md' }))).toEqual(['a.md'])
      expect(await s.usedBytes()).toBe(11)
    }
    expect([packs('mac-a').length, packs('mac-b').length, packs('mac-c').length]).toEqual([1, 1, 0])
  })

  it('a change both saw is listed once', async () => {
    const [a, b] = [onMac('mac-a'), onMac('mac-b', { lookEveryMs: 1e9 })]
    await b.list('a.md')
    await a.record('a.md', 'same', 'saved')
    clock += 5000
    // Not synced yet, so the other Mac keeps it too.
    await b.record('a.md', 'same', 'disk')
    expect((await a.list('a.md')).map((e) => e.origin)).toEqual(['saved'])
    // Once synced, it is no new version there.
    expect(await onMac('mac-c').record('a.md', 'same', 'disk')).toBeNull()
  })

  it('a move takes the versions of the other Mac along, also those that arrive after it', async () => {
    const a = onMac('mac-a')
    const late = mkdtempSync(join(tmpdir(), 'pomade-lh-late-'))
    try {
      const b = onMac('mac-b', { dir: late })
      await b.record('docs/a.md', 'from b', 'disk')
      clock += 1000
      await a.record('docs/a.md', 'from a', 'disk')
      clock += 1000
      await a.move('docs/a.md', 'docs/b.md')
      expect(await texts(a, 'docs/b.md')).toEqual(['from a'])
      cpSync(join(late, 'packs'), join(dir, 'packs'), { recursive: true })
      expect(await texts(a, 'docs/b.md')).toEqual(['from a', 'from b'])
      expect(await a.list('docs/a.md')).toEqual([])
      // Moved on by the other Mac.
      const there = onMac('mac-b')
      clock += 1000
      expect(await there.move('docs/b.md', 'c.md')).toBe(true)
      expect(await texts(a, 'c.md')).toEqual(['from a', 'from b'])
    } finally {
      rmSync(late, { recursive: true, force: true })
    }
  })

  it('a pack that arrives in part gives its whole records, and the rest when it is there', async () => {
    const b = onMac('mac-b')
    await b.record('a.md', 'one', 'disk')
    clock += 1000
    await b.record('a.md', 'two', 'disk')
    const [file] = packs('mac-b')
    const whole = readFileSync(file)
    writeFileSync(file, whole.subarray(0, whole.length - 5))
    const a = onMac('mac-a')
    expect(await texts(a, 'a.md')).toEqual(['one'])
    writeFileSync(file, whole)
    expect(await texts(a, 'a.md')).toEqual(['two', 'one'])
    rmSync(file)
    expect(await a.list('a.md')).toEqual([])
  })

  it('a purge hides the other Mac\'s versions at once; their bytes go when that Mac prunes', async () => {
    const [a, b] = [onMac('mac-a'), onMac('mac-b')]
    await b.record('b.md', 'secret', 'disk')
    clock += 1000
    const cut = clock
    await b.record('b.md', 'later', 'disk')
    const before = readFileSync(packs('mac-b')[0])
    expect((await a.purge(cut)).paths).toEqual(['b.md'])
    expect(await texts(a, 'b.md')).toEqual(['later'])
    expect(readFileSync(packs('mac-b')[0]).equals(before)).toBe(true)
    expect(await texts(b, 'b.md')).toEqual(['later'])
    expect(await b.prune()).toEqual(['b.md'])
    expect(blobs('mac-b')).toEqual([blobHash('later')])
  })

  it('a removal dated ahead of time, by a Mac whose clock is wrong, removes nothing', async () => {
    const a = onMac('mac-a')
    await a.record('a.md', 'one', 'disk')
    await onMac('mac-b', { now: () => clock + 400 * DAY }).purge(clock + 400 * DAY)
    expect(await texts(a, 'a.md')).toEqual(['one'])
  })
})

describe('the layout of an older Pomade', () => {
  const seed = (): void =>
    seedLoose([
      { path: 'docs/a.md', text: 'old a1', at: clock - 5 * DAY },
      { path: 'docs/a.md', text: 'old a2', at: clock - 3 * DAY },
      { path: 'docs/b.md', text: 'old b', at: clock - 4 * DAY }
    ])

  it('is read beside the packs as one history, and left as it is', async () => {
    seed()
    const before = looseFiles().map((f) => readFileSync(join(dir, f), 'utf8'))
    const s = make()
    expect(await texts(s, 'docs/a.md')).toEqual(['old a2', 'old a1'])
    expect(await s.record('docs/a.md', 'old a2', 'disk')).toBeNull()
    await s.record('docs/a.md', 'new', 'saved')
    expect(await s.usedBytes()).toBe(6 + 6 + 5 + 3)
    expect((await s.known({ newest: blobHash('old b') }))).toEqual(['docs/b.md'])
    clock += 1000
    expect(await s.move('docs/b.md', 'c.md')).toBe(true)
    expect(await s.known({ under: 'docs' })).toEqual(['docs/a.md'])
    await s.prune()
    for (const t of [s, make()]) {
      expect(await texts(t, 'docs/a.md')).toEqual(['new', 'old a2', 'old a1'])
      expect(await t.list('docs/b.md')).toEqual([])
      expect(await texts(t, 'c.md')).toEqual(['old b'])
      expect((await t.known({ under: 'c.md' }))).toEqual(['c.md'])
    }
    expect(looseFiles().map((f) => readFileSync(join(dir, f), 'utf8'))).toEqual(before)
  })

  it('counts to the cap, which hides its oldest versions and deletes no file of it', async () => {
    seed()
    const files = looseFiles()
    const s = make(10)
    expect(await s.prune()).toEqual(['docs/a.md', 'docs/b.md'])
    expect(await texts(s, 'docs/a.md')).toEqual(['old a2'])
    expect(await make().list('docs/b.md')).toEqual([])
    expect(looseFiles()).toEqual(files)
  })

  it('is deleted as a whole once every version in it is past its time', async () => {
    seed()
    const files = looseFiles()
    const s = make()
    clock += 3.5 * DAY
    await s.prune()
    expect(await texts(s, 'docs/a.md')).toEqual(['old a2'])
    expect(looseFiles()).toEqual(files)
    clock += DAY
    // Content that came without its record, not as old yet: another Mac may still be sending the rest.
    const orphan = join(dir, 'blobs', 'orphan.txt')
    writeFileSync(orphan, 'x')
    utimesSync(orphan, clock / 1000, clock / 1000)
    await s.prune()
    expect(looseFiles()).toHaveLength(files.length + 1)
    utimesSync(orphan, clock / 1000 - 8 * 86400, clock / 1000 - 8 * 86400)
    await s.prune()
    expect(existsSync(join(dir, 'blobs')) || existsSync(join(dir, 'paths'))).toBe(false)
  })

  it('a purge, and the user lowering the cap, remove its versions from the disk', async () => {
    seed()
    writeFileSync(join(dir, 'paths', 'broken.json'), '{nope')
    utimesSync(join(dir, 'paths', 'broken.json'), clock / 1000 - 6 * 86400, clock / 1000 - 6 * 86400)
    const s = make()
    const cut = clock - 3.5 * DAY
    expect(await s.measurePurge(cut)).toEqual({ versions: 2, bytes: 11 })
    expect(await s.purge(cut)).toEqual({ removed: { versions: 2, bytes: 11 }, paths: ['docs/a.md', 'docs/b.md'] })
    expect(looseFiles()).toEqual([`blobs/${blobHash('old a2')}.txt`, `paths/${recoveryFileName('docs/a.md')}`])
    expect(await texts(make(), 'docs/a.md')).toEqual(['old a2'])
    await s.record('n.md', 'new', 'disk')
    s.setCap(4)
    await s.prune(true)
    expect(looseFiles()).toEqual([])
    expect(await texts(make(), 'n.md')).toEqual(['new'])
  })

  it('versions an older Pomade adds meanwhile are there', async () => {
    seed()
    const s = make()
    await s.known({ under: 'docs' })
    seedLoose([
      { path: 'docs/a.md', text: 'old a2', at: clock - 3 * DAY },
      { path: 'docs/a.md', text: 'by the older one', at: clock - 1000 }
    ])
    expect(await texts(s, 'docs/a.md')).toEqual(['by the older one', 'old a2'])
  })
})

describe('a store as large as a real one', () => {
  it('opens, answers and prunes without holding up the process', async () => {
    const VERSIONS = 130_000
    const CONTENTS = 18_000
    const PER_PACK = 10_000
    const text = (n: number): string => `# Note ${n}\n\n${'plain words '.repeat(4)}\n`
    await createStoreDirs(dir)
    // Three Macs, the first of them this one; a day of 1000 paths renamed for every ten versions.
    for (let p = 0; p * PER_PACK < VERSIONS; p++) {
      const machine = ['this-mac', 'mac-b', 'mac-c'][p % 3]
      const parts: Buffer[] = []
      for (let i = 0; i < PER_PACK; i++) {
        const n = p * PER_PACK + i
        const content = text(n % CONTENTS)
        const at = clock - 6 * DAY + Math.floor((n / VERSIONS) * 6 * DAY)
        const path = `Projects/p${n % 40}/docs/note-${n % 78_000}.md`
        parts.push(encodeRecord({ k: 'v', p: path, at, h: blobHash(content), s: 15_500, o: 'disk' }, Buffer.from(content)))
        if (i % 10 === 0) parts.push(encodeRecord({ k: 'm', f: path, t: `${path}.moved.md`, at: at + 1 }))
      }
      const file = join(dir, 'packs', machine, `2026-01-${String(p + 1).padStart(2, '0')}-0000000${p % 10}.pack`)
      mkdirSync(join(dir, 'packs', machine), { recursive: true })
      const bytes = Buffer.concat(parts)
      writeFileSync(file, bytes)
      await writeIndex(file, bytes.length, scanPack(bytes))
    }

    let longest = 0
    let last = performance.now()
    let running = true
    const watch = (): void => {
      longest = Math.max(longest, performance.now() - last)
      last = performance.now()
      if (running) setImmediate(watch)
    }
    watch()
    const took: Record<string, string> = {}
    const timed = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
      longest = 0
      last = performance.now()
      const start = performance.now()
      const result = await run()
      await new Promise((r) => setImmediate(r))
      took[name] = `${Math.round(performance.now() - start)} ms, longest pause ${Math.round(longest)} ms`
      expect(longest, name).toBeLessThan(500)
      return result
    }
    const s = make(256 * 1024 * 1024)
    await timed('open', () => s.list('none.md'))
    await timed('list', () => s.list('Projects/p1/docs/note-41.md'))
    await timed('first known', () => s.known({ under: 'Projects/p1' }))
    await timed('known', () => s.known({ newest: blobHash(text(1)) }))
    await timed('record', () => s.record('new.md', 'new', 'disk'))
    await timed('used', () => s.usedBytes())
    const gone = await timed('prune', () => s.prune())
    expect(gone.length).toBeGreaterThan(0)
    expect(await s.usedBytes()).toBeLessThanOrEqual(256 * 1024 * 1024)
    await timed('purge', () => s.purge(clock - DAY))
    running = false
    console.log('[T-317 scale]', took)
  }, 60_000)
})
