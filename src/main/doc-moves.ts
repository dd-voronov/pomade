// Pomade — E-060: carries out what `shared/asset-moves.ts` decides about documents and their assets: moves
// and copies files and folders with their documents' links kept working, brings a moved asset back to its
// document, and finds and deletes the assets of documents being deleted.
//
// Paths come in absolute, guarded by the callers (`fs-service.ts`). A file is an asset to move or delete only
// when Pomade named it and a search of the workspace's markdown, finished in time, finds its name in no other
// document. No existing file is ever written over; a document is rewritten only in its links' targets.

import { constants, promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

import {
  assetKind,
  assetsBeside,
  assetsLeftBy,
  baseOf,
  basesAt,
  dirOf,
  docLinks,
  mentions,
  mentionsOnlyInImages,
  movedPath,
  namesNeedle,
  placesFor,
  relinkText,
  targetFor,
  usedOnlyBy,
  within,
  type BroughtAsset,
  type LinkBases,
  type LinkedFile,
  type Move,
  type MovingDoc,
  type OwnAsset,
  type RelinkedDoc,
  type RelocateResult,
  type UnsavedDoc
} from '@shared/asset-moves'
import { encodeLinkPath, parseAssetName, type AssetsPlace } from '@shared/assets'
import { pathOfTarget } from '@shared/href'
import { INDEX_WALK_CONCURRENCY } from '@shared/ignore-names'
import { isMarkdownFile } from '@shared/markdown-files'
import { contentHash } from '@shared/recovery'
import { isPomadeDataPath } from '@shared/skipped-paths'

import { ChangedOnDiskError, writeFileAtomic } from './atomic-write'

export interface DocMovesEnv {
  /** The workspace root. */
  root: string
  /** The folder of the project the documents are in. */
  project: string | null
  /** The folders outside the workspace that Pomade shows. */
  outside: readonly string[]
  place: AssetsPlace
  /** Texts not on disk, by absolute path ('' for untitled): of open documents (`live`), which follow what is
   *  written here, and of recovery copies, which do not. */
  unsaved: readonly (UnsavedDoc & { live: boolean })[]
  /** How long the search for other users of a file may take. */
  searchMs: number
  move(from: string, to: string, onCollision?: 'rename' | 'overwrite'): Promise<string>
  copy(from: string, to: string): Promise<string>
  trash(path: string): Promise<void>
  /** Pomade moved a file or a folder, or wrote a document. */
  noteMoved(from: string, to: string): Promise<void>
  noteWritten(path: string, text: string): Promise<void>
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException).code

/** `path` with its folder's real path, a symbolic link itself kept; null when nothing is there. */
async function locate(path: string): Promise<{ real: string; isFile: boolean; symlink: boolean } | null> {
  try {
    if (!(await fs.lstat(path)).isSymbolicLink()) {
      return { real: await fs.realpath(path), isFile: (await fs.stat(path)).isFile(), symlink: false }
    }
    const real = join(await fs.realpath(dirname(path)), basename(path))
    return { real, isFile: (await fs.stat(path)).isFile(), symlink: true }
  } catch {
    return null
  }
}

/** The real path of `path`, whether something is there or not. */
async function realOf(path: string): Promise<string> {
  const there = await locate(path)
  if (there) return there.real
  return dirname(path) === path ? path : join(await realOf(dirname(path)), basename(path))
}

const realFolder = (path: string): Promise<string> => fs.realpath(path).catch(() => path)

/** The file a link's target names from `bases`, as the editor looks it up (`asset-store.ts`). */
async function fileOf(target: string, bases: LinkBases): Promise<{ real: string; symlink: boolean } | null> {
  const path = pathOfTarget(target)
  if (path === null) return null
  const places = path.startsWith('~/')
    ? [join(homedir(), path.slice(2))]
    : isAbsolute(path)
      ? [path]
      : [...new Set([bases.docDir, bases.project, bases.root])].flatMap((base) => (base === null ? [] : resolve(base, path)))
  for (const place of places) {
    const there = await locate(place)
    if (there) return there.isFile ? there : null
  }
  return null
}

// ─── Documents and their links ────────────────────────────────────────────────

interface Doc {
  /** As the caller spells it, and as the disk does. */
  path: string
  real: string
}

/** Everything a document holds: its file and its unsaved texts. */
async function textsOf(env: DocMovesEnv, path: string): Promise<string[]> {
  const real = await realOf(path)
  const unsaved: string[] = []
  for (const u of env.unsaved) if (u.path !== '' && (await realOf(u.path)) === real) unsaved.push(u.text)
  const disk = await fs.readFile(path, 'utf8').catch(() => null)
  return disk === null ? unsaved : [disk, ...unsaved]
}

/** The files a document shows with links that work. */
async function linkedFiles(env: DocMovesEnv, path: string): Promise<LinkedFile[]> {
  // Most documents of a folder have no image: they need no parse.
  const texts = (await textsOf(env, path)).filter((text) => text.includes('!['))
  const targets = new Set(texts.flatMap((text) => docLinks(text)).flatMap((l) => (l.image ? l.target : [])))
  const bases = basesAt(path, env)
  const links: LinkedFile[] = []
  for (const target of targets) {
    const file = await fileOf(target, bases)
    if (file) links.push({ target, file: file.real, symlink: file.symlink })
  }
  return links
}

/** The targets of the document at `path` that do not name their file (any more), written anew. */
async function relinksFor(
  env: DocMovesEnv,
  path: string,
  links: readonly { target: string; file: string }[]
): Promise<Record<string, string>> {
  const bases = basesAt(path, env)
  const realDir = await realFolder(bases.docDir)
  const relinks: Record<string, string> = {}
  for (const { target, file } of links) {
    if ((await fileOf(target, bases))?.real === file) continue
    // From the real folder; where the document is reached through a symbolic link, `..` may lead elsewhere.
    for (const next of [targetFor(realDir, file), encodeLinkPath(file)]) {
      if ((await fileOf(next, bases))?.real !== file) continue
      relinks[target] = next
      break
    }
    if (!(target in relinks)) throw new Error(`no working link to ${basename(file)} was found`)
  }
  return relinks
}

/** Write new targets into the document on disk; null when it has none of those links. */
async function rewrite(env: DocMovesEnv, path: string, relinks: Record<string, string>): Promise<RelinkedDoc['disk']> {
  for (let tries = 1; ; tries++) {
    await fs.access(path, constants.W_OK)
    const st = await fs.stat(path)
    const bytes = await fs.readFile(path)
    const before = bytes.toString('utf8')
    const text = relinkText(before, relinks)
    if (text === before) return null
    if (!Buffer.from(before, 'utf8').equals(bytes)) throw new Error('it is not UTF-8 text')
    try {
      await writeFileAtomic(path, text, { mode: st.mode & 0o7777, ifMtime: st.mtimeMs })
    } catch (err) {
      // Somebody wrote it in between: their text is what gets the new links.
      if (err instanceof ChangedOnDiskError && tries < 3) continue
      throw err
    }
    await env.noteWritten(path, text)
    return { beforeHash: contentHash(before), text, mtimeMs: (await fs.stat(path)).mtimeMs }
  }
}

/** Make the links of the document at `path` name these files, on disk and for its open tabs. */
async function relink(
  env: DocMovesEnv,
  path: string,
  links: readonly { target: string; file: string }[],
  into: { docs: RelinkedDoc[]; problems: string[] }
): Promise<void> {
  try {
    const relinks = await relinksFor(env, path, links)
    if (Object.keys(relinks).length > 0) into.docs.push({ path, relinks, disk: await rewrite(env, path, relinks) })
  } catch (err) {
    into.problems.push(`The links in ${basename(path)} could not be updated: ${messageOf(err)}`)
  }
}

// ─── The search for a file's users ────────────────────────────────────────────

/** Folders that hold no documents of the user: version control, packages, caches, Pomade's own data. */
const NOT_SEARCHED = new Set([
  '.git',
  '.pomade',
  '.Trash',
  'node_modules',
  '.venv',
  'venv',
  'site-packages',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache',
  '.turbo',
  '.cache',
  '.next',
  'Pods',
  '.repo'
])

class SearchTimeout extends Error {}

/** A check that throws once `ms` have passed. */
function deadline(ms: number): () => void {
  const until = Date.now() + ms
  return () => {
    if (Date.now() > until) throw new SearchTimeout()
  }
}

/** `run` over `items`, a few at a time. */
async function each<T>(items: readonly T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) await run(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(INDEX_WALK_CONCURRENCY, items.length) }, worker))
}

const isGone = (err: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(codeOf(err) ?? '')

/** Every markdown document in `folder`. Rejects when a folder cannot be read; one that went meanwhile holds
 *  none. A symbolic link to a folder is not entered. */
async function markdownIn(folder: string, skip: (path: string) => boolean, check = (): void => {}): Promise<string[]> {
  const docs: string[] = []
  let level = [folder]
  while (level.length > 0) {
    const next: string[] = []
    await each(level, async (dir) => {
      check()
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch((err: unknown) => {
        if (isGone(err)) return []
        throw err
      })
      for (const entry of entries) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (!NOT_SEARCHED.has(entry.name) && !skip(path)) next.push(path)
        } else if (isMarkdownFile(entry.name)) docs.push(path)
      }
    })
    level = next
  }
  return docs
}

/** By file, the real paths of the documents that mention its name anywhere, unsaved texts included ('' for an
 *  untitled one). A file is absent when that is not known: the search failed or took too long, or the file or
 *  one of `docs` lies where none is made. */
async function usersOf(
  env: DocMovesEnv,
  docs: readonly string[],
  files: readonly string[],
  check = deadline(env.searchMs)
): Promise<Map<string, string[]>> {
  const users = new Map<string, string[]>()
  if (files.length === 0) return users
  const root = await realFolder(env.root)
  const skip = (path: string): boolean => {
    const rel = within(root, path)
    return rel !== null && isPomadeDataPath(rel)
  }
  /** `path` is in one of `folders`, and in none that the search passes by. */
  const isIn = (folders: readonly string[], path: string): boolean =>
    !skip(path) &&
    folders.some((f) => {
      const rel = within(f, path)
      return rel !== null && !dirOf(`/${rel}`).split('/').some((part) => NOT_SEARCHED.has(part))
    })
  const folders = [root]
  if (!docs.every((doc) => isIn(folders, doc))) folders.push(...(await Promise.all(env.outside.map(realFolder))))
  if (!docs.every((doc) => isIn(folders, doc))) return users
  const known = files.filter((file) => isIn(folders, file))
  if (known.length === 0) return users
  const names = [...new Set(known.map(baseOf))]
  const needle = namesNeedle(names)
  const found = new Map(names.map((name) => [name, new Set<string>()]))
  const note = (text: string, user: string): void => {
    for (const name of names) if (mentions(text, name)) found.get(name)!.add(user)
  }
  try {
    for (const folder of folders) {
      if (folders.some((other) => within(other, folder) !== null)) continue
      await each(await markdownIn(folder, skip, check), async (path) => {
        check()
        const text = await fs.readFile(path, 'latin1').catch((err: unknown) => {
          if (isGone(err)) return ''
          throw err
        })
        if (needle.test(text)) note(Buffer.from(text, 'latin1').toString('utf8'), await realOf(path))
      })
    }
  } catch {
    return users
  }
  for (const { path, text } of env.unsaved) note(text, path === '' ? '' : await realOf(path))
  for (const file of known) users.set(file, [...found.get(baseOf(file))!])
  return users
}

/** A real path as the workspace's root or an outside folder spells it: as a tab has it. */
async function asShown(env: DocMovesEnv, real: string): Promise<string> {
  for (const folder of [env.root, ...env.outside]) {
    const rel = within(await realFolder(folder), real)
    if (rel !== null) return join(folder, rel)
  }
  return real
}

// ─── Moving and copying ───────────────────────────────────────────────────────

/** The documents among `paths` and in their folders; none in a folder that holds no documents of the user. */
async function docsAt(paths: readonly string[], check?: () => void): Promise<Doc[]> {
  const docs: Doc[] = []
  for (const path of paths) {
    const st = await fs.lstat(path).catch(() => null)
    if (st?.isDirectory()) {
      if (NOT_SEARCHED.has(basename(path))) continue
      const inside = await markdownIn(path, () => false, check).catch(() => [])
      for (const doc of inside) if ((await fs.lstat(doc).catch(() => null))?.isFile()) docs.push({ path: doc, real: await realOf(doc) })
    } else if (st?.isFile() && isMarkdownFile(path)) docs.push({ path, real: await realOf(path) })
  }
  return docs
}

const exists = (path: string): Promise<boolean> => fs.lstat(path).then(() => true, () => false)

async function copyNew(from: string, to: string): Promise<void> {
  await fs.mkdir(dirname(to), { recursive: true })
  try {
    await fs.copyFile(from, to, constants.COPYFILE_EXCL)
  } catch (err) {
    if (codeOf(err) !== 'EEXIST') await fs.rm(to, { force: true })
    throw err
  }
}

/** Move a file to a place where nothing is: a hard link fails on an existing file, a rename would replace it. */
async function moveNew(from: string, to: string): Promise<void> {
  await fs.mkdir(dirname(to), { recursive: true })
  try {
    await fs.link(from, to)
  } catch (err) {
    if (codeOf(err) === 'EEXIST') throw err
    // Another volume, or one without hard links.
    await copyNew(from, to)
    const { atime, mtime } = await fs.stat(from)
    await fs.utimes(to, atime, mtime)
  }
  try {
    await fs.unlink(from)
  } catch (err) {
    await fs.rm(to, { force: true })
    throw err
  }
}

/** Move or copy files and folders, as one act: a document that comes to another folder brings its own assets
 *  along when it moves, and the links that would not work from there are written anew. */
export async function relocate(
  env: DocMovesEnv,
  mode: 'move' | 'copy',
  entries: readonly Move[],
  onCollision?: 'rename' | 'overwrite'
): Promise<RelocateResult> {
  const result: RelocateResult = { done: [], along: [], failed: [], docs: [], problems: [] }
  const leaving = entries.filter(({ from, to }) => dirOf(from) !== dirOf(to)).map(({ from }) => from)
  const docs = await docsAt(leaving)
  const linksOf = new Map<Doc, LinkedFile[]>()
  await each(docs, async (doc) => void linksOf.set(doc, await linkedFiles(env, doc.path)))
  const plans: (Doc & MovingDoc)[] = docs
    .map((doc) => ({ ...doc, dir: dirOf(doc.real), links: linksOf.get(doc)! }))
    .filter(({ links }) => links.length > 0)
  const moving = await Promise.all(entries.map(({ from }) => realOf(from)))
  const candidates = mode === 'move' ? assetsBeside(plans, moving, env.place) : []
  const users = await usersOf(env, docs.map((d) => d.real), candidates.map((c) => c.file))

  const real: Move[] = []
  for (const [i, { from, to }] of entries.entries()) {
    try {
      const at = await (mode === 'move' ? env.move(from, to, onCollision) : env.copy(from, to))
      result.done.push({ from, to: at })
      real.push({ from: moving[i], to: await realOf(at) })
      if (mode === 'move' && at !== from) await env.noteMoved(from, at)
    } catch (err) {
      result.failed.push({ from, message: messageOf(err) })
    }
  }

  const landed = (doc: Doc): string | null => {
    const path = movedPath(doc.path, result.done)
    return path === doc.path ? null : path
  }
  const gone = new Set(docs.filter((doc) => landed(doc) !== null).map((doc) => doc.real))
  for (const { doc, file, rel } of candidates) {
    const at = landed(plans[doc])
    if (at === null || !usedOnlyBy(gone, users.get(file) ?? null)) continue
    const [from, to] = [join(dirOf(plans[doc].path), rel), join(dirOf(at), rel)]
    try {
      await moveNew(file, to)
    } catch {
      continue // It stays, and the link is written anew.
    }
    real.push({ from: file, to: await realOf(to) })
    result.along.push({ from, to })
    await env.noteMoved(from, to)
  }

  for (const plan of plans) {
    const at = landed(plan)
    if (at !== null) await relink(env, at, plan.links.map(({ target, file }) => ({ target, file: movedPath(file, real) })), result)
  }
  return result
}

// ─── Move and Copy on the note of a moved asset ───────────────────────────────

/** Bring the file `found` to the document whose broken link `target` means it. The document's own new links
 *  are answered, for its editor to write; other documents' are written here. */
export async function bringAsset(
  env: DocMovesEnv,
  { doc, target, found, mode }: { doc: string; target: string; found: string; mode: 'move' | 'copy' }
): Promise<BroughtAsset> {
  const name = basename(found)
  const file = await locate(found)
  if (!file?.isFile) throw new Error(`${name} is no longer there`)
  const result: BroughtAsset = { relinks: {}, moved: null, docs: [], problems: [] }
  const own = (await linkedFiles(env, doc)).filter((link) => link.file === file.real)
  const others: { path: string; links: LinkedFile[] }[] = []
  if (mode === 'move') {
    if (file.symlink || !parseAssetName(name)) throw new Error(`${name} is not a file Pomade added, so it is not moved. Copy it instead.`)
    const docReal = await realOf(doc)
    const users = (await usersOf(env, [docReal], [file.real])).get(file.real)
    if (!users) throw new Error(`Pomade could not check which other documents use ${name}, so it was not moved. Copy it instead.`)
    for (const user of users.filter((u) => u !== docReal)) {
      const path = user && (await asShown(env, user))
      const texts = path === '' ? null : await textsOf(env, path)
      if (!texts?.every((text) => mentionsOnlyInImages(text, name))) {
        throw new Error(`${path === '' ? 'An unsaved document' : basename(path)} mentions ${name} in a way Pomade can’t update, so it was not moved. Copy it instead.`)
      }
      for (const unsaved of env.unsaved) {
        if (unsaved.live || (await realOf(unsaved.path)) !== user) continue
        throw new Error(`${basename(path)} has unsaved edits and shows ${name}, so it was not moved. Open and save it first, or copy the file instead.`)
      }
      others.push({ path, links: (await linkedFiles(env, path)).filter((link) => link.file === file.real) })
    }
  }

  let at: string | null = null
  for (const place of new Set(placesFor(dirOf(doc), pathOfTarget(target) ?? '', name, env.place))) {
    if ((await locate(place))?.real === file.real) at = place
    else if (await exists(place)) continue
    else {
      await (mode === 'move' ? moveNew : copyNew)(file.real, place)
      if (mode === 'move') {
        result.moved = { from: found, to: place }
        await env.noteMoved(found, place)
      }
      at = place
    }
    break
  }
  if (at === null) throw new Error(`There is another file named ${name} beside the document. Nothing was changed.`)

  const goal = await realOf(at)
  const mine = mode === 'move' ? own.map((link) => link.target) : []
  result.relinks = await relinksFor(env, doc, [target, ...mine].map((t) => ({ target: t, file: goal })))
  for (const { path, links } of others) {
    if (links.length > 0) await relink(env, path, links.map((link) => ({ target: link.target, file: goal })), result)
  }
  return result
}

// ─── Deleting ─────────────────────────────────────────────────────────────────

/** The assets that nothing uses once `paths`, documents and folders, are deleted, and that lie outside them.
 *  None when the look takes longer than `searchMs`: the delete waits for it. */
export async function ownAssets(env: DocMovesEnv, paths: readonly string[]): Promise<OwnAsset[]> {
  const check = deadline(env.searchMs)
  const docs = await docsAt(paths, check)
  const links: { links: LinkedFile[] }[] = []
  try {
    await each(docs, async (doc) => {
      check()
      links.push({ links: await linkedFiles(env, doc.path) })
    })
  } catch (err) {
    if (err instanceof SearchTimeout) return []
    throw err
  }
  const deleted = await Promise.all(paths.map(realOf))
  const files = assetsLeftBy(links, deleted)
  const reals = new Set(docs.map((doc) => doc.real))
  const users = await usersOf(env, [...reals], files, check)
  return files.filter((file) => usedOnlyBy(reals, users.get(file) ?? null)).map((path) => ({ path, kind: assetKind(path) }))
}

/** Delete the assets of the documents that were at `docs`, looking once more that nobody else uses them.
 *  Answers why each asset that is still there is. */
export async function trashAssets(env: DocMovesEnv, assets: readonly string[], docs: readonly string[]): Promise<string[]> {
  const kept: string[] = []
  const files: string[] = []
  for (const path of assets) {
    const file = await locate(path)
    if (file && (!file.isFile || file.symlink || !parseAssetName(basename(path)))) kept.push(`${basename(path)} is not a file Pomade added`)
    else if (file) files.push(file.real)
  }
  const folders = await Promise.all(docs.map(realOf))
  const users = await usersOf(env, folders, files)
  for (const file of files) {
    const others = users.get(file)?.filter((user) => !folders.some((f) => f === user || within(f, user) !== null))
    if (!others) kept.push(`${basename(file)}: Pomade could not check whether another document uses it`)
    else if (others.length > 0) kept.push(`${basename(file)} is used by ${basename(others[0]) || 'an unsaved document'}`)
    else {
      await env.trash(file).catch((err: unknown) => {
        kept.push(`${basename(file)}: ${messageOf(err)}`)
      })
    }
  }
  return kept
}
