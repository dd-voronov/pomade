// Pomade — E-055: where the earlier versions of pictures are kept. A version is named as its store names it
// (`PictureVersionRef`); `pictures.ts` asks here both when it issues an address and when it serves one, so an
// address reaches nothing its store would not give for the same name.
//
// A new store of versions adds a kind to `PictureVersionRef` and its entry to `STORES`.

import type { RevisionInfo } from '@shared/compare'
import { isPicturePath, type PictureVersionRef } from '@shared/pictures'

import { findCopy, readCopy } from './discarded-copies'
import { conflictSide } from './git-operator'
import { fileVersion } from './git-service'
import { pictureSnapshot } from './local-history'

export interface KeptPicture {
  kind: 'kept'
  /** The name to look it up with again: one that still means this content later (a hash for `HEAD`). */
  ref: PictureVersionRef
  /** Names the content; an address is good for as long as its store holds this. */
  state: string
  size: number
  commit?: RevisionInfo
  read: () => Promise<Buffer | null>
}

export type FoundVersion = KeptPicture | { kind: 'absent'; commit?: RevisionInfo } | { kind: 'gone' }

/** Each store checks the whole name it is given: an address brings it too. */
const STORES: { [K in PictureVersionRef['kind']]: (ref: Extract<PictureVersionRef, { kind: K }>) => Promise<FoundVersion> } = {
  rev: async ({ repo, rev, path }) => {
    const found = await fileVersion(repo, rev, path)
    if (found.kind === 'no-revision') return { kind: 'gone' }
    if (found.kind === 'absent') return found
    const { size, commit, read } = found
    return { kind: 'kept', ref: { kind: 'rev', repo, rev: commit.hash, path }, state: commit.hash, size, commit, read }
  },
  conflict: async ({ repo, path, side }) => {
    const which = side === 'theirs' ? 'theirs' : 'yours'
    const found = await conflictSide(repo, path, which)
    if (!found) return { kind: 'absent' }
    return { kind: 'kept', ref: { kind: 'conflict', repo, path, side: which }, state: found.sha, size: found.size, read: found.read }
  },
  snapshot: async ({ path, id }) => {
    const found = await pictureSnapshot(path, String(id))
    if (!found) return { kind: 'gone' }
    return { kind: 'kept', ref: { kind: 'snapshot', path, id: found.id }, state: found.hash, size: found.size, read: found.read }
  },
  discarded: async ({ path, id }) => {
    const copy = await findCopy(path, String(id))
    if (!copy) return { kind: 'gone' }
    return { kind: 'kept', ref: { kind: 'discarded', path, id: copy.id }, state: copy.hash, size: copy.size, read: () => readCopy(copy) }
  }
}

/** Look a version up. Throws when `ref` names no store, no picture, or nothing in this workspace. */
export async function findPictureVersion(ref: unknown): Promise<FoundVersion> {
  const named = ref as PictureVersionRef | null
  if (typeof named !== 'object' || named === null || !Object.hasOwn(STORES, named.kind)) throw new Error('Not a version of a picture.')
  if (typeof named.path !== 'string' || !isPicturePath(named.path)) throw new Error(`Not a picture: ${String(named.path)}`)
  return (STORES[named.kind] as (ref: PictureVersionRef) => Promise<FoundVersion>)(named)
}
