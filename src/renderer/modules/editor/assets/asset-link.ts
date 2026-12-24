// Pomade — E-060: what `![alt](target)` in a markdown document names, the pure half: the states of an
// asset's link, how its file and folder read, which file changes can alter it, and how a corrected target
// is written.

import type { FsChange, PathProbe } from '@shared/types'

import { extOf } from '../doc-kind'

/** What an asset's link names now. A link WORKS when its path is there from the document's folder, the
 *  project's root or the workspace's; it is broken otherwise, even when the workspace has a file of that
 *  name. */
export type AssetState =
  /** Nothing Pomade shows in place: a web address, a folder, a target that is no path. */
  | { kind: 'other' }
  /** `src` is the address the picture is drawn from (`pictures.address`): it changes with the file. */
  | { kind: 'picture'; probe: PathProbe; src: string }
  | { kind: 'file'; probe: PathProbe; bytes: number }
  /** Broken, and one file of that name is elsewhere in the workspace, at the workspace-relative `match`. */
  | { kind: 'moved'; match: string }
  /** Broken, and several files have that name. */
  | { kind: 'several'; name: string; matches: string[] }
  | { kind: 'missing' }

export type BrokenState = Extract<AssetState, { kind: 'moved' | 'several' | 'missing' }>

export function isBroken(state: AssetState | undefined): state is BrokenState {
  return state?.kind === 'moved' || state?.kind === 'several' || state?.kind === 'missing'
}

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** The files a broken link to `path` may mean, of those with its name: the one that ends as the link does,
 *  when there is exactly one, else all. */
export function likelyMatches(path: string, matches: readonly string[]): string[] {
  const tail = path.replace(/^(?:\.{0,2}\/)+/, '').toLowerCase()
  if (!tail.includes('/')) return [...matches]
  const same = matches.filter((m) => `/${m.toLowerCase()}`.endsWith(`/${tail}`))
  return same.length === 1 ? same : [...matches]
}

/** The folder of the workspace-relative `match`, as the note names it: from the project's root when it is
 *  inside, else from the workspace's; a root itself by its own name. */
export function foundFolder(match: string, projectRoot: string, workspaceName: string): string {
  const folder = match.includes('/') ? match.slice(0, match.lastIndexOf('/')) : ''
  if (projectRoot && folder === projectRoot) return `${nameOf(projectRoot)}/`
  if (projectRoot && folder.startsWith(`${projectRoot}/`)) return `${folder.slice(projectRoot.length + 1)}/`
  return `${folder || workspaceName}/`
}

/** The type of a file as people name it: `PDF`; empty for a name without one. */
export const typeLabel = (path: string): string => extOf(path).toUpperCase()

/**
 * Whether `changes` can alter what the link to `path` names. `state` is what it names now. Generous: a
 * check too many costs a stat, one too few leaves a wrong picture.
 */
export function touchedBy(path: string, state: AssetState | undefined, changes: readonly FsChange[]): boolean {
  if (!state || state.kind === 'other') return true
  const at = 'probe' in state ? state.probe.abs : state.kind === 'moved' ? `/${state.match}` : ''
  const places = [path, at].map((p) => `/${p.toLowerCase()}/`)
  return changes.some((change) => {
    const name = nameOf(change.path).toLowerCase()
    // The file itself, or a folder on the way to it.
    if (places.some((place) => place.includes(`/${name}/`))) return true
    // A folder that came may hold the file; its own name is all the watcher says.
    return isBroken(state) && change.exists && !name.includes('.')
  })
}

/** A target typed by hand, as the source of a markdown destination: in `<…>` when it could not stand bare. */
export function writtenTarget(typed: string): string {
  const target = typed.trim()
  if (/^<[^<>]*>$/.test(target)) return target
  let depth = 0
  for (const c of target) {
    if (c === '(') depth++
    else if (c === ')' && --depth < 0) break
  }
  if (!/[\s<>]/.test(target) && depth === 0) return target
  return `<${target.replace(/</g, '%3C').replace(/>/g, '%3E')}>`
}

/** The same as an `image` node of Rendered holds it: without the `<…>`, which the serializer writes. */
export const nodeTarget = (typed: string): string => typed.trim().replace(/^<([^<>]*)>$/, '$1')

/** The tallest a picture is drawn in a document. */
export const PICTURE_MAX_HEIGHT = 500

/** How wide a picture of this size is at most: its own width, less when its height is over the limit. */
export function pictureWidth(width: number, height: number): number {
  return Math.min(width, (PICTURE_MAX_HEIGHT * width) / height)
}
