// Pomade — E-060: assets, the files a markdown document links to: what a saved asset is called, how that
// name is recognised again, and how a link to it is written. Main saves the files (`main/asset-files.ts`);
// the editor writes the links (`editor/useAssetInsert.ts`).
//
// An asset Pomade saved is called `<own>-<YYYY-MM-DD-HHMMSS>[-<n>]<.ext>`. `<own>` is the document's id for
// a pasted picture, the file's own name for any other file. The time makes the name unique in the workspace,
// so an asset is found again by its name alone; `-2`, `-3`… part the names of one second.

/** Where a document's new assets are saved: in the document's folder, in the `assets` folder there, or in one
 *  folder for every document. */
export type AssetsPlace = 'document' | 'subfolder' | 'folder'

/** The folder of `subfolder`. */
export const ASSETS_SUBFOLDER = 'assets'

/** One file to add to a document: a file on disk, or the bytes of one that is on none. `inPlace`: the file is
 *  linked where it is, wherever that is. `pasted`: a picture from the clipboard, which has no name of its own. */
export type AssetSource = { path: string; inPlace?: boolean } | { bytes: ArrayBuffer; name: string; pasted: boolean }

/** What a document links to: the file's name, and its path from the document's folder (or an absolute path). */
export interface AssetLink {
  name: string
  path: string
}

export interface AssetName {
  own: string
  /** `YYYY-MM-DD-HHMMSS`, local time. */
  stamp: string
  /** 1, or the number that parts the names of one second. */
  n: number
  /** With its dot; '' for none. */
  ext: string
}

// ─── Names ────────────────────────────────────────────────────────────────────

/** Keeps a name with its time, number and extension well under a file system's 255 bytes. */
const OWN_MAX_BYTES = 150

/** At least one letter, so `v1.5` has no extension. */
const EXT = String.raw`\.(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{1,16}`
const EXT_RE = new RegExp(`${EXT}$`)
const NAME_RE = new RegExp(String.raw`^(.+)-(\d{4}-\d{2}-\d{2}-\d{6})(?:-([2-9]|[1-9]\d+))?(${EXT})?$`, 'u')

/** A file's name and its extension; a name that starts with its only dot has none. */
export function splitAssetExt(name: string): { stem: string; ext: string } {
  const at = name.search(EXT_RE)
  return at > 0 ? { stem: name.slice(0, at), ext: name.slice(at) } : { stem: name, ext: '' }
}

/** `text` as the first part of an asset's name: nothing in it needs encoding in a link or is refused by a file
 *  system, and it starts and ends with neither a dot nor a dash. `file` when nothing is left. */
export function assetOwnName(text: string): string {
  const trim = (s: string): string => s.replace(/^[-.]+|[-.]+$/gu, '')
  const safe = trim(
    text
      .normalize('NFC')
      .replace(/[\s/\\:]+/gu, '-')
      .replace(/[\p{C}*?"<>|#%&()[\]`]/gu, '')
      .replace(/-{2,}/g, '-')
  )
  let own = ''
  let bytes = 0
  for (const char of safe) {
    bytes += new TextEncoder().encode(char).length
    if (bytes > OWN_MAX_BYTES) break
    own += char
  }
  return trim(own) || 'file'
}

const two = (n: number): string => String(n).padStart(2, '0')

export function assetStamp(at: Date): string {
  const day = `${String(at.getFullYear()).padStart(4, '0')}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
  return `${day}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`
}

export function assetFileName({ own, stamp, n, ext }: AssetName): string {
  return `${own}-${stamp}${n > 1 ? `-${n}` : ''}${ext}`
}

function isStamp(stamp: string): boolean {
  const [year, month, day, time] = stamp.split('-')
  const parts = [time.slice(0, 2), time.slice(2, 4), time.slice(4, 6)].map(Number)
  if (parts[0] > 23 || parts[1] > 59 || parts[2] > 59) return false
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  return date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day)
}

/** The parts of a file name Pomade gave an asset, or null for any other name. A name of the same form that
 *  somebody else gave reads as an asset's too. */
export function parseAssetName(name: string): AssetName | null {
  const m = NAME_RE.exec(name)
  if (!m || !isStamp(m[2]) || assetOwnName(m[1]) !== m[1]) return null
  return { own: m[1], stamp: m[2], n: m[3] ? Number(m[3]) : 1, ext: m[4] ?? '' }
}

// ─── Links ────────────────────────────────────────────────────────────────────

/** `path` as a markdown link's destination. Only what would end the destination, or be read as something
 *  else, is encoded, so a name in any language stays readable; `normalizeHref` (editor-links.ts) gives `path`
 *  back. */
export function encodeLinkPath(path: string): string {
  return path.replace(/[\s\p{Cc}%()<>[\]\\?#&"`|:]/gu, (c) =>
    c.charCodeAt(0) < 0x80 ? `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : encodeURIComponent(c)
  )
}

/** `name` as the text between the brackets of a link or an image. */
export function linkLabel(name: string): string {
  return name.replace(/\s+/gu, ' ').replace(/[\\[\]`<]/g, '\\$&')
}

export function assetMarkdown({ name, path }: AssetLink): string {
  return `![${linkLabel(name)}](${encodeLinkPath(path)})`
}

/** The path a document in `docDir` links `target` by, both absolute: relative, or absolute when the two share
 *  nothing but `/`, as with a folder on another volume. */
export function linkPathFrom(docDir: string, target: string): string {
  const from = docDir.split('/').filter(Boolean)
  const to = target.split('/').filter(Boolean)
  let same = 0
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++
  if (same === 0) return target
  return [...from.slice(same).map(() => '..'), ...to.slice(same)].join('/')
}

/** The links as they are written into a document: one to a line. */
export function assetsMarkdown(links: readonly AssetLink[]): string {
  return links.map(assetMarkdown).join('\n')
}

// ─── What a paste or a drop brings ────────────────────────────────────────────

/** A file of a paste or a drop. `path`: where it is on disk, '' when it is on none. */
export interface OfferedFile {
  path: string
  type: string
}

/**
 * Whether a paste brings files to save, or text to paste. A file on disk was copied in Finder, which puts its
 * name on the clipboard as text too: always a file. A picture that is on no disk counts only when it came
 * alone: a browser, a spreadsheet or a word processor adds one to the text it copies.
 */
export function pastesAssets(files: readonly OfferedFile[], hasText: boolean): boolean {
  if (files.length === 0) return false
  return files.some((f) => f.path !== '') || !hasText
}
