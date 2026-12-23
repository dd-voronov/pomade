// Pomade — git-core: the operations on branches and worktrees (no Electron), for the Git panel
// (main/git-branches.ts, main/git-ops.ts) and the `pomade-git` command (git-core/branch-command.ts):
// check a branch out to a worktree, merge it into main (squash or merge commit) with the merge's
// Continue and Abort, remove a landed branch and its worktree, rebase a branch onto main — and the
// local rows both list. Each operation is a preview (read-only: what it will do, or why it cannot)
// and a run that does it only while the repository is as the preview saw it (the token). The caller
// holds the repository's lock around a run.
//
// Safety rails of this layer:
//   - The repository's own checkout is touched only by a merge, and only when it is on main with
//     nothing uncommitted: the state before is recorded (rails.ts `fingerprint`) and a merge that
//     stops is ended by finishing it (the conflict tab) or `merge --abort`, checked against it.
//     Unattended (no person to solve a conflict), a merge that cannot finish is put back at once.
//   - A branch is removed only after a verified landing: its tip is reachable from main, or Pomade
//     squash-merged exactly that tip (git-core/landings.ts) and its commit is still on main. The ref
//     is deleted against that exact tip (`update-ref -d <ref> <tip>`); the worktree with `git
//     worktree remove` — never --force, so git refuses a dirty one too. An unmerged branch is never
//     deleted.
//   - An operation waits for the agents in the folder it changes. Rebase and removal: any agent live
//     in the worktree that holds the branch. Merge into main: one busy in the repository's own
//     checkout, where it lands (`agentsWorkingInCheckout`); the branch's worktree stays as it is.
//   - Never force, `reset --hard`, `clean` or `stash`.

import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'

import {
  BRANCH_COMMITS_LIMIT,
  countStatusEntries,
  isBusyAgent,
  parseWorktrees,
  statusPaths,
  worktreeSlug,
  type InProgressRow,
  type LandMode,
  type LiveAgent,
  type WorktreeEntry
} from '@shared/git-branches'
import type { RebaseState } from '@shared/git-conflict'
import { remoteLabel } from '@shared/git-history'
import {
  GIT_LOCAL_TIMEOUT_MS,
  identityBlock,
  lastGitLine,
  remoteHost,
  type GitBlock,
  type GitOpPreview,
  type GitOpRequest,
  type GitOpResult,
  type GitOpRun,
  type MergeAbortPreview,
  type MergeBranchPreview,
  type MergeContinuePreview,
  type RebaseBranchPreview,
  type RemoveLandedPreview,
  type WorktreeAddPreview
} from '@shared/git-ops'
import { joinRel, type RepoState } from '@shared/git-state'
import { worktreesExcludeLine, worktreesParent, worktreesProject } from '@shared/worktree-folders'

import { forgetLanding, readLanding, recordLanding } from './landings'
import {
  CHANGED,
  conflictedPaths,
  fingerprint,
  hasIdentity,
  ignoredOverwrites,
  inProgress,
  inProgressBlock,
  opsEnv,
  raw,
  readOk,
  remotesOf,
  repoToken,
  sameFingerprint,
  shortHead,
  step,
  StepFailure,
  type Fingerprint
} from './rails'
import { operationOf } from './repo-state'
import { inFiles } from './sync'

/** What the operations need from whoever runs them. */
export interface BranchWorld {
  /** The agents live in a folder: at or below it. */
  liveIn: (folder: string) => Promise<LiveAgent[]>
  /** The workspace's project folders (workspace-relative): a worktree's folder is made in the project
   *  that holds the repository (`@shared/worktree-folders`). */
  projectRoots: () => Promise<readonly string[]>
  /** Nobody is there to finish a stopped operation (the `pomade-git` command): what cannot finish is
   *  put back, and no message points to the Git panel's controls. */
  unattended: boolean
}

export type BranchRequest = Extract<
  GitOpRequest,
  { op: 'worktree-add' | 'merge-branch' | 'merge-continue' | 'merge-abort' | 'remove-landed' | 'rebase-branch' }
>

const BRANCH_OPS: ReadonlySet<string> = new Set(['worktree-add', 'merge-branch', 'merge-continue', 'merge-abort', 'remove-landed', 'rebase-branch'])


// ── Records kept in memory ─────────────────────────────────────────────────────

interface MergeRecord {
  fp: Fingerprint
  mode: LandMode
  branch: string
  /** A remote branch (`origin/fix`): nothing local to remove afterwards. */
  remote: boolean
  message: string
}

/** Per repo: the merge Pomade started there, until it ends. Abort is checked against `fp`; Continue
 *  commits it as `mode` with `message`. A merge started elsewhere (a terminal) has none. */
const merges = new Map<string, MergeRecord>()


// ── Small facts ────────────────────────────────────────────────────────────────

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function base(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function list(paths: readonly string[]): string {
  const names = paths.map(base)
  return `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`
}

export async function revOf(cwd: string, ref: string): Promise<string | null> {
  return (await readOk(cwd, ['rev-parse', '-q', '--verify', `${ref}^{commit}`]))?.trim() || null
}

export async function count(cwd: string, range: string): Promise<number> {
  return Number((await readOk(cwd, ['rev-list', '--count', range]))?.trim()) || 0
}

async function isAncestor(cwd: string, a: string, b: string): Promise<boolean> {
  return (await raw(cwd, ['merge-base', '--is-ancestor', a, b], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } })).code === 0
}

/** The branch work lands on: `main`, else `master`. */
export async function mainOf(cwd: string): Promise<string | null> {
  for (const name of ['main', 'master']) if (await revOf(cwd, `refs/heads/${name}`)) return name
  return null
}

async function realpathOr(p: string): Promise<string> {
  return fsp.realpath(p).catch(() => p)
}

/** The repository's linked worktrees (its own checkout, bare entries and ones whose folder is gone
 *  left out). */
async function worktreesOf(cwd: string): Promise<WorktreeEntry[]> {
  const all = parseWorktrees((await readOk(cwd, ['worktree', 'list', '--porcelain'])) ?? '')
  const own = await realpathOr(cwd)
  const out: WorktreeEntry[] = []
  for (const w of all) {
    if (w.bare || w.prunable) continue
    if ((await realpathOr(w.path)) === own) continue
    out.push(w)
  }
  return out
}

/** A checkout's uncommitted changes (untracked files included), as `status --porcelain -z`. */
async function checkoutStatus(path: string): Promise<string> {
  return (await readOk(path, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all'])) ?? ''
}

/** What a checkout looks like now, for a token: HEAD and its full status. */
async function checkoutKey(path: string): Promise<string> {
  const head = (await readOk(path, ['rev-parse', '-q', '--verify', 'HEAD']))?.trim() ?? ''
  const status = (await readOk(path, ['--no-optional-locks', 'status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'])) ?? ''
  return createHash('sha1').update(`${head}\0${status}`).digest('hex')
}

/** A ref the request names: a local branch (`feature`) or a remote one (`origin/feature`). */
export async function resolveBranch(cwd: string, branch: string): Promise<{ ref: string; tip: string; remote: boolean } | null> {
  if (!branch || branch.startsWith('-')) return null
  const local = await revOf(cwd, `refs/heads/${branch}`)
  if (local) return { ref: `refs/heads/${branch}`, tip: local, remote: false }
  const remote = await revOf(cwd, `refs/remotes/${branch}`)
  if (remote) return { ref: `refs/remotes/${branch}`, tip: remote, remote: true }
  return null
}

/** Those of `agents` that can change the files of the checkout at `cwd` — the one rule of the Git
 *  panel and `pomade-git`. An agent below `cwd` is left out when it is inside one of the repository's
 *  worktrees (an agent's worktree under `.claude/worktrees/` is its own place) or in a repository
 *  nested in the checkout (git there is another repository's: its files are not this checkout's); one
 *  whose folder git cannot read counts. An agent anywhere else counts: whoever asks brings only those
 *  that reach `cwd`, so it stands in a folder that holds the checkout — for a linked worktree, that
 *  may be the main checkout. */
export async function agentsOnCheckout<A extends { cwd: string }>(cwd: string, agents: readonly A[], worktrees?: readonly WorktreeEntry[]): Promise<A[]> {
  if (agents.length === 0) return []
  const own = await realpathOr(cwd)
  const inside = (await Promise.all((worktrees ?? (await worktreesOf(cwd))).map((w) => realpathOr(w.path)))).filter((w) => w.startsWith(`${own}/`))
  const out: A[] = []
  for (const a of agents) {
    const at = await realpathOr(a.cwd)
    if (at.startsWith(`${own}/`)) {
      if (inside.some((w) => at === w || at.startsWith(`${w}/`))) continue
      const top = (await readOk(a.cwd, ['rev-parse', '--show-toplevel']))?.trim()
      if (top && (await realpathOr(top)) !== own) continue
    }
    out.push(a)
  }
  return out
}

/** Busy agents (`isBusyAgent`) in the repository's own checkout. */
async function agentsInOwnCheckout(world: BranchWorld, cwd: string, worktrees?: readonly WorktreeEntry[]): Promise<LiveAgent[]> {
  return agentsOnCheckout(cwd, (await world.liveIn(cwd)).filter(isBusyAgent), worktrees)
}

/** Busy agents in the repository's own checkout at `cwd` — Merge into main, Pull, Get their
 *  changes then push, Rebase and Switch branch wait while any is (`agentBlock(agents, cwd)`). */
export async function agentsWorkingInCheckout(world: BranchWorld, cwd: string): Promise<LiveAgent[]> {
  return agentsInOwnCheckout(world, cwd)
}

/** "An agent is working here (…)": an operation waits for the agents in `where`. */
export function agentBlock(agents: readonly LiveAgent[], where: string): GitBlock {
  const who = agents.map((a) => a.agentId).filter((v, i, all) => all.indexOf(v) === i)
  return {
    message: `An agent is working here (${who.join(', ')} in ${where}) — this waits until it ends, so nothing changes under its feet.`,
    why: 'agents'
  }
}


/** How a branch's landing on main is verified, or null when it has not landed. */
export async function landedOf(
  cwd: string,
  branch: string,
  tip: string,
  mainRev: string | null
): Promise<{ by: 'reachable' } | { by: 'squash'; commit: string } | null> {
  if (!mainRev) return null
  if (await isAncestor(cwd, tip, mainRev)) return { by: 'reachable' }
  const rec = await readLanding(cwd, branch)
  if (rec && rec.tip === tip && (await isAncestor(cwd, rec.commit, mainRev))) return { by: 'squash', commit: rec.commit.slice(0, 7) }
  return null
}

async function lastCommit(cwd: string, rev: string): Promise<{ date: number; subject: string }> {
  const out = ((await readOk(cwd, ['log', '-1', '--format=%ct%x00%s', rev, '--'])) ?? '').trim()
  const [date, subject] = out.split('\0')
  return { date: Number(date) * 1000 || 0, subject: subject ?? '' }
}

/** The newest modification time among a worktree's changed files (at most 50 looked at). */
async function newestChange(path: string, status: string): Promise<number> {
  let newest = 0
  for (const rel of statusPaths(status).slice(0, 50)) {
    const st = await fsp.stat(join(path, rel)).catch(() => null)
    if (st && st.mtimeMs > newest) newest = st.mtimeMs
  }
  return newest
}


export async function aheadBehind(cwd: string, mainRev: string | null, tip: string): Promise<{ ahead: number; behind: number }> {
  if (!mainRev) return { ahead: await count(cwd, tip), behind: 0 }
  const out = ((await readOk(cwd, ['rev-list', '--left-right', '--count', `${mainRev}...${tip}`])) ?? '').trim().split(/\s+/)
  return { behind: Number(out[0]) || 0, ahead: Number(out[1]) || 0 }
}

// ── The local rows ─────────────────────────────────────────────────────────────

export interface LocalRows {
  main: string | null
  mainRev: string | null
  /** Busy agents in the repository's own checkout. */
  checkout: LiveAgent[]
  /** Unsorted; `session` and `pr` are null — the main process adds them. */
  rows: InProgressRow[]
  /** Every local branch's name. */
  names: ReadonlySet<string>
}

/** Every linked worktree, and every local branch but main that no worktree holds (the worktree's
 *  row stands for it): those main does not have — `merged`: those it has too. */
export async function readLocalRows(world: BranchWorld, state: RepoState, opts: { merged?: boolean } = {}): Promise<LocalRows> {
  const cwd = state.absPath
  const main = await mainOf(cwd)
  const mainRev = main ? await revOf(cwd, `refs/heads/${main}`) : null
  const worktrees = await worktreesOf(cwd)
  const inWorktree = new Set(worktrees.map((w) => w.branch).filter((b): b is string => b !== null))
  const checkout = await agentsInOwnCheckout(world, cwd, worktrees)
  const rows: InProgressRow[] = []

  for (const w of worktrees) {
    const tip = w.head
    if (!tip) continue
    const status = await checkoutStatus(w.path)
    const uncommitted = countStatusEntries(status)
    const last = await lastCommit(cwd, tip)
    const changed = uncommitted > 0 ? await newestChange(w.path, status) : 0
    const { ahead, behind } = await aheadBehind(cwd, mainRev, tip)
    rows.push({
      kind: 'worktree',
      branch: w.branch,
      tip,
      path: w.path,
      ahead,
      behind,
      activity: Math.max(last.date, changed),
      subject: last.subject,
      uncommitted,
      current: false,
      agents: await world.liveIn(w.path),
      session: null,
      upstream: w.branch ? ((await readOk(cwd, ['rev-parse', '--abbrev-ref', `${w.branch}@{u}`]))?.trim() || null) : null,
      pr: null,
      landed: w.branch ? (await landedOf(cwd, w.branch, tip, mainRev)) !== null : false,
      yours: false
    })
  }

  const heads = ((await readOk(cwd, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(subject)%00%(upstream:short)', 'refs/heads'])) ?? '')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [ref, tip, date, subject, upstream] = l.split('\0')
      return { name: ref.slice('refs/heads/'.length), tip, date: Number(date) * 1000 || 0, subject: subject ?? '', upstream: upstream || null }
    })

  for (const h of heads) {
    if (h.name === main || inWorktree.has(h.name)) continue
    const { ahead, behind } = await aheadBehind(cwd, mainRev, h.tip)
    // Merged into main (nothing it has that main lacks) is not in progress. A squash-landed one
    // still is (its commits are not on main) — with `landed`, so it can be removed.
    if (ahead === 0 && !opts.merged) continue
    const current = h.name === state.branch
    rows.push({
      kind: 'branch',
      branch: h.name,
      tip: h.tip,
      path: null,
      ahead,
      behind,
      activity: h.date,
      subject: h.subject,
      uncommitted: current ? state.changes.length : 0,
      current,
      agents: current ? checkout : [],
      session: null,
      upstream: h.upstream,
      pr: null,
      landed: (await landedOf(cwd, h.name, h.tip, mainRev)) !== null,
      yours: false
    })
  }
  return { main, mainRev, checkout, rows, names: new Set(heads.map((h) => h.name)) }
}

// ── Check out to a worktree ────────────────────────────────────────────────────

/** The workspace's root folder, from a repo's absolute and workspace-relative roots. */
function workspaceOf(state: RepoState): string {
  return state.root === '' ? state.absPath : state.absPath.slice(0, state.absPath.length - state.root.length - 1)
}

/** A folder that does not exist yet: `<project>/.pomade/worktrees/<repo>/<slug>`, `-2`, `-3`… when
 *  taken. */
async function freeFolder(world: BranchWorld, state: RepoState, branch: string): Promise<string> {
  const parent = join(workspaceOf(state), ...worktreesParent(await world.projectRoots(), state.root, state.name).split('/'))
  const slug = worktreeSlug(branch)
  for (let i = 1; ; i++) {
    const p = join(parent, i === 1 ? slug : `${slug}-${i}`)
    if (!(await fsp.lstat(p).then(() => true, () => false))) return p
  }
}

/** Why `name` cannot be a branch's name; null when it can. */
export async function branchNameProblem(cwd: string, name: string): Promise<string | null> {
  if (!name) return 'Name the branch, e.g. fix/login-typo.'
  if (name.startsWith('-') || /\s/.test(name) || (await raw(cwd, ['check-ref-format', '--branch', name])).code !== 0) {
    return `“${name}” can’t be a branch name — use letters, digits, - _ . and /, with no spaces and none of ~ ^ : ? * [ \\.`
  }
  return null
}

/** `create`: the branch is new, made at main's newest commit. */
export async function previewWorktreeAdd(world: BranchWorld, state: RepoState, branch: string, create = false): Promise<WorktreeAddPreview> {
  if (create) return previewWorktreeNew(world, state, branch)
  const cwd = state.absPath
  const target = await resolveBranch(cwd, branch)
  let local: string | null = null
  if (target?.remote) {
    const remote = (await remotesOf(cwd))
      .map((r) => r.name)
      .filter((r) => branch.startsWith(`${r}/`))
      .sort((a, z) => z.length - a.length)[0]
    local = remote ? branch.slice(remote.length + 1) : null
  }
  const path = await freeFolder(world, state, local ?? branch)
  const token = await repoToken(cwd, `worktree\0${branch}\0${target?.tip ?? ''}\0${path}`)
  const blocked = await (async (): Promise<GitBlock | null> => {
    if (state.error) return { message: state.error, copy: state.error }
    if (!target) return { message: `There is no branch “${branch}” here.` }
    if (target.remote && !local) return { message: `“${branch}” is not a branch of a remote here.` }
    if (local && (await revOf(cwd, `refs/heads/${local}`))) return { message: `A local “${local}” exists already — check out that one.` }
    const name = local ?? branch
    if (state.branch === name) return { message: `“${name}” is this checkout’s branch already — it is open right here.` }
    const holder = (await worktreesOf(cwd)).find((w) => w.branch === name)
    if (holder) return { message: `“${name}” is checked out already in ${holder.path}${world.unattended ? '' : ' — Open folder goes there'}.` }
    return null
  })()
  return { op: 'worktree-add', repo: state.root, token, branch, local, path, blocked }
}

async function previewWorktreeNew(world: BranchWorld, state: RepoState, branch: string): Promise<WorktreeAddPreview> {
  const cwd = state.absPath
  const main = await mainOf(cwd)
  const from = main ? await revOf(cwd, `refs/heads/${main}`) : null
  const path = await freeFolder(world, state, branch)
  const token = await repoToken(cwd, `worktree-new\0${branch}\0${from ?? ''}\0${path}`)
  const blocked = await (async (): Promise<GitBlock | null> => {
    if (state.error) return { message: state.error, copy: state.error }
    if (!from) return { message: 'There is no main branch here to start a new branch from.' }
    const problem = await branchNameProblem(cwd, branch)
    if (problem) return { message: problem }
    if (await revOf(cwd, `refs/heads/${branch}`)) return { message: `A branch “${branch}” already exists.` }
    return null
  })()
  return { op: 'worktree-add', repo: state.root, token, branch, local: null, path, blocked }
}

/** What `worktree add` left when it failed: the folder and the branch it made go again, unless
 *  something is in them. What stays, in words; '' for nothing. */
async function undoWorktreeAdd(cwd: string, env: NodeJS.ProcessEnv, path: string, made: { branch: string; at: string } | null): Promise<string> {
  const real = await realpathOr(path)
  const listed = async (): Promise<boolean> => (await Promise.all((await worktreesOf(cwd)).map((w) => realpathOr(w.path)))).includes(real)
  if (await listed()) {
    await raw(cwd, ['worktree', 'remove', path], { env, timeoutMs: GIT_LOCAL_TIMEOUT_MS })
    if (await listed()) return ` The folder ${path}${made ? ` and the branch “${made.branch}”` : ''} stayed.`
  }
  if (made && (await revOf(cwd, `refs/heads/${made.branch}`)) !== null) {
    await raw(cwd, ['update-ref', '-m', 'pomade: worktree not made', '-d', `refs/heads/${made.branch}`, made.at], { env })
    if ((await revOf(cwd, `refs/heads/${made.branch}`)) !== null) return ` The branch “${made.branch}” stayed.`
    await raw(cwd, ['config', '--remove-section', `branch.${made.branch}`], { env })
  }
  return ''
}

export async function runWorktreeAdd(world: BranchWorld, state: RepoState, branch: string, opts: GitOpRun, create = false): Promise<GitOpResult> {
  const p = await previewWorktreeAdd(world, state, branch, create)
  if (p.token !== opts.token) return { ok: false, failure: CHANGED }
  if (p.blocked) return { ok: false, failure: { kind: 'blocked', ...p.blocked } }
  const cwd = state.absPath
  await excludeWorktrees(join(workspaceOf(state), ...worktreesProject(await world.projectRoots(), state.root).split('/')))
  await fsp.mkdir(dirname(p.path), { recursive: true })
  const env = await opsEnv(cwd)
  const base = create ? `refs/heads/${await mainOf(cwd)}` : p.local ? `refs/remotes/${p.branch}` : null
  const made = base ? { branch: p.local ?? p.branch, at: (await revOf(cwd, base)) ?? '' } : null
  try {
    if (create) await step(cwd, env, ['worktree', 'add', '-q', '--no-track', '-b', p.branch, p.path, base!])
    else if (p.local) await step(cwd, env, ['worktree', 'add', '-q', '--track', '-b', p.local, p.path, base!])
    else await step(cwd, env, ['worktree', 'add', '-q', p.path, p.branch])
  } catch (err) {
    if (!world.unattended || !(err instanceof StepFailure)) throw err
    const stayed = await undoWorktreeAdd(cwd, env, p.path, made)
    return { ok: false, failure: { ...err.failure, message: `${err.failure.message}${stayed || ' Nothing was left behind.'}` } }
  }
  const name = p.local ?? p.branch
  return { ok: true, message: `Checked out “${name}” in ${p.path}.`, worktree: p.path }
}

/** Keep `<project>/.pomade/worktrees/` out of `git status` of the repository holding the project's
 *  folder (the repo itself, or an enclosing one such as the workspace's): one line in its local
 *  `info/exclude`, added once. Nothing committed changes. No repository holds it: nothing to do. */
async function excludeWorktrees(projectAbs: string): Promise<void> {
  const top = (await readOk(projectAbs, ['rev-parse', '--show-toplevel']))?.trim()
  const file = (await readOk(projectAbs, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude']))?.trim()
  if (!top || !file) return
  const rel = relative(await realpathOr(top), await realpathOr(projectAbs)).split(sep).join('/')
  const line = worktreesExcludeLine(rel)
  const text = await fsp.readFile(file, 'utf8').catch(() => '')
  if (text.split(/\r?\n/).includes(line)) return
  await fsp.mkdir(dirname(file), { recursive: true })
  await fsp.appendFile(file, `${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`)
}

// ── Merge into main ────────────────────────────────────────────────────────────

/** The worktree a local branch is checked out in, if any. */
export async function worktreeOf(cwd: string, branch: string): Promise<WorktreeEntry | null> {
  return (await worktreesOf(cwd)).find((w) => w.branch === branch) ?? null
}

async function previewMerge(world: BranchWorld, state: RepoState, branch: string, mode: LandMode): Promise<MergeBranchPreview> {
  const cwd = state.absPath
  const main = await mainOf(cwd)
  const target = await resolveBranch(cwd, branch)
  const mainRev = main ? await revOf(cwd, `refs/heads/${main}`) : null
  const wt = target && !target.remote ? await worktreeOf(cwd, branch) : null
  const wtStatus = wt ? await checkoutStatus(wt.path) : ''
  const here = await agentsWorkingInCheckout(world, cwd)
  const commits = target && mainRev ? await count(cwd, `${mainRev}..${target.tip}`) : 0
  const subjects =
    target && mainRev
      ? ((await readOk(cwd, ['log', '--reverse', '--format=%s', `--max-count=${BRANCH_COMMITS_LIMIT}`, `${mainRev}..${target.tip}`, '--'])) ?? '')
          .split('\n')
          .filter(Boolean)
      : []
  const files =
    target && mainRev
      ? ((await readOk(cwd, ['diff', '--name-only', '-z', `${mainRev}...${target.tip}`])) ?? '').split('\0').filter(Boolean).length
      : 0
  const token = await repoToken(cwd, `merge\0${branch}\0${mode}\0${target?.tip ?? ''}\0${wt ? await checkoutKey(wt.path) : ''}\0${here.length}`)
  const blocked = await (async (): Promise<GitBlock | null> => {
    if (state.error) return { message: state.error, copy: state.error }
    const busy = await inProgress(cwd)
    if (busy) return inProgressBlock(busy)
    if (!main || !mainRev) return { message: 'There is no main branch here to land on.' }
    if (!target) return { message: `There is no branch “${branch}” here any more.` }
    if (branch === main) return { message: `That is ${main} itself.` }
    if (state.branch !== main) {
      return {
        message: `This checkout is on “${state.branch ?? 'a detached commit'}” — a merge lands on ${main} here, so switch it to ${main} first${world.unattended ? '' : ' (⋯ › Switch branch…)'}.`
      }
    }
    if (commits === 0) return { message: `“${branch}” has nothing ${main} doesn’t have — nothing to merge.`, why: 'nothing' }
    if (here.length > 0) return agentBlock(here, cwd)
    if (wt && wtStatus) {
      const n = countStatusEntries(wtStatus)
      return {
        message: `“${branch}” has ${plural(n, 'uncommitted change', 'uncommitted changes')} in its worktree (${wt.path}) — they would not land. Commit or discard them there first.`
      }
    }
    if (state.changes.length > 0) {
      return {
        message: `There are uncommitted changes on ${main} here. Commit or discard them first — Pomade merges only into a checkout with nothing uncommitted, so Abort can always put everything back exactly.`
      }
    }
    if (!(await hasIdentity(cwd))) return identityBlock()
    const ignored = await ignoredOverwrites(cwd, [`HEAD...${target.tip}`], `Merging “${branch}”`)
    if (ignored) return { message: ignored }
    return null
  })()
  return {
    op: 'merge-branch',
    repo: state.root,
    token,
    branch,
    mode,
    into: main,
    commits,
    subjects,
    files,
    worktree: wt?.path ?? null,
    agents: here,
    blocked
  }
}

async function runMerge(world: BranchWorld, state: RepoState, branch: string, mode: LandMode, opts: GitOpRun): Promise<GitOpResult> {
  const message = (opts.message ?? '').trim()
  if (!message) return { ok: false, failure: { kind: 'blocked', message: 'Write the message of the commit that lands it.' } }
  const p = await previewMerge(world, state, branch, mode)
  if (p.token !== opts.token) return { ok: false, failure: CHANGED }
  if (p.blocked) return { ok: false, failure: { kind: 'blocked', ...p.blocked } }
  const cwd = state.absPath
  const env = await opsEnv(cwd)
  const target = (await resolveBranch(cwd, branch))!
  const fp = await fingerprint(cwd)
  const rec: MergeRecord = { fp, mode, branch, remote: target.remote, message: opts.message ?? message }
  merges.set(state.root, rec)
  // Always a real merge in progress (MERGE_HEAD): a conflict then stops in the conflict tab with
  // git's own `merge --abort` behind Abort; a squash becomes one commit when it is finished.
  const r = await raw(cwd, ['merge', '--no-ff', '--no-commit', '--no-edit', target.ref], { env, timeoutMs: GIT_LOCAL_TIMEOUT_MS })
  if (r.code === 0 && !r.timedOut) {
    const done = await finishMerge(state, env)
    if (done.ok || !world.unattended) return done
    const why = done.failure.detail ?? done.failure.message
    return abortMergeChecked(state, env, fp, `Merging “${branch}” failed: the commit was not made (${why})`, why, { staged: true })
  }
  const conflicts = await conflictedPaths(cwd)
  if (conflicts.length > 0 && world.unattended) {
    const why = `“${branch}” conflicts with ${p.into}${inFiles(conflicts)}`
    return abortMergeChecked(state, env, fp, why, lastGitLine(`${r.stderr}\n${r.stdout}`), { files: conflicts })
  }
  if (conflicts.length > 0 && (await operationOf(cwd)) === 'merge') {
    const files = conflicts.map((c) => joinRel(state.root, c))
    return {
      ok: true,
      paused: { files },
      message: `“${branch}” and ${p.into} changed the same lines in ${list(files)}. Combine them in the conflict tab — or abort, back to before.`
    }
  }
  const line = r.timedOut ? 'git did not finish in time.' : lastGitLine(`${r.stderr}\n${r.stdout}`)
  return abortMergeChecked(state, env, fp, `Merging “${branch}” failed (${line})`, line)
}

/** `merge --abort`, then the repository compared with the state before. `staged`: a squash whose
 *  commit failed has no merge in progress any more, only its staged changes on the same HEAD —
 *  `reset --merge` is what `merge --abort` runs, and it never overwrites a file that differs from
 *  what was staged. */
async function abortMergeChecked(
  state: RepoState,
  env: NodeJS.ProcessEnv,
  fp: Fingerprint,
  what: string,
  detail: string,
  { files = [], staged = false }: { files?: string[]; staged?: boolean } = {}
): Promise<GitOpResult> {
  const cwd = state.absPath
  if ((await operationOf(cwd)) === 'merge') await raw(cwd, ['merge', '--abort'], { env, timeoutMs: GIT_LOCAL_TIMEOUT_MS })
  else if (staged && (await revOf(cwd, 'HEAD')) === fp.head) await raw(cwd, ['reset', '-q', '--merge', fp.head], { env, timeoutMs: GIT_LOCAL_TIMEOUT_MS })
  merges.delete(state.root)
  const diffs = sameFingerprint(fp, await fingerprint(cwd))
  if (diffs.length === 0) {
    return { ok: false, failure: { kind: 'conflict', restored: true, message: `${what}. Nothing was changed — the repository is exactly as before.`, detail, copy: detail, files } }
  }
  return {
    ok: false,
    failure: {
      kind: 'conflict',
      restored: false,
      files,
      message: `${what}, and Pomade could NOT put everything back exactly (${diffs.join(', ')}). Look at the repository in a terminal before doing anything else: git status.`,
      copy: 'git status',
      detail
    }
  }
}

/** Commit the merge in progress: one commit (squash) or a merge commit, with the message typed
 *  when Pomade started it — git's own merge message otherwise. Hooks run. */
export async function finishMerge(state: RepoState, env: NodeJS.ProcessEnv): Promise<GitOpResult> {
  const cwd = state.absPath
  const rec = merges.get(state.root) ?? null
  const mergeHead = await revOf(cwd, 'MERGE_HEAD')
  if (rec?.mode === 'squash') {
    // One parent: forget the merge (index and files stay as combined), then commit them.
    await step(cwd, env, ['merge', '--quit'])
    merges.delete(state.root)
    const r = await raw(cwd, ['commit', '-q', '--cleanup=whitespace', '-F', '-'], { env, input: rec.message, timeoutMs: GIT_LOCAL_TIMEOUT_MS })
    if (r.code !== 0 || r.timedOut) {
      const line = r.timedOut ? 'git did not finish in time.' : lastGitLine(`${r.stderr}\n${r.stdout}`)
      return {
        ok: false,
        failure: {
          kind: 'other',
          message: `The changes of “${rec.branch}” are combined and staged on main, but the commit failed: ${line} Nothing is lost — commit them (Commit staged), or discard them to go back.`,
          detail: line,
          copy: line
        }
      }
    }
    const commit = (await readOk(cwd, ['rev-parse', 'HEAD']))?.trim() ?? ''
    // A record that cannot be written changes nothing about the landing: Remove then refuses.
    if (mergeHead && !rec.remote) await recordLanding(cwd, { branch: rec.branch, tip: mergeHead, commit }).catch(() => {})
    const short = commit.slice(0, 7)
    return {
      ok: true,
      message: `Landed “${rec.branch}” on main as 1 commit (${short}).`,
      commit: short,
      ...(rec.remote ? {} : { landed: { branch: rec.branch } })
    }
  }
  const args = rec ? ['commit', '-q', '--cleanup=whitespace', '-F', '-'] : ['commit', '-q', '--no-edit']
  const r = await raw(cwd, args, { env, input: rec?.message, timeoutMs: GIT_LOCAL_TIMEOUT_MS })
  if (r.code !== 0 || r.timedOut) {
    const line = r.timedOut ? 'git did not finish in time.' : lastGitLine(`${r.stderr}\n${r.stdout}`)
    return {
      ok: false,
      failure: { kind: 'other', message: `The merge could not be committed: ${line} It is still in progress — fix it, or abort, back to before.`, detail: line, copy: line }
    }
  }
  merges.delete(state.root)
  const short = await shortHead(cwd)
  if (!rec) return { ok: true, message: `Merge committed (${short}).`, commit: short }
  return {
    ok: true,
    message: `Landed “${rec.branch}” on main with a merge commit (${short}).`,
    commit: short,
    ...(rec.remote ? {} : { landed: { branch: rec.branch } })
  }
}

/** The merge in progress, for the conflict tab: what lands (the branch) and where (main). */
export async function readMerge(state: RepoState): Promise<RebaseState | null> {
  const cwd = state.absPath
  const mergeHead = await revOf(cwd, 'MERGE_HEAD')
  if (!mergeHead) return null
  const rec = merges.get(state.root)
  let branch = rec?.branch ?? null
  if (!branch) {
    const dir = (await readOk(cwd, ['rev-parse', '--absolute-git-dir']))?.trim()
    const msg = dir ? await fsp.readFile(join(dir, 'MERGE_MSG'), 'utf8').catch(() => '') : ''
    branch = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(msg)?.[1] ?? null
  }
  const subject = ((await readOk(cwd, ['log', '-1', '--format=%s', mergeHead])) ?? '').trim()
  return {
    kind: 'merge',
    repo: state.root,
    branch,
    onto: state.branch ?? 'main',
    commit: { hash: mergeHead, subject },
    step: 1,
    total: 1,
    conflicts: (await conflictedPaths(cwd)).map((p) => joinRel(state.root, p)).sort(),
    recorded: !!rec
  }
}

async function previewMergeContinue(state: RepoState): Promise<MergeContinuePreview> {
  const cwd = state.absPath
  const info = state.operation === 'merge' ? await readMerge(state) : null
  const conflicts = info?.conflicts ?? []
  const rec = merges.get(state.root)
  const token = await repoToken(cwd, 'merge-continue')
  const blocked = await (async (): Promise<GitBlock | null> => {
    if (state.error) return { message: state.error, copy: state.error }
    if (!info) return { message: 'No merge is in progress here any more.' }
    if (conflicts.length > 0) return { message: `Resolve every conflict first: ${list(conflicts)}.` }
    if (!(await hasIdentity(cwd))) return identityBlock()
    return null
  })()
  return { op: 'merge-continue', repo: state.root, token, branch: info?.branch ?? null, mode: rec?.mode ?? null, conflicts, blocked }
}

async function previewMergeAbort(state: RepoState): Promise<MergeAbortPreview> {
  const info = state.operation === 'merge' ? await readMerge(state) : null
  const token = await repoToken(state.absPath, 'merge-abort')
  return {
    op: 'merge-abort',
    repo: state.root,
    token,
    branch: info?.branch ?? null,
    recorded: merges.has(state.root),
    blocked: state.error ? { message: state.error, copy: state.error } : info ? null : { message: 'No merge is in progress here any more.' }
  }
}

async function runMergeAbort(state: RepoState, opts: GitOpRun): Promise<GitOpResult> {
  const p = await previewMergeAbort(state)
  if (p.token !== opts.token) return { ok: false, failure: CHANGED }
  if (p.blocked) return { ok: false, failure: { kind: 'blocked', ...p.blocked } }
  const cwd = state.absPath
  const rec = merges.get(state.root)
  const r = await raw(cwd, ['merge', '--abort'], { env: await opsEnv(cwd), timeoutMs: GIT_LOCAL_TIMEOUT_MS })
  if (r.code !== 0 || r.timedOut) {
    const line = r.timedOut ? 'git did not finish in time.' : lastGitLine(r.stderr)
    return { ok: false, failure: { kind: 'other', message: `git could not abort the merge: ${line}`, detail: line, copy: 'git merge --abort' } }
  }
  merges.delete(state.root)
  const what = p.branch ? `“${p.branch}” did not land` : 'The merge is undone'
  if (!rec) return { ok: true, message: `Back to before — ${what}; git put main back as it was.` }
  const diffs = sameFingerprint(rec.fp, await fingerprint(cwd))
  if (diffs.length === 0) return { ok: true, message: `Back to before — ${what}; main is exactly as it was (checked).` }
  return {
    ok: false,
    failure: {
      kind: 'other',
      message: `The merge was aborted, but the repository is NOT exactly as before it (${diffs.join(', ')}) — something changed it while the merge was stopped. Look at it in a terminal: git status.`,
      copy: 'git status'
    }
  }
}

// ── Remove a landed branch ─────────────────────────────────────────────────────

async function previewRemove(world: BranchWorld, state: RepoState, branch: string): Promise<RemoveLandedPreview> {
  const cwd = state.absPath
  const tip = branch && !branch.startsWith('-') ? await revOf(cwd, `refs/heads/${branch}`) : null
  const main = await mainOf(cwd)
  const mainRev = main ? await revOf(cwd, `refs/heads/${main}`) : null
  const wt = tip ? await worktreeOf(cwd, branch) : null
  const wtStatus = wt ? await checkoutStatus(wt.path) : ''
  const agents = wt ? await world.liveIn(wt.path) : []
  const landed = tip ? await landedOf(cwd, branch, tip, mainRev) : null
  let remoteStays: string | null = null
  let remoteWhere: string | null = null
  for (const r of await remotesOf(cwd)) {
    if (await revOf(cwd, `refs/remotes/${r.name}/${branch}`)) {
      remoteStays = `${r.name}/${branch}`
      const host = remoteHost(r.url)
      remoteWhere = host.kind === 'local' ? remoteLabel(r.url) : host.name
      break
    }
  }
  const token = await repoToken(cwd, `remove\0${branch}\0${tip ?? ''}\0${wt ? await checkoutKey(wt.path) : ''}\0${agents.length}\0${landed?.by ?? ''}`)
  const blocked = await (async (): Promise<GitBlock | null> => {
    if (state.error) return { message: state.error, copy: state.error }
    if (!tip) return { message: `There is no local branch “${branch}” here any more.` }
    if (branch === main) return { message: `That is ${main} itself.` }
    if (!landed) return { message: `“${branch}” has not landed on ${main ?? 'main'} — Pomade removes a branch only when its work is in main.` }
    if (state.branch === branch) return { message: `This checkout is on “${branch}” — switch it to ${main} first.` }
    if (wt && agents.length > 0) return agentBlock(agents, wt.path)
    if (wt?.locked) return { message: `Its worktree is locked (git worktree lock) — unlock it in a terminal first.`, copy: `git worktree unlock ${wt.path}` }
    if (wt && wtStatus) {
      const n = countStatusEntries(wtStatus)
      return {
        message: `Its worktree (${wt.path}) has ${plural(n, 'uncommitted change', 'uncommitted changes')} — commit or discard ${n === 1 ? 'it' : 'them'} there first. Pomade removes only a clean worktree.`
      }
    }
    return null
  })()
  return { op: 'remove-landed', repo: state.root, token, branch, worktree: wt?.path ?? null, landed, remoteStays, remoteWhere, blocked }
}

async function runRemove(world: BranchWorld, state: RepoState, branch: string, opts: GitOpRun): Promise<GitOpResult> {
  const p = await previewRemove(world, state, branch)
  if (p.token !== opts.token) return { ok: false, failure: CHANGED }
  if (p.blocked) return { ok: false, failure: { kind: 'blocked', ...p.blocked } }
  const cwd = state.absPath
  const env = await opsEnv(cwd)
  const tip = (await revOf(cwd, `refs/heads/${branch}`))!
  // Never --force: git itself refuses a worktree with changes or untracked files.
  if (p.worktree) await step(cwd, env, ['worktree', 'remove', p.worktree])
  // Deleted only at the verified tip: a branch that moved since is left alone.
  await step(cwd, env, ['update-ref', '-m', 'pomade: remove landed branch', '-d', `refs/heads/${branch}`, tip])
  await raw(cwd, ['config', '--remove-section', `branch.${branch}`], { env })
  await forgetLanding(cwd, branch)
  const stays = p.remoteStays ? ` ${p.remoteStays} stays on ${p.remoteWhere ?? 'the remote'}.` : ''
  return { ok: true, message: `Removed “${branch}”${p.worktree ? ' and its worktree' : ''} — its work is in main.${stays}` }
}

// ── Rebase a branch onto main ──────────────────────────────────────────────────

async function previewRebaseBranch(world: BranchWorld, state: RepoState, branch: string): Promise<RebaseBranchPreview> {
  const cwd = state.absPath
  const tip = branch && !branch.startsWith('-') ? await revOf(cwd, `refs/heads/${branch}`) : null
  const main = await mainOf(cwd)
  const mainRev = main ? await revOf(cwd, `refs/heads/${main}`) : null
  const wt = tip ? await worktreeOf(cwd, branch) : null
  const agents = wt ? await world.liveIn(wt.path) : []
  const theirs = tip && mainRev ? await count(cwd, `${tip}..${mainRev}`) : 0
  const mine = tip && mainRev ? await count(cwd, `${mainRev}..${tip}`) : 0
  const token = await repoToken(cwd, `rebase-branch\0${branch}\0${tip ?? ''}\0${mainRev ?? ''}\0${wt ? await checkoutKey(wt.path) : ''}\0${agents.length}`)
  const blocked = await (async (): Promise<GitBlock | null> => {
    if (state.error) return { message: state.error, copy: state.error }
    if (!main || !mainRev) return { message: 'There is no main branch here to rebase onto.' }
    if (!tip) return { message: `There is no local branch “${branch}” here.` }
    if (branch === main) return { message: `That is ${main} itself.` }
    if (state.branch === branch) return { message: `“${branch}” is this checkout’s branch — ${world.unattended ? `only a branch it is not on is rebased here: switch it to ${main} first` : 'use ⋯ › Rebase onto main'}.` }
    if (theirs === 0) return { message: `“${branch}” is on top of ${main} already — nothing to rebase.`, why: 'nothing' }
    if (wt && agents.length > 0) return agentBlock(agents, wt.path)
    if (wt) {
      const busy = await inProgress(wt.path)
      if (busy) return inProgressBlock(busy)
      const n = countStatusEntries(await checkoutStatus(wt.path))
      if (n > 0) {
        return {
          message: `Its worktree (${wt.path}) has ${plural(n, 'uncommitted change', 'uncommitted changes')}. Commit or discard them there first — Pomade rebases only with nothing uncommitted, so it can always put everything back exactly.`
        }
      }
    }
    if (mine > 0 && !(await hasIdentity(cwd))) return identityBlock()
    return null
  })()
  return { op: 'rebase-branch', repo: state.root, token, branch, target: main, theirs, mine, worktree: wt?.path ?? null, blocked }
}

async function runRebaseBranch(world: BranchWorld, state: RepoState, branch: string, opts: GitOpRun): Promise<GitOpResult> {
  const p = await previewRebaseBranch(world, state, branch)
  if (p.token !== opts.token) return { ok: false, failure: CHANGED }
  if (p.blocked || !p.target) return { ok: false, failure: { kind: 'blocked', ...(p.blocked ?? { message: 'Nothing to rebase onto.' }) } }
  const cwd = state.absPath
  const env = await opsEnv(cwd)
  // No worktree: a temporary one outside the repository, removed afterwards — this checkout and
  // every other stay as they are.
  let temp: string | null = null
  let where = p.worktree
  if (!where) {
    temp = await fsp.mkdtemp(join(tmpdir(), 'pomade-rebase-'))
    where = join(temp, worktreeSlug(branch))
  }
  try {
    if (temp) await step(cwd, env, ['worktree', 'add', '-q', where, branch])
    const fp = await fingerprint(where)
    const ignored = await ignoredOverwrites(where, [`HEAD...refs/heads/${p.target}`], `Rebasing “${branch}”`)
    if (ignored) return { ok: false, failure: { kind: 'blocked', message: ignored } }
    const r = await raw(where, ['rebase', '--rebase-merges', '--no-autostash', '--no-update-refs', `refs/heads/${p.target}`], {
      env,
      timeoutMs: GIT_LOCAL_TIMEOUT_MS
    })
    if (r.code === 0 && !r.timedOut) {
      return { ok: true, message: `Put “${branch}”’s ${plural(p.mine, 'commit', 'commits')} on top of ${p.target} (${plural(p.theirs, 'new commit', 'new commits')}).` }
    }
    const conflicts = await conflictedPaths(where)
    const line = r.timedOut ? 'git did not finish in time.' : lastGitLine(`${r.stderr}\n${r.stdout}`)
    if ((await operationOf(where)) === 'rebase') await raw(where, ['rebase', '--abort'], { env, timeoutMs: GIT_LOCAL_TIMEOUT_MS })
    const diffs = sameFingerprint(fp, await fingerprint(where))
    const what =
      conflicts.length > 0
        ? `${p.target}’s changes conflict with “${branch}”’s${world.unattended ? inFiles(conflicts) : ` in ${list(conflicts)}`}`
        : `Rebasing “${branch}” failed (${line})`
    if (diffs.length > 0) {
      return {
        ok: false,
        failure: {
          kind: 'conflict',
          restored: false,
          files: conflicts,
          message: `${what}, and Pomade could NOT put everything back exactly (${diffs.join(', ')}). Look at it in a terminal: git -C ${where} status.`,
          copy: `git -C ${where} status`,
          detail: line
        }
      }
    }
    return {
      ok: false,
      failure: {
        kind: 'conflict',
        restored: true,
        files: conflicts,
        message:
          conflicts.length > 0 && !world.unattended
            ? `${what}. Nothing was changed — “${branch}” is exactly as before. Merge it into ${p.target} instead (a merge conflict opens the conflict tab), or rebase it in a terminal there.`
            : `${what}. Nothing was changed — “${branch}” is exactly as before.`,
        detail: line,
        copy: line
      }
    }
  } finally {
    if (temp) {
      await raw(cwd, ['worktree', 'remove', where], { env })
      await fsp.rm(temp, { recursive: true, force: true })
      await raw(cwd, ['worktree', 'prune'], { env })
    }
  }
}

// ── Dispatch ───────────────────────────────────────────────────────────────────

function str(x: unknown): string {
  return typeof x === 'string' ? x.trim() : ''
}

function modeOf(x: unknown): LandMode {
  return x === 'merge' ? 'merge' : 'squash'
}

export async function branchesPreview(world: BranchWorld, state: RepoState, req: BranchRequest): Promise<GitOpPreview> {
  switch (req.op) {
    case 'worktree-add':
      return previewWorktreeAdd(world, state, str(req.branch))
    case 'merge-branch':
      return previewMerge(world, state, str(req.branch), modeOf(req.mode))
    case 'merge-continue':
      return previewMergeContinue(state)
    case 'merge-abort':
      return previewMergeAbort(state)
    case 'remove-landed':
      return previewRemove(world, state, str(req.branch))
    case 'rebase-branch':
      return previewRebaseBranch(world, state, str(req.branch))
  }
}

export async function branchesRun(world: BranchWorld, state: RepoState, req: BranchRequest, run: GitOpRun): Promise<GitOpResult> {
  switch (req.op) {
    case 'worktree-add':
      return runWorktreeAdd(world, state, str(req.branch), run)
    case 'merge-branch':
      return runMerge(world, state, str(req.branch), modeOf(req.mode), run)
    case 'merge-continue': {
      const p = await previewMergeContinue(state)
      if (p.token !== run.token) return { ok: false, failure: CHANGED }
      if (p.blocked) return { ok: false, failure: { kind: 'blocked', ...p.blocked } }
      return finishMerge(state, await opsEnv(state.absPath))
    }
    case 'merge-abort':
      return runMergeAbort(state, run)
    case 'remove-landed':
      return runRemove(world, state, str(req.branch), run)
    case 'rebase-branch':
      return runRebaseBranch(world, state, str(req.branch), run)
  }
}

export function isBranchRequest(req: { op: string }): req is BranchRequest {
  return BRANCH_OPS.has(req.op)
}
