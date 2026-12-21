// Pomade — E-039: Discard changes (main process), dispatched by git-ops.ts, which holds the repo lock.
// The rule is that nothing is lost: a file goes only once what it holds is safely kept.
//
//   1. Plan: per file, what its discard does and how its content is kept — as a draft (UTF-8 text up to
//      DISCARD_MAX_BYTES; recovery-store.ts) or, for any other file and every raster picture, as a byte-exact
//      copy (discarded-copies.ts), within the bounds of one file, one discard and the space. A file that cannot
//      be kept stays, and the preview says why.
//   2. Keep everything, or discard nothing. Both stores resolve only once the content is on the disk and
//      checked.
//   3. Read every file again: when one is not what was kept (an agent writing right now), the kept copies are
//      dropped and nothing is discarded.
//   4. Discard. Each file is compared with its planned state once more in the call before it goes; one that
//      another program wrote in that moment stays, and the result names it.
//
// A file's state is its identity, size, permissions and modified time. The preview's token holds them, so a
// file written after the preview turns the run down.

import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { constants, createReadStream, lstatSync, openSync, promises as fsp, rmSync, type BigIntStats } from 'node:fs'
import { join } from 'node:path'
import type { Readable } from 'node:stream'

import {
  DISCARD_COPY_MAX_BYTES,
  DISCARD_MAX_BYTES,
  DISCARD_MAX_FILES,
  DISCARD_TOTAL_MAX_BYTES,
  GIT_LOCAL_TIMEOUT_MS,
  discardDoneMessage,
  type DiscardItem,
  type DiscardPreview,
  type DiscardSkip,
  type DiscardSkipReason,
  type GitBlock,
  type GitFailure,
  type GitOpResult,
  type GitOpRun
} from '@shared/git-ops'
import { isWithin, joinRel, type RepoState } from '@shared/git-state'
import { isRasterPath, PICTURE_VERSION_MAX_BYTES } from '@shared/pictures'
import type { DraftPut } from '@shared/recovery'

import { dropCopies, hashFile, keepCopies, SourceChangedError, spaceLeft, type CopySource } from './discarded-copies'
import { CHANGED, StepFailure, inProgress, inProgressBlock, inRepo, opsEnv, pathspecs, raw, rawBytes, readOk, repoToken, step } from './git-run'
import { gitState } from './git-state'
import { dropDiscardedFiles, keepDiscardedFiles } from './recovery-store'

/** One content to keep: a file on disk, or (`oid`) its staged version. */
interface Held {
  /** Repo-relative. */
  p: string
  as: 'text' | 'copy'
  size: number
  mode: number
  oid?: string
}

interface DiscardPlan {
  items: DiscardItem[]
  skipped: DiscardSkip[]
  held: Held[]
  /** Every path the discard removes or replaces → its state on disk (`GONE`: no file). */
  states: Map<string, string>
  /** `git rm --cached` + delete from disk. */
  remove: string[]
  /** `git restore --source=HEAD --staged --worktree`. */
  restore: string[]
  /** Folders (repo-relative) emptied by removing their untracked files. */
  folders: string[]
  blocked: GitBlock | null
}

const GONE = 'gone'
const LFS_POINTER = 'version https://git-lfs.github.com/spec/'
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const baseName = (p: string): string => p.slice(p.lastIndexOf('/') + 1)

function statNow(path: string): BigIntStats | null {
  try {
    return lstatSync(path, { bigint: true })
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw err
  }
}

const stateOf = (st: BigIntStats | null): string => (st ? [st.dev, st.ino, st.mode, st.size, st.mtimeNs].join(':') : GONE)

/** Text exactly representable as UTF-8, within a draft's bound. */
function isDraftText(bytes: Buffer): boolean {
  return bytes.length <= DISCARD_MAX_BYTES && !bytes.includes(0) && Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes)
}

type Inspected = { state: string; held: Held | null } | { skip: DiscardSkipReason }

/** The file at `p`, and how its content is kept; `held` null: nothing is there. */
async function inspectFile(cwd: string, p: string): Promise<Inspected> {
  const path = join(cwd, p)
  const st = statNow(path)
  const state = stateOf(st)
  if (!st) return { state, held: null }
  if (st.isSymbolicLink()) return { skip: 'link' }
  if (!st.isFile()) return { skip: 'folder' }
  const size = Number(st.size)
  if (size > DISCARD_COPY_MAX_BYTES) return { skip: 'too-big' }
  if (!(await fsp.access(path, constants.R_OK).then(() => true, () => false))) return { skip: 'unreadable' }
  const text = !isRasterPath(p) && size <= DISCARD_MAX_BYTES && isDraftText(await fsp.readFile(path))
  return { state, held: { p, as: text ? 'text' : 'copy', size, mode: Number(st.mode) & 0o777 } }
}

/** A path's stage-0 entry in the index, with its blob's size (NaN: git could not tell it). */
type Staged = { mode: string; oid: string; size: number }

/** The index in one read: every path it holds (any stage), and each stage-0 entry. */
async function readIndex(cwd: string): Promise<{ tracked: Set<string>; entries: Map<string, { mode: string; oid: string }> }> {
  const tracked = new Set<string>()
  const entries = new Map<string, { mode: string; oid: string }>()
  for (const line of ((await readOk(cwd, ['ls-files', '-s', '-z'])) ?? '').split('\0')) {
    const m = /^(\d+) ([0-9a-f]+) (\d)\t(.+)$/s.exec(line)
    if (!m) continue
    const [, mode, oid, stage, path] = m
    tracked.add(path)
    if (stage === '0') entries.set(path, { mode, oid })
  }
  return { tracked, entries }
}

/** The size of each blob, in one git call; a blob git cannot read is left out. */
async function blobSizes(cwd: string, oids: readonly string[]): Promise<Map<string, number>> {
  const sizes = new Map<string, number>()
  if (oids.length === 0) return sizes
  const r = await raw(cwd, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], {
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    input: `${[...new Set(oids)].join('\n')}\n`
  })
  if (r.code !== 0) return sizes
  for (const line of r.stdout.split('\n')) {
    const [oid, type, size] = line.split(' ')
    if (type === 'blob' && /^\d+$/.test(size ?? '')) sizes.set(oid, Number(size))
  }
  return sizes
}

/** The staged version of `p`, and how it is kept. */
async function inspectStaged(cwd: string, p: string, entry: Staged | undefined): Promise<{ held: Held } | { skip: DiscardSkipReason }> {
  if (!entry) return { skip: 'unreadable' }
  const { mode, oid, size } = entry
  if (mode === '160000') return { skip: 'folder' }
  if (mode === '120000') return { skip: 'link' }
  if (!Number.isFinite(size)) return { skip: 'unreadable' }
  if (size > DISCARD_COPY_MAX_BYTES) return { skip: 'too-big' }
  let text = false
  if (size <= DISCARD_MAX_BYTES) {
    const bytes = await rawBytes(cwd, ['cat-file', 'blob', oid], process.env)
    if (!bytes) return { skip: 'unreadable' }
    if (bytes.subarray(0, LFS_POINTER.length).toString('latin1') === LFS_POINTER) return { skip: 'lfs' }
    text = !isRasterPath(p) && isDraftText(bytes)
  }
  return { held: { p, as: text ? 'text' : 'copy', size, mode: mode === '100755' ? 0o755 : 0o644, oid } }
}

const copiedBytes = (held: readonly Held[]): number => held.reduce((n, h) => n + (h.as === 'copy' ? h.size : 0), 0)
const inHistory = (h: Held): boolean => h.as === 'text' || (isRasterPath(h.p) && h.size <= PICTURE_VERSION_MAX_BYTES)

async function planDiscard(state: RepoState, paths: readonly string[] | null): Promise<DiscardPlan> {
  const cwd = state.absPath
  const repo = state.root
  const plan: DiscardPlan = { items: [], skipped: [], held: [], states: new Map(), remove: [], restore: [], folders: [], blocked: null }
  const blocked = (block: GitBlock): DiscardPlan => ({ ...plan, blocked: block })
  if (state.error) return blocked({ message: state.error, copy: state.error })
  // What the plan reads of the repo and the stores, read at once.
  const [busy, unstagedOut, stagedOut, index, space] = await Promise.all([
    inProgress(cwd),
    readOk(cwd, ['diff', '--name-only', '-z']),
    readOk(cwd, ['diff', '--cached', '--name-only', '-z', '--no-renames']),
    readIndex(cwd),
    spaceLeft()
  ])
  if (busy) return blocked(inProgressBlock(busy))
  const wanted = paths === null ? state.changes : state.changes.filter((c) => paths.includes(c.path))
  if (wanted.length === 0) return blocked({ message: 'Nothing to discard — no uncommitted changes there any more.' })
  if (wanted.some((c) => c.status === 'conflict')) {
    return blocked({ message: 'A file has a conflict — resolve or abort the merge in a terminal first.', copy: 'git status' })
  }

  // Untracked folders reported as one entry: their files, one by one (a nested repo's stay out).
  const nested = (await gitState.current()).repos.map((r) => r.root).filter((r) => r !== repo && isWithin(r, repo))
  type Entry = { path: string; status: 'modified' | 'new' | 'deleted' | 'renamed'; from?: string }
  const entries: Entry[] = []
  for (const c of wanted) {
    if (c.status === 'conflict') continue
    if (!c.dir) {
      entries.push({ path: c.path, status: c.status, from: c.from })
      continue
    }
    const out = (await readOk(cwd, ['ls-files', '-o', '--exclude-standard', '-z', '--', `:(literal)${inRepo(repo, c.path)}`])) ?? ''
    for (const f of out.split('\0').filter(Boolean)) {
      // A repository inside is listed as `name/`.
      const ws = joinRel(repo, f.replace(/\/$/, ''))
      if (nested.some((n) => isWithin(ws, n))) continue
      entries.push({ path: ws, status: 'new' })
    }
    plan.folders.push(inRepo(repo, c.path))
  }
  if (entries.length > DISCARD_MAX_FILES) {
    return blocked({ message: `That is ${entries.length} files — Pomade discards at most ${DISCARD_MAX_FILES} at a time, keeping a copy of each.` })
  }

  // Files whose staged version differs from both the last commit and the file on disk.
  const unstaged = new Set((unstagedOut ?? '').split('\0').filter(Boolean))
  const staged = new Set((stagedOut ?? '').split('\0').filter(Boolean))
  const { tracked } = index
  const mayKeepStaged = (p: string): boolean => tracked.has(p) && unstaged.has(p)
  // The sizes of the staged versions that may be kept, in one call.
  const sizes = await blobSizes(
    cwd,
    entries.map((e) => inRepo(repo, e.path)).filter(mayKeepStaged).flatMap((p) => index.entries.get(p)?.oid ?? [])
  )

  for (const e of entries) {
    const p = inRepo(repo, e.path)
    const on: string[] = [p]
    let item: DiscardItem
    // A file put back at a deleted path, or at a renamed one's old name, is kept before it is replaced.
    if (e.status === 'deleted') item = { path: e.path, action: 'bring-back' }
    else if (e.status === 'modified') item = { path: e.path, action: 'restore' }
    else if (e.status === 'renamed' && e.from) {
      item = { path: e.path, action: 'unrename', from: e.from }
      on.push(inRepo(repo, e.from))
    } else item = { path: e.path, action: 'delete' }

    let skip: DiscardSkipReason | null = null
    const held: Held[] = []
    const states: [string, string][] = []
    for (const one of on) {
      const found = await inspectFile(cwd, one)
      if ('skip' in found) skip = found.skip
      else {
        states.push([one, found.state])
        // One path can be two entries: a file removed from git and there again.
        if (found.held && !plan.states.has(one)) held.push(found.held)
      }
    }
    if (!skip && mayKeepStaged(p) && (staged.has(p) || item.action === 'delete')) {
      const at = index.entries.get(p)
      const found = await inspectStaged(cwd, p, at && { ...at, size: sizes.get(at.oid) ?? NaN })
      if ('skip' in found) skip = found.skip
      else {
        held.push(found.held)
        item.staged = true
      }
    }
    if (!skip && copiedBytes(held) > 0) {
      const total = copiedBytes(plan.held) + copiedBytes(held)
      if (total > DISCARD_TOTAL_MAX_BYTES) skip = 'discard-full'
      else if (total > space) skip = 'space-full'
    }
    if (skip) {
      plan.skipped.push({ path: e.path, reason: skip })
      continue
    }
    if (held.some((h) => h.as === 'copy')) item.copied = copiedBytes(held)
    if (held.some((h) => !inHistory(h))) item.fileOnly = true
    plan.items.push(item)
    plan.held.push(...held)
    for (const [path, state] of states) plan.states.set(path, state)
    if (item.action === 'delete') plan.remove.push(p)
    else if (item.action === 'unrename') {
      plan.remove.push(p)
      plan.restore.push(inRepo(repo, e.from!))
    } else plan.restore.push(p)
  }
  if (plan.items.length === 0) {
    return blocked({ message: 'None of these files can be discarded — Pomade could not keep a copy of them (see below).' })
  }
  return plan
}

/** The repository and, for each file of the plan, what it was seen to be. */
function tokenOf(state: RepoState, paths: readonly string[] | null, plan: DiscardPlan): Promise<string> {
  return repoToken(state.absPath, JSON.stringify([paths, plan.items, plan.skipped, [...plan.states]]))
}

export async function previewDiscard(state: RepoState, paths: string[] | null): Promise<DiscardPreview> {
  const plan = await planDiscard(state, paths)
  const token = await tokenOf(state, paths, plan)
  return { op: 'discard', repo: state.root, token, items: plan.items, skipped: plan.skipped, blocked: plan.blocked }
}

const changedFailure = (path: string): GitFailure => ({
  kind: 'changed',
  message: `${baseName(path)} changed while Pomade was keeping a copy of it (another program is writing it?). Nothing was discarded — look at the preview again.`
})

/** A staged version's bytes, as git holds them. */
function blobStream(cwd: string, env: NodeJS.ProcessEnv, oid: string): { stream: Readable; done: Promise<boolean> } {
  const child = spawn('git', ['cat-file', 'blob', oid], { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] })
  const timer = setTimeout(() => child.kill('SIGKILL'), GIT_LOCAL_TIMEOUT_MS)
  const done = new Promise<boolean>((resolve) => {
    child.on('error', () => resolve(false))
    child.on('close', (code) => resolve(code === 0))
  }).finally(() => clearTimeout(timer))
  return { stream: child.stdout, done }
}

export async function runDiscard(state: RepoState, paths: string[] | null, opts: GitOpRun): Promise<GitOpResult> {
  const cwd = state.absPath
  const plan = await planDiscard(state, paths)
  if ((await tokenOf(state, paths, plan)) !== opts.token) return { ok: false, failure: CHANGED }
  if (plan.blocked) return { ok: false, failure: { kind: 'blocked', ...plan.blocked } }
  const env = await opsEnv(cwd)
  const isAsPlanned = (p: string): boolean => stateOf(statNow(join(cwd, p))) === plan.states.get(p)

  // 1. Keep everything that is about to be removed or replaced.
  const stamp = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
  const drafts: DraftPut[] = []
  const copies: CopySource[] = []
  /** The SHA-256 of each kept file on disk, by its path, or by the id of its copy until that is made. */
  const keptHash = new Map<string, string>()
  const copyOf = new Map<string, string>()
  for (const [i, h] of plan.held.entries()) {
    const id = `gd-${stamp}-${i}`
    const ws = joinRel(state.root, h.p)
    const reason = h.oid ? 'git-discard-staged' : 'git-discard'
    const { oid, size, mode } = h
    if (h.as === 'copy') {
      const file = join(cwd, h.p)
      const openFile = (): { stream: Readable } => ({ stream: createReadStream(file, { fd: openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW) }) })
      copies.push({ id, path: ws, reason, size, mode, open: oid ? () => blobStream(cwd, env, oid) : openFile })
      if (!oid) copyOf.set(h.p, id)
      continue
    }
    const bytes = oid ? await rawBytes(cwd, ['cat-file', 'blob', oid], env) : await fsp.readFile(join(cwd, h.p)).catch(() => null)
    if (!bytes || !isDraftText(bytes)) return { ok: false, failure: changedFailure(h.p) }
    if (!oid) keptHash.set(h.p, sha256(bytes))
    drafts.push({ id, path: ws, tabId: '', title: baseName(ws), content: bytes.toString('utf8'), reason })
  }
  const drop = async (): Promise<void> => {
    await dropCopies(copies.map((c) => c.id))
    await dropDiscardedFiles(drafts.map((d) => d.id))
  }
  try {
    const now = Date.now()
    const hashes = await keepCopies(copies, now)
    for (const [p, id] of copyOf) keptHash.set(p, hashes.get(id)!)
    await keepDiscardedFiles(drafts, now)
  } catch (err) {
    await drop()
    if (err instanceof SourceChangedError) return { ok: false, failure: changedFailure(err.path) }
    return {
      ok: false,
      failure: { kind: 'other', message: `Pomade could not keep a copy of the files (${(err as Error).message}) — nothing was discarded.` }
    }
  }

  // 2. Is each file still what was kept?
  for (const p of plan.states.keys()) {
    const kept = keptHash.get(p)
    if (isAsPlanned(p) && (kept === undefined || (await hashFile(join(cwd, p)).catch(() => null)) === kept)) continue
    await drop()
    return { ok: false, failure: changedFailure(p) }
  }

  // 3. Discard: untrack + delete the new files, restore the tracked ones from the last commit.
  const left = new Set<string>()
  const stillAsPlanned = (p: string): boolean => {
    if (isAsPlanned(p)) return true
    left.add(p)
    return false
  }
  const removed = new Set<string>()
  try {
    const remove = plan.remove.filter(stillAsPlanned)
    if (remove.length > 0) {
      // `-f`: git refuses to untrack a file whose staged version is neither the last commit's nor the disk's.
      // That version is kept above, and `--cached` touches nothing on disk.
      await step(cwd, env, ['--literal-pathspecs', 'rm', '--cached', '-f', '-q', '--ignore-unmatch', '--pathspec-from-file=-', '--pathspec-file-nul'], {
        input: pathspecs(remove)
      })
      for (const p of remove) {
        if (!stillAsPlanned(p)) continue
        rmSync(join(cwd, p), { force: true })
        removed.add(p)
      }
    }
    const restore = plan.restore.filter((p) => (removed.has(p) ? statNow(join(cwd, p)) === null || !left.add(p) : stillAsPlanned(p)))
    if (restore.length > 0) {
      await step(cwd, env, ['--literal-pathspecs', 'restore', '--source=HEAD', '--staged', '--worktree', '--pathspec-from-file=-', '--pathspec-file-nul'], {
        input: pathspecs(restore)
      })
    }
    for (const f of plan.folders) await removeEmptyDirs(join(cwd, f))
  } catch (err) {
    const msg = err instanceof StepFailure ? err.failure.message : (err as Error).message
    return {
      ok: false,
      failure: {
        kind: 'other',
        message: `Discarding stopped part-way: ${msg} Everything already discarded is kept under Discarded.`,
        copy: msg
      }
    }
  }
  const stayed = plan.items.filter((i) => [i.path, i.from].some((p) => p !== undefined && left.has(inRepo(state.root, p))))
  const gone = plan.items.filter((i) => !stayed.includes(i))
  const changed = stayed.map((i) => baseName(i.path))
  if (gone.length === 0) {
    return { ok: false, failure: { kind: 'changed', message: `${changed.join(', ')} changed at the last moment (another program is writing?) and was not discarded.` } }
  }
  return { ok: true, message: discardDoneMessage(gone.length, plan.skipped.length, { fileOnly: gone.some((i) => i.fileOnly), changed }) }
}

/** Remove `dir` and the folders inside it that are empty (bottom-up); anything with a file stays, and so does
 *  every folder of a repository inside it. */
async function removeEmptyDirs(dir: string): Promise<void> {
  let entries
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  if (entries.some((e) => e.name === '.git')) return
  for (const e of entries) if (e.isDirectory()) await removeEmptyDirs(join(dir, e.name))
  await fsp.rmdir(dir).catch(() => {})
}
