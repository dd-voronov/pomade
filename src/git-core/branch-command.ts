// Pomade — git-core: `pomade-git`'s operations on branches and worktrees — worktree, rebase, merge,
// remove, list (docs/modules/git/pomade-git.md). They are the Git panel's own operations
// (git-core/branches.ts), run unattended: what the panel refuses is refused here with its words, and
// where the panel stops a merge for a person to solve a conflict, everything is put back and the run
// fails, naming the files.
//
//   - They work on the repository's own checkout, also when a worktree of it is named: that is
//     where a merge lands, and whose lock the Git panel takes. Merge, rebase and remove hold the
//     lock of the branch's worktree too, so a `pomade-git` run in that folder is never crossed.
//   - `remove` also refuses a worktree the command, or the agent that runs it, stands in.

import { promises as fs } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'

import type { GitBranchEntry, GitBranchList, GitBranchOp, GitBranchResult, GitBranchStep, GitBranchStepName, GitRunStatus } from 'pomade-kit/protocol'

import { parseWorktrees, squashMessage, type InProgressRow } from '@shared/git-branches'
import type { GitBlock, GitFailure, GitOpResult } from '@shared/git-ops'
import { joinRel, type RepoState } from '@shared/git-state'
import { canonicalRelPath } from '@shared/paths'

import { isAtOrBelow } from './agent-processes'
import {
  branchesPreview,
  branchesRun,
  landedOf,
  mainOf,
  plural,
  previewWorktreeAdd,
  readLocalRows,
  resolveBranch,
  revOf,
  runWorktreeAdd,
  worktreeOf,
  type BranchWorld
} from './branches'
import type { CommandDeps, ParsedArgs, RepoRef } from './command'
import { otherAgents, otherAgentsIn, type AgentProbe } from './live-agents'
import { readOk } from './rails'
import { discoverRepos, readRemotes, readRepoState } from './repo-state'

export type BranchArgs = ParsedArgs & { op: GitBranchOp }

class BranchRun {
  readonly steps: GitBranchStep[] = []
  commit: string | null = null
  worktree: string | null = null
  conflicts: string[] = []
  list: GitBranchList | null = null
  constructor(
    readonly op: GitBranchOp,
    readonly repo: RepoRef,
    public branch: string | null
  ) {}
  step(step: GitBranchStepName, outcome: GitRunStatus, detail: string): void {
    this.steps.push({ step, outcome, detail })
  }
  end(status: GitRunStatus, reason: string | null = null): GitBranchResult {
    const { steps, commit, branch, worktree, conflicts, list } = this
    return { repo: this.repo.name, path: this.repo.path, op: this.op, status, reason, steps, commit, branch, worktree, conflicts, list }
  }
}

/** A run that ended before it could start: a repo not found, or busy. */
export function branchResult(op: GitBranchOp, repo: RepoRef, branch: string | null, status: GitRunStatus, reason: string): GitBranchResult {
  return new BranchRun(op, repo, branch).end(status, reason)
}

/** The repository's own checkout: `repo` itself, or the one the linked worktree `repo` belongs to. */
export async function ownCheckout(repo: RepoRef): Promise<RepoRef | { error: string }> {
  const dirs = (await readOk(repo.path, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir']))?.trim().split('\n') ?? []
  if (dirs.length < 2 || dirs[0] === dirs[1]) return repo
  const first = parseWorktrees((await readOk(repo.path, ['worktree', 'list', '--porcelain'])) ?? '')[0]
  if (!first || first.bare) return { error: `${repo.path} is a worktree of a repository with no checkout of its own — there is nowhere to land on main.` }
  const path = await fs.realpath(first.path).catch(() => first.path)
  return { name: basename(path), path }
}

/** The worktree that holds the run's branch, which merge, rebase and remove lock as well. */
export async function lockedWorktree(args: BranchArgs, repo: RepoRef): Promise<string | null> {
  if (args.op === 'worktree' || args.op === 'list' || !args.branch) return null
  return (await worktreeOf(repo.path, args.branch))?.path ?? null
}

/** The repo's state with its place in `workspace` (as the Git panel has it), or on its own when it is
 *  outside. */
async function stateIn(repo: RepoRef, workspace: string | null): Promise<RepoState> {
  const rel = workspace === null ? '..' : relative(workspace, repo.path).split(sep).join('/')
  const inside = workspace !== null && rel !== '..' && !rel.startsWith('../')
  const [base, root] = inside ? [workspace, rel] : [repo.path, '']
  const nested = (await discoverRepos(repo.path)).map((r) => joinRel(root, r))
  return readRepoState(base, root, [...new Set([root, ...nested])], readRemotes(base, root))
}

/** The workspace's project folders, as Pomade saved them (`.pomade/workspace.json`). */
async function projectRootsOf(workspace: string | null): Promise<string[]> {
  if (workspace === null) return []
  try {
    const config = JSON.parse(await fs.readFile(join(workspace, '.pomade', 'workspace.json'), 'utf8')) as { projects?: { rootPath?: unknown }[] }
    return (config.projects ?? []).map((p) => p.rootPath).filter((p): p is string => typeof p === 'string').map(canonicalRelPath)
  } catch {
    return []
  }
}

/** An operation's message as a step's detail: `Landed “x” on main.` → `landed “x” on main`. */
function phrase(message: string): string {
  return `${message[0].toLowerCase()}${message.slice(1)}`.replace(/\.$/, '')
}

/** How to go on after a conflict. */
function solveIt(run: BranchRun, main: string): string {
  const where = run.worktree ? `in its worktree (${run.worktree})` : `in a worktree of it (pomade-git worktree ${run.repo.name} ${run.branch})`
  return ` Solve it ${where}: git rebase ${main}, then pomade-git merge again.`
}

function failed(run: BranchRun, step: GitBranchStepName, failure: GitFailure, main: string | null = null): GitBranchResult {
  run.conflicts = failure.files ?? []
  const message = failure.kind === 'changed' ? 'The repository, or who works in it, changed while this started. Nothing was done — run it again.' : failure.message
  run.step(step, 'failed', run.conflicts.length > 0 ? `conflict in ${run.conflicts.join(', ')}` : message)
  return run.end('failed', `${message}${run.conflicts.length > 0 && failure.restored && main ? solveIt(run, main) : ''}`)
}

/** What a preview refused: skipped for an agent at work, failed for the rest. */
function refused(run: BranchRun, step: GitBranchStepName, block: GitBlock): GitBranchResult {
  if (block.why === 'agents') {
    run.step('agents', 'skipped', block.message)
    return run.end('skipped', 'agent working')
  }
  run.step(step, 'failed', block.message)
  return run.end('failed', block.message)
}

const NO_AGENT = 'no agent working here'

async function worktree(run: BranchRun, args: BranchArgs, world: BranchWorld, state: RepoState): Promise<GitBranchResult> {
  const branch = args.branch!
  const create = args.create === true
  const p = await previewWorktreeAdd(world, state, branch, create)
  run.branch = p.local ?? branch
  if (p.blocked) {
    const hint = !create && !(await resolveBranch(state.absPath, branch)) ? ' Add --new to make it from main.' : ''
    return refused(run, 'worktree', { ...p.blocked, message: `${p.blocked.message}${hint}` })
  }
  const r = await runWorktreeAdd(world, state, branch, { token: p.token }, create)
  if (!r.ok) return failed(run, 'worktree', r.failure)
  run.worktree = r.worktree ?? p.path
  if (create || p.local) {
    const at = (await readOk(state.absPath, ['rev-parse', '--short', `refs/heads/${run.branch}`]))?.trim() ?? ''
    run.step('branch', 'done', create ? `made “${run.branch}” from ${await mainOf(state.absPath)} (${at})` : `made “${run.branch}” following ${branch} (${at})`)
  }
  run.step('worktree', 'done', phrase(r.message))
  return run.end('done')
}

async function rebase(run: BranchRun, world: BranchWorld, state: RepoState): Promise<GitBranchResult> {
  const req = { op: 'rebase-branch', branch: run.branch! } as const
  const p = await branchesPreview(world, state, req)
  if (p.blocked?.why === 'nothing') {
    run.step('rebase', 'skipped', phrase(p.blocked.message))
    return run.end('done')
  }
  if (p.blocked) return refused(run, 'rebase', p.blocked)
  run.step('agents', 'done', NO_AGENT)
  const r = await branchesRun(world, state, req, { token: p.token })
  if (!r.ok) return failed(run, 'rebase', r.failure, await mainOf(state.absPath))
  run.step('rebase', 'done', phrase(r.message))
  return run.end('done')
}

async function merge(run: BranchRun, args: BranchArgs, world: BranchWorld, state: RepoState): Promise<GitBranchResult> {
  const cwd = state.absPath
  const branch = run.branch!
  const main = await mainOf(cwd)
  const target = await resolveBranch(cwd, branch)
  // Merged again, a squashed branch would land its changes twice: say it is there already.
  if (main && target && !target.remote && branch !== main) {
    const landed = await landedOf(cwd, branch, target.tip, await revOf(cwd, `refs/heads/${main}`))
    if (landed) {
      run.step('merge', 'skipped', landed.by === 'squash' ? `“${branch}” is on ${main} already, as ${landed.commit}` : `“${branch}” has nothing ${main} doesn’t have`)
      return run.end('done')
    }
  }
  const req = { op: 'merge-branch', branch, mode: args.mergeCommit ? 'merge' : 'squash' } as const
  const p = await branchesPreview(world, state, req)
  if (p.op !== 'merge-branch') throw new Error('Not a merge.')
  if (p.blocked?.why === 'nothing') {
    run.step('merge', 'skipped', phrase(p.blocked.message))
    return run.end('done')
  }
  if (p.blocked) return refused(run, 'merge', p.blocked)
  run.step('agents', 'done', NO_AGENT)
  const r = await branchesRun(world, state, req, { token: p.token, message: args.message ?? squashMessage(branch, p.subjects) })
  if (!r.ok) return failed(run, 'merge', r.failure, main)
  run.commit = await revOf(cwd, 'HEAD')
  const removable = target?.remote || (await landedOf(cwd, branch, target?.tip ?? '', run.commit)) !== null
  run.step('merge', 'done', `${phrase(r.message)}${removable ? '' : ' — the landing could not be recorded, so remove will refuse this branch'}`)
  return run.end('done')
}

async function remove(run: BranchRun, deps: CommandDeps, agents: AgentProbe, world: BranchWorld, state: RepoState): Promise<GitBranchResult> {
  const cwd = state.absPath
  const req = { op: 'remove-landed', branch: run.branch! } as const
  if (run.worktree) {
    for (const folder of [deps.cwd, ...(await otherAgents(agents, run.worktree)).callers]) {
      if (await isAtOrBelow(folder, run.worktree)) {
        return refused(run, 'worktree', { message: `Its worktree (${run.worktree}) is the folder you work in — run this from another folder, such as ${cwd}.` })
      }
    }
  }
  const p = await branchesPreview(world, state, req)
  if (p.blocked) return refused(run, 'branch', p.blocked)
  run.step('agents', 'done', NO_AGENT)
  let r: GitOpResult
  try {
    r = await branchesRun(world, state, req, { token: p.token })
  } finally {
    // Said also when deleting the branch then failed.
    if (run.worktree && !(await worktreeOf(cwd, run.branch!))) run.step('worktree', 'done', `removed ${run.worktree}`)
  }
  if (!r.ok) return failed(run, 'branch', r.failure)
  run.step('branch', 'done', phrase(r.message))
  return run.end('done')
}

const ids = (agents: readonly { agentId: string }[]): string[] => [...new Set(agents.map((a) => a.agentId))]

function entryOf(row: InProgressRow): GitBranchEntry {
  const { branch, tip, current, ahead, behind, uncommitted, landed } = row
  return { branch, tip, worktree: row.path, current, ahead, behind, uncommitted, landed, agents: ids(row.agents) }
}

async function list(run: BranchRun, world: BranchWorld, state: RepoState): Promise<GitBranchResult> {
  if (state.error) return refused(run, 'list', { message: state.error })
  const { main, checkout, rows } = await readLocalRows(world, state, { merged: true })
  run.list = {
    main,
    checkout: { branch: state.branch, uncommitted: state.changes.length, agents: ids(checkout) },
    branches: rows.sort((a, z) => z.activity - a.activity).map(entryOf)
  }
  run.step('list', 'done', `${plural(rows.length, 'branch or worktree', 'branches and worktrees')} besides ${main ?? 'main'}`)
  return run.end('done')
}

/** Run the operation on `repo` (its own checkout), holding its lock. */
export async function runBranchOp(repo: RepoRef, args: BranchArgs, deps: CommandDeps, agents: AgentProbe, workspace: string | null): Promise<GitBranchResult> {
  const ws = workspace === null ? null : await fs.realpath(workspace).catch(() => workspace)
  const run = new BranchRun(args.op, repo, args.branch ?? null)
  const world: BranchWorld = {
    liveIn: (folder) => otherAgentsIn(agents, folder),
    projectRoots: () => projectRootsOf(ws),
    unattended: true
  }
  const state = await stateIn(repo, ws)
  if (args.op === 'worktree') return worktree(run, args, world, state)
  if (args.op === 'list') return list(run, world, state)
  run.worktree = await lockedWorktree(args, repo)
  if (args.op === 'rebase') return rebase(run, world, state)
  if (args.op === 'merge') return merge(run, args, world, state)
  return remove(run, deps, agents, world, state)
}

/** `list`'s lines: the repo's own checkout, then one per branch. */
export function describeList(found: GitBranchList): string[] {
  const facts = (b: { uncommitted: number; agents: string[] }): string[] => [
    ...(b.uncommitted > 0 ? [`${b.uncommitted} uncommitted`] : []),
    ...(b.agents.length > 0 ? [`agent working: ${b.agents.join(', ')}`] : [])
  ]
  const own = found.checkout
  return [
    `  checkout on ${own.branch ?? 'a detached commit'}${facts(own).map((f) => ` · ${f}`).join('')}`,
    ...found.branches.map((b) =>
      [
        `  ${b.branch ?? `(detached at ${b.tip.slice(0, 7)})`}`,
        `${b.ahead} ahead`,
        `${b.behind} behind`,
        ...facts(b),
        ...(b.landed ? ['landed'] : []),
        ...(b.current ? ['checked out here'] : []),
        ...(b.worktree ? [b.worktree] : [])
      ].join(' · ')
    )
  ]
}
