// Pomade — E-055: a side of a picture comparison: the address its picture is drawn from, or why it has none.
// The labels are those of the text comparison (compare-sides.ts).

import type { CompareSource, RevisionInfo } from '@shared/compare'
import { findPictureVersion, TOO_BIG } from '../../editor/picture/picture-version'
import { cleanIpcError } from '../../../lib/ipc-errors'
import { draftLabel, revisionLabel, snapshotLabel } from './compare-sides'

export interface PictureSide {
  label: string
  detail?: string
  commit?: RevisionInfo
  /** Null: this side has no picture; `why` says it when the label does not. */
  picture: { src: string; bytes: number } | null
  why?: string
}

const name = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** The file as on disk. */
export async function readDiskPicture(path: string, label: string): Promise<PictureSide> {
  try {
    return { label, picture: await window.pomade.pictures.address(path) }
  } catch {
    return { label, detail: 'no file', picture: null }
  }
}

export async function readPictureSide(source: CompareSource, now: number): Promise<PictureSide> {
  if (source.kind === 'none') return { label: 'No earlier version', picture: null }
  if (source.kind === 'disk' || source.kind === 'file') return readDiskPicture(source.path, 'On disk now')
  const plain =
    source.kind === 'draft'
      ? draftLabel(source.at)
      : source.kind === 'snapshot'
        ? snapshotLabel(source.origin, source.at, source.from, source.path, source.pathThen)
        : source.rev === 'HEAD'
          ? 'HEAD'
          : source.rev.slice(0, 7)
  try {
    const found = await findPictureVersion(source)
    if (found.kind === 'gone') {
      const why =
        source.kind !== 'rev'
          ? 'This version is no longer kept.'
          : source.rev === 'HEAD'
            ? 'This repository has no commits yet.'
            : `Version ${plain} is no longer in this repository.`
      return { label: plain, picture: null, why }
    }
    const { commit } = found
    const label = source.kind === 'rev' && commit ? revisionLabel(source.rev, commit, now) : plain
    if (found.kind === 'absent') return { label, detail: 'not in this version', commit, picture: null }
    if (found.kind === 'too-big') return { label, commit, picture: null, why: `${name(source.path)} is ${TOO_BIG}.` }
    return { label, commit, picture: { src: found.src, bytes: found.bytes } }
  } catch (err) {
    return { label: plain, picture: null, why: cleanIpcError(err) }
  }
}
