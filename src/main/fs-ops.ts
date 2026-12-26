// Pomade — filesystem mutation cores: collision-safe copy / move / duplicate (files and
// directories), the outside-workspace WRITE doors, and symlink-target resolution. Moves and copies take
// absolute paths, guarded by the caller, so inside and outside the workspace they are the same.

import { promises as fs } from 'node:fs'
import { join, resolve, relative, isAbsolute, sep, dirname, basename } from 'node:path'
import { shell } from 'electron'

import type { LinkTarget } from '@shared/types'

import { requireAbs, splitName } from './fs-shared'

export async function copyRecursive(srcAbs: string, destAbs: string): Promise<void> {
  const stat = await fs.stat(srcAbs)
  if (stat.isDirectory()) {
    await fs.mkdir(destAbs, { recursive: true })
    const entries = await fs.readdir(srcAbs, { withFileTypes: true })
    for (const entry of entries) {
      await copyRecursive(join(srcAbs, entry.name), join(destAbs, entry.name))
    }
  } else {
    await fs.mkdir(destAbs.slice(0, destAbs.lastIndexOf(sep)), { recursive: true })
    await fs.copyFile(srcAbs, destAbs)
  }
}

/** First non-existing "<stem> copy<ext>", "<stem> copy 2<ext>", … in `destDirAbs`. When
 *  `keepOriginalFirst`, try the plain "<stem><ext>" before adding the " copy" suffix
 *  (copy-to another folder keeps the name unless it collides; duplicate always suffixes). */
async function freeName(
  destDirAbs: string,
  stem: string,
  ext: string,
  keepOriginalFirst: boolean
): Promise<string> {
  const exists = async (candidate: string): Promise<boolean> => {
    try {
      await fs.access(join(destDirAbs, candidate))
      return true
    } catch {
      return false
    }
  }
  if (keepOriginalFirst) {
    const plain = `${stem}${ext}`
    if (!(await exists(plain))) return plain
  }
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? `${stem} copy${ext}` : `${stem} copy ${i}${ext}`
    if (!(await exists(candidate))) return candidate
  }
}

/** Copy the FILE at the absolute `srcAbs` next to itself as "<stem> copy<ext>", collision-safe. Returns the
 *  copy's absolute path. */
export async function duplicateFile(srcAbs: string): Promise<string> {
  const st = await fs.stat(srcAbs)
  if (!st.isFile()) throw new Error('Only files can be copied here')
  const { stem, ext } = splitName(basename(srcAbs))
  const destAbs = join(dirname(srcAbs), await freeName(dirname(srcAbs), stem, ext, false))
  await fs.copyFile(srcAbs, destAbs)
  return destAbs
}

// ─── E-012: file-manager move / copy (files + directories) ─────────────────────
/** True when `destAbs` is `srcAbs` itself or lives inside it — moving/copying a directory
 *  into its own subtree, which would be nonsensical (and, for move, destructive). */
function isSelfOrDescendant(srcAbs: string, destAbs: string): boolean {
  return destAbs === srcAbs || destAbs.startsWith(srcAbs + sep)
}

/** Move a file OR directory between ABSOLUTE paths. Returns the final path; a move to the same path does
 *  nothing.
 *  E-016 — `onCollision` decides an existing destination: undefined ⇒ refuse; 'rename' ⇒ pick a
 *  collision-safe " copy" name (reuses freeName) and move there; 'overwrite' ⇒ replace a destination FILE
 *  with a source FILE (old file → OS trash for recoverability), refusing when either side is a directory. */
export async function moveEntry(
  srcAbs: string,
  destAbsIn: string,
  onCollision?: 'rename' | 'overwrite'
): Promise<string> {
  let destAbs = destAbsIn
  if (destAbs === srcAbs) return destAbs // no-op
  if (isSelfOrDescendant(srcAbs, destAbs)) {
    throw new Error('Cannot move a folder into itself')
  }
  const collides = await fs
    .access(destAbs)
    .then(() => true)
    .catch(() => false)
  if (collides) {
    if (onCollision === 'rename') {
      const destDirAbs = dirname(destAbs)
      const name = basename(destAbs)
      const srcStat = await fs.stat(srcAbs)
      const { stem, ext } = srcStat.isDirectory() ? { stem: name, ext: '' } : splitName(name)
      // keepOriginalFirst: false — always suffix " copy" (the plain name is what collided).
      const finalName = await freeName(destDirAbs, stem, ext, false)
      destAbs = join(destDirAbs, finalName)
    } else if (onCollision === 'overwrite') {
      const [srcStat, destStat] = await Promise.all([fs.stat(srcAbs), fs.stat(destAbs)])
      if (srcStat.isDirectory() || destStat.isDirectory()) {
        throw new Error('Cannot overwrite a folder')
      }
      // Recoverable replace: the displaced file goes to the OS trash, never rm (the user's vault).
      await shell.trashItem(destAbs)
    } else {
      throw new Error(`A file named "${basename(destAbs)}" already exists`)
    }
  }
  await fs.mkdir(destAbs.slice(0, destAbs.lastIndexOf(sep)), { recursive: true })
  await fs.rename(srcAbs, destAbs)
  return destAbs
}

/** Copy a file OR directory (recursive) between ABSOLUTE paths, collision-safe: if the destination exists
 *  the copy is renamed "<stem> copy<ext>" / "<stem> copy N<ext>" (a directory's whole name is the stem).
 *  Guarded against copying a directory into its own subtree. Returns the copy's path. */
export async function copyEntry(srcAbs: string, destAbs: string): Promise<string> {
  const st = await fs.stat(srcAbs)
  const destDirAbs = dirname(destAbs)
  if (st.isDirectory() && isSelfOrDescendant(srcAbs, destDirAbs)) {
    throw new Error('Cannot copy a folder into itself')
  }
  await fs.mkdir(destDirAbs, { recursive: true })
  const name = basename(destAbs)
  const { stem, ext } = st.isDirectory() ? { stem: name, ext: '' } : splitName(name)
  const finalName = await freeName(destDirAbs, stem, ext, true)
  const finalAbs = join(destDirAbs, finalName)
  await copyRecursive(srcAbs, finalAbs)
  return finalAbs
}

// ─── T-133 (E-026): the outside-workspace WRITE doors ─────────────────────────
// Create, duplicate and delete inside a mounted folder outside the workspace. Each takes an ABSOLUTE path via
// requireAbs: a relative one can never pass through them around the escape-refusing `abs()` guard, which
// stays in force for every in-workspace call. The renderer routes an absolute-path node here (matching T-102 —
// no main-side mount allowlist).
export async function createFileOutside(absPath: string): Promise<void> {
  const target = requireAbs(absPath)
  await fs.mkdir(dirname(target), { recursive: true })
  const handle = await fs.open(target, 'wx') // 'wx' — refuse to clobber an existing file
  await handle.close()
}

export async function createDirOutside(absPath: string): Promise<void> {
  await fs.mkdir(requireAbs(absPath), { recursive: true })
}

/** Duplicate the FILE at `absPath` next to itself as "<name> copy<ext>" (collision-safe). Returns
 *  the new ABSOLUTE path. Files only, mirroring the in-workspace `duplicate`. */
export function duplicateOutside(absPath: string): Promise<string> {
  return duplicateFile(requireAbs(absPath))
}

/** Send the entry at `absPath` to the OS trash (recoverable — never rm, matching `trash`). */
export async function trashOutside(absPath: string): Promise<void> {
  await shell.trashItem(requireAbs(absPath))
}

// ─── E-012 (final): resolve a symlink's target ────────────────────────────────
/** Resolve the symbolic link at the ABSOLUTE `linkAbs` to its FINAL target (chained links
 *  resolved once, via realpath). The link itself may sit inside the workspace or under an outside
 *  mount — callers guard the path (`abs()` / `requireAbs()`). A broken link (realpath throws)
 *  falls back to the raw readlink text resolved against the link's own directory. `targetRel` is
 *  workspace-relative when the target lives inside the workspace `root`, else null. */
export async function resolveLinkTarget(root: string, linkAbs: string): Promise<LinkTarget> {
  // Canonicalize the root so the inside/outside test survives OS-level path aliasing — on macOS
  // realpath resolves /var → /private/var, so a raw `relative(root, realpath(...))` would wrongly
  // read every in-workspace target as "outside". Comparing two canonical paths avoids that.
  const canonRoot = await fs.realpath(root)
  let targetAbs: string
  let exists: boolean
  try {
    // realpath follows the whole chain to the final on-disk target; fails on a broken link.
    targetAbs = await fs.realpath(linkAbs)
    exists = true
  } catch {
    // Broken link: realpath can't resolve it, so resolve the raw link text ourselves. A
    // relative link is resolved against the LINK's own (canonicalized) directory — POSIX symlink
    // semantics — keeping it comparable to canonRoot even though the target itself is missing.
    const linkText = await fs.readlink(linkAbs)
    const canonDir = await fs.realpath(dirname(linkAbs))
    targetAbs = isAbsolute(linkText) ? linkText : resolve(canonDir, linkText)
    exists = false
  }
  const rp = relative(canonRoot, targetAbs)
  const inside = !rp.startsWith('..') && !isAbsolute(rp)
  return { targetAbs, targetRel: inside ? rp.split(sep).join('/') : null, exists }
}
