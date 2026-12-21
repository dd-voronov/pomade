// Pomade — git-core: which branches a squash landed on main. A squash leaves no trace git can check
// (the branch's tip is not reachable from main), so whoever makes one — the Git panel or a
// `pomade-git` run, each its own process — records it in a file of the repository's common git
// directory, which its checkout and every worktree share: branch, the exact tip that was squashed,
// and the commit that landed it.
//
// A record only ever says "commit C holds exactly what tip T had". It counts as a landing while the
// branch still stands at T and C is still on main (git-core/branches.ts `landedOf` checks both), so a
// branch that moved, or a main rewritten since, makes it worthless rather than wrong. Records are
// written holding the repository's lock, into a new file renamed into place; a file that cannot be
// read or parsed says nothing landed.

import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { raw, readOk } from './rails'

/** The records' file, inside the common git directory. */
export const LANDINGS_FILE = 'pomade-landings.json'

export interface Landing {
  branch: string
  /** The branch's tip the squash took (full hash). */
  tip: string
  /** The commit on main that holds it (full hash). */
  commit: string
}

const isHash = (v: unknown): v is string => typeof v === 'string' && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(v)

async function fileOf(cwd: string): Promise<string | null> {
  const dir = (await readOk(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']))?.trim()
  return dir ? join(dir, LANDINGS_FILE) : null
}

async function readAll(file: string): Promise<Landing[]> {
  try {
    const list = JSON.parse(await fs.readFile(file, 'utf8')) as unknown
    if (!Array.isArray(list)) return []
    return (list as Partial<Landing>[])
      .filter((l): l is Landing => !!l && typeof l.branch === 'string' && isHash(l.tip) && isHash(l.commit))
      .map(({ branch, tip, commit }) => ({ branch, tip, commit }))
  } catch {
    return []
  }
}

async function writeAll(file: string, list: readonly Landing[]): Promise<void> {
  if (list.length === 0) {
    await fs.rm(file, { force: true })
    return
  }
  const tmp = `${file}.${randomBytes(4).toString('hex')}`
  await fs.writeFile(tmp, `${JSON.stringify(list, null, 2)}\n`)
  await fs.rename(tmp, file)
}

/** The record of `branch`'s last squash, or null. */
export async function readLanding(cwd: string, branch: string): Promise<Landing | null> {
  const file = await fileOf(cwd)
  return file ? ((await readAll(file)).find((l) => l.branch === branch) ?? null) : null
}

/** Keep `landing` as its branch's record; records of branches that are gone are dropped. */
export async function recordLanding(cwd: string, landing: Landing): Promise<void> {
  const file = await fileOf(cwd)
  if (!file) return
  const kept: Landing[] = []
  for (const l of await readAll(file)) {
    if (l.branch === landing.branch) continue
    if ((await raw(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${l.branch}`])).code === 0) kept.push(l)
  }
  await writeAll(file, [...kept, landing])
}

/** The branch is gone: so is its record. */
export async function forgetLanding(cwd: string, branch: string): Promise<void> {
  const file = await fileOf(cwd)
  if (!file) return
  const all = await readAll(file)
  const kept = all.filter((l) => l.branch !== branch)
  if (kept.length < all.length) await writeAll(file, kept)
}
