// Pomade — E-055: where an earlier version of a picture is drawn from. Main serves the versions its stores
// keep (`pictures.version`); an SVG's discarded drafts and local versions are texts, drawn from the text.

import type { VersionSource } from '@shared/doc-version'
import { isSvgPath, PICTURE_VERSION_MAX_BYTES, type PictureVersion, type PictureVersionRef } from '@shared/pictures'
import { sizeLabel } from '../../../lib/size-label'
import { readVersion } from '../../git/history/version-text'

/** Half a character, which no address can hold. */
const LONE_SURROGATE = /\p{Surrogate}/gu

/** The address of an SVG held as text. */
export function svgAddress(text: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text.replace(LONE_SURROGATE, '\uFFFD'))}`
}

export const textBytes = (text: string): number => new TextEncoder().encode(text).length

/** The name of a version in main's stores of pictures; null for a discarded draft, which is a text. */
export function storedVersion(source: VersionSource): PictureVersionRef | null {
  if (source.kind === 'rev') return source
  return source.kind === 'snapshot' ? { kind: 'snapshot', path: source.path, id: source.id } : null
}

/** Look up a version of a picture; throws a plain sentence when a draft or a local version is gone. */
export async function findPictureVersion(source: VersionSource): Promise<PictureVersion> {
  if (source.kind === 'rev' || !isSvgPath(source.path)) {
    const ref = storedVersion(source)
    return ref ? window.pomade.pictures.version(ref) : { kind: 'gone' }
  }
  const text = await readVersion(source)
  return { kind: 'picture', src: svgAddress(text), bytes: textBytes(text) }
}

export const TOO_BIG = `larger than ${sizeLabel(PICTURE_VERSION_MAX_BYTES).replace('.0', '')}`

/** The same for a caller that needs the picture: throws a plain sentence when there is none. */
export async function pictureOfVersion(source: VersionSource): Promise<{ src: string; bytes: number }> {
  const found = await findPictureVersion(source)
  if (found.kind === 'picture') return found
  if (found.kind === 'absent') throw new Error('The file does not exist in that version.')
  if (found.kind === 'too-big') throw new Error(`That version is ${TOO_BIG}.`)
  throw new Error(source.kind === 'rev' ? 'That version is no longer in this repository.' : 'This version is no longer kept.')
}
