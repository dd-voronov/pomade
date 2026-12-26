// Pomade — T-317: local history's loose files, the layout that a Pomade up to 0.5.0 writes and is the only
// one it reads. This Pomade writes no version into it: the store (local-history-store.ts) reads what is
// there beside its packs, so the older Pomade, opened again, still finds its versions as it left them.
//
//   <dir>/blobs/<hash>.txt      (`.bin` for bytes) one file per distinct content
//   <dir>/paths/<key>.json      `{ path, entries }`: the snapshots of one workspace-relative path, oldest
//                               first; the key hashes the path
//
// Two things remove files here: a removal the user asked for (`removeBefore`), and the end of the layout
// (`expire`), once every version in it is past its retention.
//
// There can be tens of thousands of these files. One path's versions are read from its own file, always as
// it is now; the whole layout is read only when something needs every path, a few files at a time, and again
// only when the folder has changed.

import { promises as fsp } from 'node:fs'
import { join } from 'node:path'

import type { KeptSnapshot, SnapshotEntry } from '@shared/local-history'
import { recoveryFileName } from '@shared/recovery'

import { writeFileAtomic } from './atomic-write'

/** Files read or removed at once: fewer than Node's four file threads, so the rest of the app keeps one. */
const AT_ONCE = 3

async function each<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) await run(items[next++])
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
}

interface PathRecord {
  path: string
  entries: SnapshotEntry[]
}

async function readRecord(file: string): Promise<PathRecord | null> {
  try {
    const rec = JSON.parse(await fsp.readFile(file, 'utf8')) as PathRecord
    return typeof rec.path === 'string' && Array.isArray(rec.entries) ? rec : null
  } catch {
    return null
  }
}

const listDir = (dir: string): Promise<string[]> => fsp.readdir(dir).catch(() => [])
const mtimeOf = (path: string): Promise<number | null> => fsp.stat(path).then((s) => s.mtimeMs, () => null)

export class LooseVersions {
  private readonly blobsDir: string
  private readonly pathsDir: string
  /** The names in `paths/` when it was last listed. */
  private names = new Set<string>()
  /** Every path's versions, as of the folder's state `stamp`. */
  private index = new Map<string, KeptSnapshot[]>()
  private stamp: number | null | undefined
  private loading: Promise<void> | null = null
  /** Removals run one after another: two at once could write back what the other removed. */
  private removing: Promise<void> = Promise.resolve()

  constructor(
    dir: string,
    private readonly ext: '.txt' | '.bin'
  ) {
    this.blobsDir = join(dir, 'blobs')
    this.pathsDir = join(dir, 'paths')
  }

  /** Learn which paths have versions here. */
  async open(): Promise<void> {
    this.names = new Set(await listDir(this.pathsDir))
  }

  /** Had the path versions here when the folder was last listed? */
  has(path: string): boolean {
    return this.names.has(recoveryFileName(path))
  }

  /** The versions of one path, as its file has them now. */
  async entriesOf(path: string): Promise<SnapshotEntry[]> {
    const rec = await readRecord(join(this.pathsDir, recoveryFileName(path)))
    return rec?.path === path ? rec.entries.filter((e) => Number.isFinite(e.at)) : []
  }

  async content(hash: string): Promise<Buffer | null> {
    return fsp.readFile(join(this.blobsDir, `${hash}${this.ext}`)).catch(() => null)
  }

  /** Every path's versions, as the last `refresh` found them. */
  all(): ReadonlyMap<string, readonly KeptSnapshot[]> {
    return this.index
  }

  /** Read the whole layout, unless the folder is as it was at the last time. */
  refresh(): Promise<void> {
    this.loading ??= this.load().finally(() => {
      this.loading = null
    })
    return this.loading
  }

  private async load(): Promise<void> {
    const stamp = await mtimeOf(this.pathsDir)
    if (stamp === this.stamp) return
    const index = new Map<string, KeptSnapshot[]>()
    const names = await listDir(this.pathsDir)
    await each(names, async (name) => {
      const rec = name.endsWith('.json') ? await readRecord(join(this.pathsDir, name)) : null
      if (!rec) return
      // A second file for the path is a copy a folder sync made: a version is counted once.
      const known = index.get(rec.path) ?? []
      for (const { at, hash, size } of rec.entries) {
        if (Number.isFinite(at) && !known.some((e) => e.at === at && e.hash === hash)) known.push({ at, hash, size })
      }
      if (known.length > 0) index.set(rec.path, known)
    })
    this.names = new Set(names)
    this.index = index
    this.stamp = stamp
  }

  /** Remove every version observed before `floor`, and the content only they had. */
  removeBefore(floor: number): Promise<void> {
    return this.remove(() => this.cut(floor))
  }

  private remove(op: () => Promise<void>): Promise<void> {
    const next = this.removing.then(op)
    this.removing = next.catch(() => undefined)
    return next
  }

  private async cut(floor: number): Promise<void> {
    const live = new Set<string>()
    const gone = new Set<string>()
    await each(await listDir(this.pathsDir), async (name) => {
      const file = join(this.pathsDir, name)
      const rec = name.endsWith('.json') ? await readRecord(file) : null
      if (!rec) {
        if (((await mtimeOf(file)) ?? floor) < floor) await fsp.rm(file, { force: true })
        return
      }
      const stays = rec.entries.filter((e) => Number.isFinite(e.at) && e.at >= floor)
      for (const e of rec.entries) (stays.includes(e) ? live : gone).add(e.hash)
      if (stays.length === rec.entries.length) return
      if (stays.length === 0) await fsp.rm(file, { force: true })
      else await writeFileAtomic(file, JSON.stringify({ ...rec, entries: stays }, null, 2))
    })
    await each(await listDir(this.blobsDir), async (name) => {
      const hash = name.slice(0, -this.ext.length)
      if (live.has(hash)) return
      const file = join(this.blobsDir, name)
      // Content without a version may be ahead of it on its way from another Mac: its age decides.
      if (gone.has(hash) || ((await mtimeOf(file)) ?? floor) < floor) await fsp.rm(file, { force: true })
    })
    await this.refresh()
  }

  /** Remove the layout once every version in it was observed before `floor`. Content or a record that says
   *  nothing about its versions keeps it until its file is as old: the rest may still be on its way from
   *  another Mac. Only files that were looked at go. */
  expire(floor: number): Promise<void> {
    return this.remove(() => this.end(floor))
  }

  private async end(floor: number): Promise<void> {
    await this.refresh()
    if (this.stamp === null && (await mtimeOf(this.blobsDir)) === null) return
    for (const entries of this.index.values()) if (entries.some((e) => e.at >= floor)) return
    const files: string[] = []
    let young = false
    for (const dir of [this.pathsDir, this.blobsDir]) {
      await each(await listDir(dir), async (name) => {
        if (young) return
        const file = join(dir, name)
        if (((await mtimeOf(file)) ?? 0) >= floor) young = true
        files.push(file)
      })
    }
    if (young) return
    await each(files, (file) => fsp.rm(file, { force: true }))
    for (const dir of [this.pathsDir, this.blobsDir]) await fsp.rmdir(dir).catch(() => undefined)
    await this.refresh()
  }
}
