// Local history's store as it is on disk: what its packs hold, versions made older, and versions in the loose
// files an older Pomade keeps (docs/modules/git/local-history.md "Storage").

import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'

import { blobHash, type SnapshotEntry } from '../../src/shared/local-history'
import { recoveryFileName } from '../../src/shared/recovery'
import { encodeRecord, scanPack, type VersionMeta } from '../../src/main/local-history-pack'

/** Every pack of the store at `dir`, or one Mac's. */
export async function packFiles(dir: string, machine?: string): Promise<string[]> {
  const names = await fs.readdir(join(dir, 'packs'), { recursive: true }).catch(() => [])
  return names
    .filter((n) => n.endsWith('.pack') && (machine === undefined || dirname(n) === machine))
    .sort()
    .map((n) => join(dir, 'packs', n))
}

/** The versions in the store's packs. */
export async function packedVersions(dir: string): Promise<VersionMeta[]> {
  const out: VersionMeta[] = []
  for (const file of await packFiles(dir)) {
    for (const { meta } of scanPack(await fs.readFile(file)).records) if (meta.k === 'v') out.push(meta)
  }
  return out
}

/** Give the packed versions of `path`, oldest first, the times `ats` (undefined: as it is). No Pomade runs. */
export async function redateVersions(dir: string, path: string, ats: readonly (number | undefined)[]): Promise<void> {
  const times = new Map(
    (await packedVersions(dir))
      .filter((v) => v.p === path)
      .sort((a, b) => a.at - b.at)
      .map((v, i) => [v.at, ats[i] ?? v.at])
  )
  for (const file of await packFiles(dir)) {
    const bytes = await fs.readFile(file)
    const records = scanPack(bytes).records.map(({ meta, off, len, body }) => {
      const same = meta.k === 'v' && meta.p === path ? { ...meta, at: times.get(meta.at) ?? meta.at } : meta
      return encodeRecord(same, bytes.subarray(off + len - body, off + len))
    })
    await fs.writeFile(file, Buffer.concat(records))
    await fs.rm(file.replace(/\.pack$/, '.idx'), { force: true })
  }
}

export interface LooseVersion {
  path: string
  text: string
  at: number
  from?: string
}

/** Keep the text versions, oldest first, as a Pomade up to 0.5.0 does, in files as old as they are. */
export async function seedLooseVersions(dir: string, versions: readonly LooseVersion[]): Promise<void> {
  await fs.mkdir(join(dir, 'blobs'), { recursive: true })
  await fs.mkdir(join(dir, 'paths'), { recursive: true })
  const write = async (file: string, text: string, at: number): Promise<void> => {
    await fs.writeFile(file, text)
    await fs.utimes(file, at / 1000, at / 1000)
  }
  const byPath = new Map<string, SnapshotEntry[]>()
  for (const { path, text, at, from } of versions) {
    const hash = blobHash(text)
    await write(join(dir, 'blobs', `${hash}.txt`), text, at)
    const entry: SnapshotEntry = { at, hash, size: Buffer.byteLength(text), origin: from ? 'renamed' : 'disk' }
    byPath.set(path, [...(byPath.get(path) ?? []), from ? { ...entry, from } : entry])
  }
  for (const [path, entries] of byPath) {
    await write(join(dir, 'paths', recoveryFileName(path)), JSON.stringify({ path, entries }, null, 2), entries[entries.length - 1].at)
  }
}

/** The loose files of the store, with what is in them. */
export async function looseFiles(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const sub of ['blobs', 'paths']) {
    for (const name of (await fs.readdir(join(dir, sub)).catch(() => [])).sort()) {
      out[`${sub}/${name}`] = await fs.readFile(join(dir, sub, name), 'utf8')
    }
  }
  return out
}
