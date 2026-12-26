// Pomade — installing a hosted app's build (docs/HOST-API.md §2 "Installed apps"). Shared by the
// main process (bundled apps, `bundled-apps.ts`) and `bin/pomade` (src/cli), which runs this file
// under Node's type stripping: erasable TypeScript, node: built-ins only, no Electron, no relative
// imports.
//
// Layout: every install is a fresh build folder `<userData>/apps/.builds/<id>-<stamp>/`, and
// `<userData>/apps/<id>` is a symlink to the current one, swapped atomically. A process started
// from a build — an app's keeper, a backend left running by an update — resolves its files (node-pty
// and its `spawn-helper` among them) inside that build folder, so an update never pulls them from
// under it. A build that is no longer current is a retired build: it is deleted once no process has
// a file, a mapped library or its working directory in it (`collectRetiredBuilds`).
//
// Held builds: a running Pomade keeps an app that asks for it (`backend.update: "next-start"`) on the
// build it runs, whatever the link points at by then. It holds that build by keeping the build's
// manifest open (`holdBuild`): every process sees the hold through `lsof`, the collector and
// `pomade apps install` (`heldBuild`) alike, and it ends with the Pomade that took it, however that ends.
//
// Removals: `pomade apps remove` records the removed version in `<userData>/app-removals.json`, so
// a bundled app the user removed is not put back by the Pomade release that carries the same build
// (`bundled-apps-core.ts`). Installing the app again by hand clears the record.
//
// Disabled apps: `<userData>/app-disabled.json` names them. The mark belongs to the app's id, not to a
// build, so an update leaves it; it goes when the app is enabled or its last copy is removed.

import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, openSync, promises as fs, type Stats } from 'node:fs'
import { join } from 'node:path'

/** Installed apps live in `<userData>/<APPS>/<id>`. */
const APPS = 'apps'
/** The build folders, inside the apps folder (a dot-name: discovery skips it). */
export const BUILDS_DIR = '.builds'
/** A staging folder younger than this may belong to an install under way: never collected. */
const STAGING_GRACE_MS = 10 * 60 * 1000
/** The file of a build that is open while a Pomade holds the build. */
const HOLD_FILE = 'manifest.json'
/** Removed apps and the version each had: `{ "<id>": "<version>" }`. */
export const APP_REMOVALS_FILE = 'app-removals.json'
/** The apps the user disabled: `{ "disabled": ["<id>", …] }`. */
export const APP_DISABLED_FILE = 'app-disabled.json'

function appsDir(userData: string): string {
  return join(userData, APPS)
}

function stamp(): string {
  return `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
}

async function lstatOrNull(path: string): Promise<Stats | null> {
  try {
    return await fs.lstat(path)
  } catch {
    return null
  }
}

/** Whether a read error means "not there": the path is missing (ENOENT) or a part of it is not a
 *  folder (ENOTDIR). Any other error (EACCES, EMFILE, EIO, …) means unreadable — never absent: a
 *  caller that took it for "no apps" would stop what every app runs. */
export function isAbsent(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/** The text of `path`; null when it is absent (`isAbsent`). Rejects when it is unreadable. */
export async function readOrAbsent(path: string): Promise<string | null> {
  try {
    return await fs.readFile(path, 'utf8')
  } catch (err) {
    if (isAbsent(err)) return null
    throw err
  }
}

/** The installed app ids: the entries of the apps folder that are (or point to) a folder. No apps
 *  folder: none. Rejects when the folder or an entry cannot be read — unreadable is not absent. */
export async function installedIds(userData: string): Promise<string[]> {
  let names: string[]
  try {
    names = (await fs.readdir(appsDir(userData))).filter((n) => !n.startsWith('.'))
  } catch (err) {
    if (isAbsent(err)) return []
    throw err
  }
  const out: string[] = []
  for (const name of names) {
    try {
      if ((await fs.stat(join(appsDir(userData), name))).isDirectory()) out.push(name)
    } catch (err) {
      // A dangling link is no install; anything else may well be one.
      if (!isAbsent(err)) throw err
    }
  }
  return out.sort()
}

/** Install `folder` (a validated build of app `id`) as the current build. `replaced`: an earlier
 *  install was there. The earlier build stays on disk as a retired build. */
export async function installBuild(userData: string, id: string, folder: string): Promise<{ replaced: boolean; dest: string }> {
  const apps = appsDir(userData)
  const builds = join(apps, BUILDS_DIR)
  await fs.mkdir(builds, { recursive: true })
  const name = `${id}-${stamp()}`
  const staging = join(builds, `.staging-${name}`)
  await fs.cp(folder, staging, { recursive: true, dereference: true })
  await fs.rename(staging, join(builds, name))
  const dest = join(apps, id)
  const before = await lstatOrNull(dest)
  // An install from before this layout is a real folder: it becomes a retired build first.
  if (before && !before.isSymbolicLink()) await fs.rename(dest, join(builds, `${id}-${stamp()}`))
  const link = join(apps, `.link-${name}`)
  await fs.symlink(join(BUILDS_DIR, name), link)
  await fs.rename(link, dest)
  return { replaced: before !== null, dest }
}

/** Remove the installed app `id`; false when it is not installed. Its build becomes retired. */
export async function removeInstalled(userData: string, id: string): Promise<boolean> {
  const dest = join(appsDir(userData), id)
  const st = await lstatOrNull(dest)
  if (!st) return false
  if (st.isSymbolicLink()) await fs.unlink(dest)
  else if (st.isDirectory()) {
    await fs.mkdir(join(appsDir(userData), BUILDS_DIR), { recursive: true })
    await fs.rename(dest, join(appsDir(userData), BUILDS_DIR, `${id}-${stamp()}`))
  } else return false
  return true
}

/** The build folder `<userData>/apps/<id>` links to; null when it is not a link to one. */
export async function linkedBuild(userData: string, id: string): Promise<string | null> {
  const dest = join(appsDir(userData), id)
  return (await lstatOrNull(dest))?.isSymbolicLink() ? join(appsDir(userData), await fs.readlink(dest)) : null
}

/** Hold the build folder `build` for as long as this process lives or until the returned function
 *  is called. Throws when the build is gone. */
export function holdBuild(build: string): () => void {
  const fd = openSync(join(build, HOLD_FILE), 'r')
  return () => closeSync(fd)
}

/** The build of app `id` that a running Pomade holds, `open` being the open paths; null when none. */
export async function heldBuild(userData: string, id: string, open: readonly string[]): Promise<string | null> {
  const builds = join(appsDir(userData), BUILDS_DIR)
  const real = await fs.realpath(builds).catch(() => builds)
  const paths = new Set(open)
  for (const name of await fs.readdir(builds).catch(() => [] as string[])) {
    if (!name.startsWith(`${id}-`)) continue
    if (![real, builds].some((root) => paths.has(join(root, name, HOLD_FILE)))) continue
    // The name alone does not tell the app `a` from an app `a-b`.
    try {
      const manifest = JSON.parse(await fs.readFile(join(builds, name, HOLD_FILE), 'utf8')) as { id?: unknown }
      if (manifest.id === id) return join(builds, name)
    } catch {
      /* gone meanwhile: held no more */
    }
  }
  return null
}

/** Every path some process has open — files, mapped libraries, working directories (`lsof`).
 *  Rejects when `lsof` tells nothing: that is no proof that nothing is open. */
export function openPaths(): Promise<string[]> {
  return new Promise((done, fail) => {
    execFile('/usr/sbin/lsof', ['-n', '-P', '-w', '-F', 'n'], { maxBuffer: 256 * 1024 * 1024 }, (err, stdout) => {
      // lsof exits 1 when some process could not be read; what it printed still holds.
      const paths = String(stdout ?? '').split('\n').filter((l) => l.startsWith('n/')).map((l) => l.slice(1))
      if (paths.length > 0) done(paths)
      else fail(err ?? new Error('lsof listed no open file'))
    })
  })
}

/** Delete the retired builds no process uses; returns the names deleted. `inUse` lists the open
 *  paths (default: `lsof`); when it cannot be read nothing is deleted. */
export async function collectRetiredBuilds(userData: string, inUse: () => Promise<string[]> = openPaths): Promise<string[]> {
  const apps = appsDir(userData)
  const builds = join(apps, BUILDS_DIR)
  let names: string[]
  try {
    names = await fs.readdir(builds)
  } catch {
    return []
  }
  const current = new Set<string>()
  for (const id of await fs.readdir(apps).catch(() => [] as string[])) {
    if (id.startsWith('.')) continue
    try {
      current.add((await fs.readlink(join(apps, id))).split('/').pop() ?? '')
    } catch {
      /* not a link */
    }
  }
  // Leftovers of an install that never finished are retired too, once surely abandoned.
  const retired: string[] = []
  for (const n of names) {
    if (current.has(n)) continue
    if (n.startsWith('.staging-')) {
      const st = await lstatOrNull(join(builds, n))
      if (!st || Date.now() - st.mtimeMs < STAGING_GRACE_MS) continue
    }
    retired.push(n)
  }
  if (retired.length === 0) return []
  const real = await fs.realpath(builds)
  let open: string[]
  try {
    open = await inUse()
  } catch {
    return []
  }
  const used = new Set<string>()
  for (const p of open) {
    for (const root of [real, builds]) {
      if (p.startsWith(`${root}/`)) used.add(p.slice(root.length + 1).split('/')[0])
    }
  }
  const deleted: string[] = []
  for (const name of retired) {
    if (used.has(name)) continue
    await fs.rm(join(builds, name), { recursive: true, force: true })
    deleted.push(name)
  }
  return deleted
}

// ─── Removals ────────────────────────────────────────────────────────────────

export async function readRemovals(userData: string): Promise<Record<string, string>> {
  try {
    const value = JSON.parse(await fs.readFile(join(userData, APP_REMOVALS_FILE), 'utf8')) as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string'))
  } catch {
    return {}
  }
}

async function writeRemovals(userData: string, removals: Record<string, string>): Promise<void> {
  await fs.mkdir(userData, { recursive: true })
  const file = join(userData, APP_REMOVALS_FILE)
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(removals, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, file)
}

/** Record that the user removed `id` at `version`. */
export async function recordRemoval(userData: string, id: string, version: string): Promise<void> {
  await writeRemovals(userData, { ...(await readRemovals(userData)), [id]: version })
}

/** Forget a removal (the app was installed again). */
export async function clearRemoval(userData: string, id: string): Promise<void> {
  const removals = await readRemovals(userData)
  if (!(id in removals)) return
  delete removals[id]
  await writeRemovals(userData, removals)
}

// ─── Disabled apps ───────────────────────────────────────────────────────────

/** `app-disabled.json` is there and does not tell which apps are disabled. */
export class DisabledAppsUnreadable extends Error {}

/** The apps the user disabled; none when there is no file. Rejects with `DisabledAppsUnreadable` when
 *  the file cannot be read or holds anything else: "nothing is disabled" would start what the user stopped. */
export async function readDisabledApps(userData: string): Promise<Set<string>> {
  const file = join(userData, APP_DISABLED_FILE)
  let why = 'it does not hold { "disabled": [app ids] }'
  try {
    const text = await readOrAbsent(file)
    if (text === null) return new Set()
    const ids = (JSON.parse(text) as { disabled?: unknown } | null)?.disabled
    if (Array.isArray(ids) && ids.every((id): id is string => typeof id === 'string')) return new Set(ids)
  } catch (err) {
    why = (err as Error).message
  }
  throw new DisabledAppsUnreadable(`Cannot tell which apps are disabled from ${file}: ${why}`)
}

/** Mark app `id` disabled, or take the mark away. Rejects, changing nothing, when the file is unreadable. */
export async function markDisabled(userData: string, id: string, disabled: boolean): Promise<void> {
  const ids = await readDisabledApps(userData)
  if (ids.has(id) === disabled) return
  if (disabled) ids.add(id)
  else ids.delete(id)
  const file = join(userData, APP_DISABLED_FILE)
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify({ disabled: [...ids].sort() }, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, file)
}
