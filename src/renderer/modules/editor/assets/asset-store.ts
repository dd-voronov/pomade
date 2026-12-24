// Pomade — E-060: what the asset links of one document name, checked when a view asks for them and again
// when files change. A link is looked up from the document's folder, the project's root and the workspace's,
// in that order, as every link is; only then is its name searched for in the workspace, and a file found so
// does not make the link work.

import { isPicturePath } from '@shared/pictures'
import { createSettler } from '@shared/settle'
import type { FsChange, PathProbe } from '@shared/types'

import { normalizeHref, type LinkContext } from '../editor-links'
import { likelyMatches, nameOf, touchedBy, type AssetState } from './asset-link'

/** The disk, as the store asks it (`window.pomade` in the app). */
export interface AssetDisk {
  probe(path: string, base?: string): Promise<PathProbe | null>
  findByName(name: string, scope: LinkContext['scope']): Promise<string[]>
  /** The address a picture is drawn from; `path` as a tab has it. */
  pictureAddress(path: string): Promise<{ src: string }>
  size(path: string): Promise<number>
}

/** The path a tab for the probed file has: from the workspace inside it, else absolute. */
export const probedPath = (probe: PathProbe): string => probe.wsRel ?? probe.abs

/** The path an image's target names; null for a web address and anything else that is no path. */
export function pathOfTarget(target: string): string | null {
  const href = normalizeHref(target)
  return href?.kind === 'path' ? href.path : null
}

export async function lookUp(target: string, ctx: LinkContext, disk: AssetDisk): Promise<AssetState> {
  const path = pathOfTarget(target)
  if (path === null) return { kind: 'other' }
  const probe = await probeLink(path, ctx, disk)
  if (probe && !probe.isFile) return { kind: 'other' }
  if (probe) {
    try {
      if (!isPicturePath(probe.abs)) return { kind: 'file', probe, bytes: await disk.size(probedPath(probe)) }
      return { kind: 'picture', probe, src: (await disk.pictureAddress(probedPath(probe))).src }
    } catch {
      // Gone since the probe: searched for by name.
    }
  }
  const name = nameOf(path)
  if (!name) return { kind: 'missing' }
  const named = likelyMatches(path, await disk.findByName(name, ctx.scope))
  // The index has folders too, and may be a moment behind the disk.
  const probes = await Promise.all(named.map((m) => disk.probe(m, ctx.wsRootAbs)))
  const matches = named.filter((_, i) => probes[i]?.isFile)
  if (matches.length === 0) return { kind: 'missing' }
  return matches.length === 1 ? { kind: 'moved', match: matches[0] } : { kind: 'several', name, matches }
}

/** The file or folder an asset's link to `path` finds. */
export async function probeLink(path: string, ctx: LinkContext, disk: Pick<AssetDisk, 'probe'>): Promise<PathProbe | null> {
  if (path.startsWith('/') || path.startsWith('~')) return disk.probe(path)
  for (const base of new Set([ctx.cwdAbs, ctx.projectRootAbs, ctx.wsRootAbs])) {
    const probe = base ? await disk.probe(path.replace(/^\.\//, ''), base) : null
    if (probe) return probe
  }
  return null
}

interface Entry {
  state?: AssetState
  views: Set<() => void>
  checking?: Promise<boolean>
  /** Asked for again while a check ran. */
  again: boolean
}

export class AssetStore {
  private readonly entries = new Map<string, Entry>()
  /** The links the last file changes touched: looked at again until nothing new is found, because a watcher
   *  can miss a change and the name index follows the disk a moment later. */
  private readonly touched = new Set<string>()
  private readonly settler = createSettler(
    async () => (await Promise.all([...this.touched].map((t) => this.check(t)))).includes(true),
    undefined,
    () => this.touched.clear()
  )

  constructor(
    private readonly context: () => LinkContext,
    private readonly disk: AssetDisk
  ) {}

  /** What `target` names, as last checked; undefined before the first check. */
  peek(target: string): AssetState | undefined {
    return this.entries.get(target)?.state
  }

  /** Keep `target` checked and hear when what it names changes. Returns the unsubscribe. */
  watch(target: string, onChange: () => void): () => void {
    let entry = this.entries.get(target)
    if (!entry) this.entries.set(target, (entry = { views: new Set(), again: false }))
    entry.views.add(onChange)
    if (!entry.state) void this.check(target)
    return () => {
      entry.views.delete(onChange)
    }
  }

  /** A watcher's batch of changes; `null` when it cannot name them. */
  filesChanged(changes: readonly FsChange[] | null): void {
    for (const [target, entry] of this.entries) {
      const path = pathOfTarget(target)
      if (path === null || (changes && !touchedBy(path, entry.state, changes))) continue
      // Nobody shows it: the next view that does checks it anew.
      if (entry.views.size === 0) this.entries.delete(target)
      else {
        this.touched.add(target)
        void this.check(target)
      }
    }
    if (this.touched.size > 0) this.settler.kick()
  }

  /** Look at every link again: the disk was out of sight for a while, or the document is elsewhere. */
  checkAll(): void {
    for (const [target, entry] of this.entries) {
      if (entry.views.size === 0) this.entries.delete(target)
      else void this.check(target)
    }
  }

  /** Look `target` up now; true when it names something else than before. */
  private check(target: string): Promise<boolean> {
    const entry = this.entries.get(target)
    if (!entry) return Promise.resolve(false)
    if (entry.checking) {
      entry.again = true
      return entry.checking
    }
    entry.checking = this.lookUpInto(target, entry).finally(() => {
      entry.checking = undefined
    })
    return entry.checking
  }

  private async lookUpInto(target: string, entry: Entry): Promise<boolean> {
    let changed = false
    do {
      entry.again = false
      // A disk that cannot be asked leaves what is known; the first time, a chip.
      const next = await lookUp(target, this.context(), this.disk).catch(() => entry.state ?? { kind: 'other' as const })
      if (JSON.stringify(next) === JSON.stringify(entry.state)) continue
      entry.state = next
      changed = true
      for (const view of [...entry.views]) view()
    } while (entry.again)
    return changed
  }
}
