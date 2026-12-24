// Pomade — E-060: saves the files pasted or dropped into a markdown document (`shared/assets.ts` has their
// names and links). All of a call's files are saved, or none: a failure takes back what it had saved, so no
// file is left without a link. Paths come in absolute; the callers guard them (`fs-service.ts`).

import { constants, promises as fs } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'

import {
  ASSETS_SUBFOLDER,
  assetFileName,
  assetOwnName,
  assetStamp,
  splitAssetExt,
  type AssetLink,
  type AssetSource,
  type AssetsPlace
} from '@shared/assets'

export interface SaveAssetsRequest {
  /** The workspace root. */
  root: string
  /** The document's absolute path. */
  doc: string
  /** What a pasted picture is named after: the document's id, else its file name. */
  docName: string
  place: AssetsPlace
  /** The absolute folder of the place `folder`; null when none is chosen. */
  folder: string | null
  sources: readonly AssetSource[]
  at: Date
}

function isInside(folder: string, path: string): boolean {
  const r = relative(folder, path)
  return r !== '' && r !== '..' && !r.startsWith('../') && !isAbsolute(r)
}

const real = (path: string): Promise<string> => fs.realpath(path).catch(() => path)

/** Where `path` is under one of `folders`, spelled from that folder, or null. */
async function under(folders: readonly string[], path: string): Promise<string | null> {
  if (folders.some((f) => isInside(f, path))) return path
  const realPath = await real(path)
  for (const folder of folders) {
    const realFolder = await real(folder)
    if (isInside(realFolder, realPath)) return join(folder, relative(realFolder, realPath))
  }
  return null
}

/** The path a document in `docDir` links `target` by: relative, or absolute when the two share nothing but
 *  `/`, as with a folder on another volume. */
export function linkPathFrom(docDir: string, target: string): string {
  return docDir.split('/')[1] === target.split('/')[1] ? relative(docDir, target) : target
}

/** The folder new assets go to, there and writable. */
async function readyFolder({ doc, place, folder }: SaveAssetsRequest): Promise<string> {
  const dir = place === 'folder' ? folder : dirname(doc)
  if (dir === null) throw new Error('No folder for assets is chosen. Choose one in Settings ▸ General ▸ Editor.')
  const st = await fs.stat(dir).catch(() => null)
  if (!st?.isDirectory()) {
    throw new Error(
      place === 'folder'
        ? `The folder for assets is missing: ${dir}. Choose another in Settings ▸ General ▸ Editor.`
        : `The document's folder is missing: ${dir}`
    )
  }
  const into = place === 'subfolder' ? join(dir, ASSETS_SUBFOLDER) : dir
  try {
    if (place === 'subfolder') await fs.mkdir(into, { recursive: true })
    await fs.access(into, constants.W_OK | constants.X_OK)
  } catch {
    throw new Error(`Pomade cannot save files in ${into}`)
  }
  return into
}

/** Create the first free name for the asset and fill it; an existing file is never written to. */
async function saveNew(dir: string, own: string, ext: string, at: Date, fill: (path: string) => Promise<void>): Promise<string> {
  for (let n = 1; ; n++) {
    const path = join(dir, assetFileName({ own, stamp: assetStamp(at), n, ext }))
    try {
      await (await fs.open(path, 'wx')).close()
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw err
    }
    try {
      await fill(path)
    } catch (err) {
      await fs.rm(path, { force: true }).catch(() => undefined)
      throw err
    }
    return path
  }
}

/** Save `sources` for a document and answer the links to them, in their order. A file that is already in the
 *  workspace, or under the folder the assets go to, is linked where it is. */
export async function saveAssets(req: SaveAssetsRequest): Promise<AssetLink[]> {
  const { root, doc, docName, sources, at } = req
  for (const s of sources) {
    if (!('path' in s)) continue
    const st = await fs.stat(s.path).catch(() => null)
    if (!st) throw new Error(`${basename(s.path)} is no longer there`)
    if (st.isDirectory()) throw new Error(`${basename(s.path)} is a folder. Only files can be added to a document.`)
    if (!st.isFile()) throw new Error(`${basename(s.path)} is not a file`)
  }
  const docDir = dirname(doc)
  const link = (path: string): AssetLink => ({ name: basename(path), path: linkPathFrom(docDir, path) })
  const homes = [root, docDir, ...(req.place === 'folder' && req.folder !== null ? [req.folder] : [])]
  const saved: string[] = []
  const links: AssetLink[] = []
  let dir: string | null = null
  try {
    for (const s of sources) {
      const there = 'path' in s ? await under(homes, s.path) : null
      if (there !== null) {
        links.push(link(there))
        continue
      }
      dir ??= await readyFolder(req)
      const { stem, ext } = splitAssetExt('path' in s ? basename(s.path) : s.name)
      const own = assetOwnName('pasted' in s && s.pasted ? docName : stem)
      const path = await saveNew(dir, own, ext, at, (to) =>
        'path' in s ? fs.copyFile(s.path, to) : fs.writeFile(to, new Uint8Array(s.bytes))
      )
      saved.push(path)
      links.push(link(path))
    }
  } catch (err) {
    await Promise.all(saved.map((path) => fs.rm(path, { force: true }).catch(() => undefined)))
    throw err
  }
  return links
}
