// Pomade — E-060: keeping a markdown document and its assets together, the decisions: which files a text
// links to, which of them are the document's own, where they go when it moves, and how its links are written
// then. Main asks the disk and carries them out (`main/doc-moves.ts`); the Editor writes the same new links
// into its open documents.
//
// An asset is a document's OWN when Pomade named it (`parseAssetName`), the document shows it with a working
// `![…](…)` link, and no other document mentions its name. Any other file stays where it is, always.

import { GFM, parser } from '@lezer/markdown'
import { splitFrontmatter } from 'pomade-kit/frontmatter'
import { isPicturePath } from 'pomade-kit/protocol'

import { ASSETS_SUBFOLDER, encodeLinkPath, linkPathFrom, parseAssetName, type AssetsPlace } from './assets'

// ─── What a text links to ─────────────────────────────────────────────────────

export interface DocLink {
  /** The target in the text, `<…>` included. */
  from: number
  to: number
  /** The target as it is written, without `<…>`. */
  target: string
  /** The whole `![…](…)` it is the target of; null for any other link. */
  image: { from: number; to: number } | null
}

const markdown = parser.configure(GFM)

/** Every link of a document's text with a target of its own, outside its code and its frontmatter; `start` is
 *  where its body starts. */
export function docLinks(text: string, start = splitFrontmatter(text).frontmatter.length): DocLink[] {
  const body = text.slice(start)
  const links: DocLink[] = []
  markdown.parse(body).iterate({
    enter: ({ name, from, to, node }) => {
      if (name !== 'URL') return
      const written = body.slice(from, to)
      links.push({
        from: start + from,
        to: start + to,
        target: written.replace(/^<([^]*)>$/, '$1'),
        image: node.parent?.name === 'Image' ? { from: start + node.parent.from, to: start + node.parent.to } : null
      })
    }
  })
  return links
}

/** New targets for the `![…](…)` links of one document, by the target as it is written now. */
export type Relinks = Readonly<Record<string, string>>

const newTarget = (relinks: Relinks, target: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(relinks, target) ? relinks[target] : undefined

export function relinkChanges(text: string, relinks: Relinks, start?: number): { from: number; to: number; insert: string }[] {
  return docLinks(text, start).flatMap(({ from, to, target, image }) => {
    const insert = image ? newTarget(relinks, target) : undefined
    return insert === undefined ? [] : [{ from, to, insert }]
  })
}

export function relinkText(text: string, relinks: Relinks): string {
  let out = ''
  let at = 0
  for (const { from, to, insert } of relinkChanges(text, relinks)) {
    out += text.slice(at, from) + insert
    at = to
  }
  return out + text.slice(at)
}

// ─── Who mentions a file ──────────────────────────────────────────────────────

/** A cheap first look for any of `names` in a file read as latin1: a run of letters and digits of each, which
 *  no way of writing a link changes. It finds every text that `mentions` does, and some more. */
export function namesNeedle(names: readonly string[]): RegExp {
  const runs = names.map((name) => (name.match(/[A-Za-z0-9]+/g) ?? ['']).reduce((a, b) => (b.length > a.length ? b : a)))
  return new RegExp([...new Set(runs)].join('|'), 'i')
}

/** Whether `text` has the file name `name` anywhere, in a link or not, percent-encoded or escaped or not. */
export function mentions(text: string, name: string): boolean {
  const fold = (s: string): string => s.normalize('NFC').toLowerCase()
  const plain = text
    .replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
      try {
        return decodeURIComponent(run)
      } catch {
        return run
      }
    })
    .replace(/&amp;/g, '&')
    .replace(/\\/g, '')
  return fold(plain).includes(fold(name))
}

// ─── Paths (absolute, with `/`) ───────────────────────────────────────────────

export interface Move {
  from: string
  to: string
}

export const dirOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), 1))
export const baseOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** `path` from `folder`; null when it is not inside it. */
export function within(folder: string, path: string): string | null {
  const prefix = folder.endsWith('/') ? folder : `${folder}/`
  return path.startsWith(prefix) && path.length > prefix.length ? path.slice(prefix.length) : null
}

/** Where `path` is after `moves` of files and folders. */
export function movedPath(path: string, moves: readonly Move[]): string {
  for (const { from, to } of moves) {
    if (path === from) return to
    const rest = within(from, path)
    if (rest !== null) return `${to}/${rest}`
  }
  return path
}

/** The folders a document's relative links are looked up from, in order. */
export interface LinkBases {
  docDir: string
  /** The folder of the project the document is in; null when it is in none that is known. */
  project: string | null
  root: string
}

/** The document's link bases at another place: a project it left is none of them. */
export function basesAt(docPath: string, { project, root }: Omit<LinkBases, 'docDir'>): LinkBases {
  return { docDir: dirOf(docPath), project: project !== null && within(project, docPath) !== null ? project : null, root }
}

// ─── What goes along with a document ──────────────────────────────────────────

/** A file a document shows with a working link, by its real path. */
export interface LinkedFile {
  target: string
  file: string
  /** The link names a symbolic link, which is never a document's own. */
  symlink: boolean
}

/** A document that moves, with the folder it is in now, by its real path. */
export interface MovingDoc {
  dir: string
  links: readonly LinkedFile[]
}

const isOwnName = ({ file, symlink }: LinkedFile): boolean => !symlink && parseAssetName(baseOf(file)) !== null

const insideAny = (folders: readonly string[], file: string): boolean =>
  folders.some((folder) => folder === file || within(folder, file) !== null)

/** Whether only `docs` use a file, by who mentions its name; null: that could not be found out, so somebody
 *  else may. */
export const usedOnlyBy = (docs: ReadonlySet<string>, users: readonly string[] | null): boolean =>
  users !== null && users.every((user) => docs.has(user))

/** An asset that moves along with document `doc` (its index), to `rel` from the document's new folder. */
export interface AlongAsset {
  doc: number
  file: string
  rel: string
}

/** The assets that would go along if nobody else uses them: named by Pomade, in the document's folder or below
 *  it, and not moving anyway. One above the folder has no place beside the document to keep. With the one-folder
 *  setting none goes: assets stay in their folder. */
export function assetsBeside(docs: readonly MovingDoc[], moving: readonly string[], place: AssetsPlace): AlongAsset[] {
  if (place === 'folder') return []
  const found = new Map<string, AlongAsset>()
  docs.forEach(({ dir, links }, doc) => {
    for (const link of links) {
      const rel = within(dir, link.file)
      if (rel === null || found.has(link.file) || !isOwnName(link) || insideAny(moving, link.file)) continue
      found.set(link.file, { doc, file: link.file, rel })
    }
  })
  return [...found.values()]
}

/** The assets the deleted documents show, before it is known who else uses them; what is itself deleted, or
 *  lies in a deleted folder, needs no asking. */
export function assetsLeftBy(docs: readonly Pick<MovingDoc, 'links'>[], deleted: readonly string[]): string[] {
  const own = docs.flatMap(({ links }) => links.filter(isOwnName).map(({ file }) => file))
  return [...new Set(own)].filter((file) => !insideAny(deleted, file))
}

// ─── Bringing a moved asset to its document ───────────────────────────────────

/** Where Move and Copy may put a file for a broken link, best first: at the link's own path, which leaves the
 *  text as it is, when that is in the document's folder or below it; else where the setting puts new assets. */
export function placesFor(docDir: string, linkPath: string, name: string, place: AssetsPlace): string[] {
  const parts = linkPath.split('/').filter((p) => p !== '' && p !== '.')
  const own = linkPath.startsWith('/') || linkPath.startsWith('~') || parts.length === 0 || parts.includes('..')
  const folder = place === 'subfolder' ? `${docDir}/${ASSETS_SUBFOLDER}` : docDir
  return [...(own ? [] : [`${docDir}/${parts.join('/')}`]), `${folder}/${name}`]
}

/** What the note of a moved asset offers: to bring the file to the document, or to make the link follow the
 *  file. With the one-folder setting assets stay in their folder, and a file Pomade did not name is somebody
 *  else's: it stays where it is too. */
export type AssetFix = 'move' | 'copy' | 'link'
export const fixesFor = (place: AssetsPlace, name: string): readonly AssetFix[] =>
  place === 'folder' || !parseAssetName(name) ? ['link'] : ['move', 'copy']

/** Whether every place where `text` has the file name `name` is in an `![…](…)`, whose link Pomade can write
 *  anew. */
export function mentionsOnlyInImages(text: string, name: string): boolean {
  let rest = ''
  let at = 0
  for (const { image } of docLinks(text)) {
    if (!image || image.from < at) continue
    rest += `${text.slice(at, image.from)} `
    at = image.to
  }
  return !mentions(rest + text.slice(at), name)
}

/** The target that names `path` in a link. */
export const targetFor = (docDir: string, path: string): string => encodeLinkPath(linkPathFrom(docDir, path))

// ─── The kinds of the delete dialog ───────────────────────────────────────────

/** Each kind of asset has a line in the delete dialog, in this order. */
export const ASSET_KINDS = [
  { kind: 'picture', label: 'Pictures' },
  { kind: 'file', label: 'Other files' }
] as const
export type AssetKind = (typeof ASSET_KINDS)[number]['kind']

export const assetKind = (path: string): AssetKind => (isPicturePath(path) ? 'picture' : 'file')

export interface OwnAsset {
  /** Its absolute real path. */
  path: string
  kind: AssetKind
}

// ─── What main and the renderer tell each other ───────────────────────────────

/** Texts of open documents that are not on disk. `path` as their tab has it; '' for an untitled one. */
export interface UnsavedDoc {
  path: string
  text: string
}

/** What only the renderer knows of the documents. Paths are workspace-relative, or absolute outside it. */
export interface DocsContext {
  /** The folder of the project the documents are in. */
  project: string
  unsaved: UnsavedDoc[]
  /** The folders outside the workspace that Pomade shows: a document in one is looked for in all of them. */
  outside: string[]
}

/** A document whose links were rewritten. */
export interface RelinkedDoc {
  path: string
  relinks: Relinks
  /** The file as it was written; null when only an unsaved text had such links. */
  disk: { beforeHash: string; text: string; mtimeMs: number } | null
}

export interface RelocateResult {
  /** The entries that moved or were copied, and where they landed. */
  done: Move[]
  /** The assets that moved along with them. */
  along: Move[]
  failed: { from: string; message: string }[]
  docs: RelinkedDoc[]
  /** What went wrong beside the entries themselves, for the user. */
  problems: string[]
}

export interface BroughtAsset {
  /** The new targets for the document that asked; empty when its text works as it is. */
  relinks: Relinks
  /** Where the file was and is, when it moved. */
  moved: Move | null
  /** The other documents that showed the file, and show it at its new place. */
  docs: RelinkedDoc[]
  problems: string[]
}
