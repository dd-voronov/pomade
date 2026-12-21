// Pomade — E-041: branches and worktrees (main process; no Electron). The Git panel's In progress
// list and the branch tab's reads; the operations on a branch — Check out to a worktree, Merge into
// main, Remove a landed branch and its worktree, Rebase a branch onto main — are git-core's
// (`git-core/branches.ts`, shared with the `pomade-git` command, with their safety rails), run
// through git-ops.ts (`preview` / `runOp`) with what this process knows: which agents are live
// (`agents-live.ts`, injected by git-service.ts) and the workspace's projects.
//
// Each local row also names the agent session working on it, when the agents app answers
// (E-043, `agent-sessions.ts`, injected): a worktree by its folder, a branch by the repository's
// folder and its name.
//
//   readInProgress(repo) / readBranch(repo, branch)          the panel's list (with which branches the
//                                                            remote fetches, git-fetch-scope.ts), the branch tab
//   branchesPreview(state, req) / branchesRun(state, req, run) the operations, for git-ops.ts
//   agentsWorkingInCheckout(cwd)                              what git-operator.ts and git-ops.ts ask
//                                                            before an operation rewrites the checkout

import {
  BRANCH_COMMITS_LIMIT,
  fetchScopeOf,
  pickRemoteBranches,
  pullRequestUrl,
  type BranchDetails,
  type BranchSession,
  type InProgress,
  type InProgressRequest,
  type InProgressRow,
  type LiveAgent,
  type PullRequestLink,
  type RemoteFetch,
  type RemoteRef
} from '@shared/git-branches'
import { COMMIT_FILES_LIMIT, LOG_FORMAT, parseCommitFiles, parseLog } from '@shared/git-history'
import { remoteHost, type GitOpPreview, type GitOpResult, type GitOpRun } from '@shared/git-ops'
import { joinRel, type GitRemote, type RepoState } from '@shared/git-state'

import * as core from '../git-core/branches'
import { aheadBehind, count, mainOf, readLocalRows, resolveBranch, revOf, type BranchRequest, type BranchWorld } from '../git-core/branches'
import { fetchRefspecs, fetchRemoteOf, readOk, remotesOf, stateOf } from './git-run'

// ── What the Electron side hands in ────────────────────────────────────────────

let liveCheck: (folder: string) => Promise<LiveAgent[]> = async () => []
let sessionLookup: (folder: string, branch: string | null) => Promise<BranchSession | null> = async () => null
let projectRoots: () => Promise<readonly string[]> = async () => []

/** "Is an agent live in this folder?" — `agents-live.ts` `agentsLiveIn`. */
export function setLiveAgentsCheck(fn: (folder: string) => Promise<LiveAgent[]>): void {
  liveCheck = fn
}

/** "Which agent session works here?" — `agent-sessions.ts` `branchSession`. */
export function setSessionLookup(fn: (folder: string, branch: string | null) => Promise<BranchSession | null>): void {
  sessionLookup = fn
}

/** The workspace's project folders (workspace-relative): Check out to a worktree makes its folder in
 *  the project that holds the repository (`@shared/worktree-folders`). */
export function setProjectRoots(fn: () => Promise<readonly string[]>): void {
  projectRoots = fn
}

/** The Git panel's side of the shared operations: a person is there to finish what stops. */
const panel: BranchWorld = {
  liveIn: (folder) => liveCheck(folder),
  projectRoots: () => projectRoots(),
  unattended: false
}

/** Busy agents in the repository's own checkout at `cwd` (git-core/branches.ts). */
export function agentsWorkingInCheckout(cwd: string): Promise<LiveAgent[]> {
  return core.agentsWorkingInCheckout(panel, cwd)
}

export function branchesPreview(state: RepoState, req: BranchRequest): Promise<GitOpPreview> {
  return core.branchesPreview(panel, state, req)
}

export function branchesRun(state: RepoState, req: BranchRequest, run: GitOpRun): Promise<GitOpResult> {
  return core.branchesRun(panel, state, req, run)
}

// ── Small facts ────────────────────────────────────────────────────────────────
/** The remote a branch would be on: its upstream's remote, else `origin`, else the only one. */
async function prLink(
  cwd: string,
  remotes: readonly GitRemote[],
  branch: string,
  upstream: string | null,
  remoteRow: string | null,
  main: string
): Promise<PullRequestLink | null> {
  if (remotes.length === 0) return null
  let remote = remotes.find((r) => remoteRow?.startsWith(`${r.name}/`)) ?? null
  let onRemote: string | null = remoteRow ? remoteRow.slice((remote?.name.length ?? 0) + 1) : null
  if (!remote && upstream) {
    remote = remotes.filter((r) => upstream.startsWith(`${r.name}/`)).sort((a, z) => z.name.length - a.name.length)[0] ?? null
    if (remote) onRemote = upstream.slice(remote.name.length + 1)
  }
  if (!remote) {
    remote = remotes.find((r) => r.name === 'origin') ?? remotes[0]
    if (await revOf(cwd, `refs/remotes/${remote.name}/${branch}`)) onRemote = branch
  }
  const host = remoteHost(remote.url)
  if (host.kind !== 'github' && host.kind !== 'gitlab') return null
  if (!pullRequestUrl(remote.url, 'b', main)) return null
  return { host: host.kind === 'github' ? 'GitHub' : 'GitLab', url: onRemote ? pullRequestUrl(remote.url, onRemote, main) : null }
}

/** `fn` over `items`, at most `limit` at once; results in `items`' order. */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/** Remote rows read at once: each is a `rev-list` and, on a github.com or GitLab remote, a ref check. */
const REMOTE_READS = 8

// ── In progress ────────────────────────────────────────────────────────────────

/** The repo view's In progress: every linked worktree, every local branch main does not have
 *  (except those a worktree holds — their worktree's row stands for them), then the branches only
 *  on a remote that main does not have — yours, and the others as `pickRemoteBranches` decides.
 *  One `for-each-ref --no-merged` lists the remote ones; only the listed rows read anything more. */
export async function readInProgress(repo: unknown, request: unknown = {}): Promise<InProgress> {
  const req = requestOf(request)
  const state = await stateOf(repo)
  const cwd = state.absPath
  const remoteList = await remotesOf(cwd)
  const { main, mainRev, checkout, rows: local, names: localNames } = await readLocalRows(panel, state)
  if (main) {
    for (const row of local) if (row.branch) row.pr = await prLink(cwd, remoteList, row.branch, row.upstream, null, main)
  }

  const refs = await remoteRefs(cwd, main, remoteList, localNames)
  const picked = pickRemoteBranches(refs, await userEmail(cwd), req)
  const fetchRemote = fetchRemoteOf(state, remoteList)
  const fetch: RemoteFetch | null = fetchRemote
    ? {
        remote: fetchRemote.name,
        mode: fetchScopeOf(fetchRemote.name, await fetchRefspecs(cwd, fetchRemote.name)).mode,
        branches: refs.filter((r) => r.name.startsWith(`${fetchRemote.name}/`)).length
      }
    : null
  const remoteRows = await mapLimit([...picked.yours, ...picked.others], REMOTE_READS, async (r): Promise<InProgressRow> => {
    const remote = remoteList.filter((x) => r.name.startsWith(`${x.name}/`)).sort((a, z) => z.name.length - a.name.length)[0]
    const short = r.name.slice((remote?.name.length ?? 0) + 1)
    const { ahead, behind } = await aheadBehind(cwd, mainRev, r.tip)
    return {
      kind: 'remote',
      branch: r.name,
      tip: r.tip,
      path: null,
      ahead,
      behind,
      activity: r.date,
      subject: r.subject,
      uncommitted: 0,
      current: false,
      agents: [],
      session: null,
      upstream: null,
      pr: main ? await prLink(cwd, remoteList, short, null, r.name, main) : null,
      landed: false,
      yours: picked.yours.includes(r)
    }
  })
  await Promise.all(
    local.map(async (row) => {
      if (row.kind === 'worktree' && row.path) row.session = await sessionLookup(row.path, null)
      else if (row.kind === 'branch' && row.branch) row.session = await sessionLookup(cwd, row.branch)
    })
  )
  const newest = (a: InProgressRow, z: InProgressRow): number => z.activity - a.activity
  return { repo: state.root, main, checkout, rows: [...local.sort(newest), ...remoteRows], remote: picked.summary, fetch }
}

function requestOf(x: unknown): InProgressRequest {
  const others = (x as InProgressRequest | null)?.others
  return others && typeof others === 'object' ? { others: { query: typeof others.query === 'string' ? others.query : '' } } : {}
}

/** The repository's `user.email` (its own config, then the global one); null when unset. */
export async function userEmail(cwd: string): Promise<string | null> {
  return (await readOk(cwd, ['config', '--get', 'user.email']))?.trim() || null
}

/** Every branch only on a remote that main does not have, in one `for-each-ref`: not a remote's
 *  HEAD, not main, not one with a local branch of the same name (the local row stands for it). */
async function remoteRefs(cwd: string, main: string | null, remotes: readonly GitRemote[], localNames: ReadonlySet<string>): Promise<RemoteRef[]> {
  const fmt = '--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(authoremail)%00%(committeremail)%00%(subject)'
  const args = ['for-each-ref', fmt, ...(main ? [`--no-merged=refs/heads/${main}`] : []), 'refs/remotes']
  const names = remotes.map((r) => r.name).sort((a, z) => z.length - a.length)
  const out: RemoteRef[] = []
  for (const l of ((await readOk(cwd, args)) ?? '').split('\n')) {
    if (!l) continue
    const [ref, tip, date, author, committer, subject] = l.split('\0')
    const name = ref.slice('refs/remotes/'.length)
    if (name.endsWith('/HEAD')) continue
    const remote = names.find((x) => name.startsWith(`${x}/`))
    if (!remote) continue
    const short = name.slice(remote.length + 1)
    if (short === main || localNames.has(short)) continue
    const strip = (e: string | undefined): string => (e ?? '').replace(/^<|>$/g, '')
    out.push({ name, tip, date: Number(date) * 1000 || 0, subject: subject ?? '', emails: [strip(author), strip(committer)].filter(Boolean) })
  }
  return out
}

/** The branch tab: `main..branch` and the total change against where it left main. */
export async function readBranch(repo: unknown, branch: unknown): Promise<BranchDetails> {
  const state = await stateOf(repo)
  const cwd = state.absPath
  const name = typeof branch === 'string' ? branch : ''
  const target = await resolveBranch(cwd, name)
  if (!target) throw new Error(`There is no branch “${name}” here any more.`)
  const main = await mainOf(cwd)
  const mainRev = main ? await revOf(cwd, `refs/heads/${main}`) : null
  const mergeBase = mainRev ? ((await readOk(cwd, ['merge-base', mainRev, target.tip]))?.trim() || null) : null
  const range = mainRev ? [target.tip, `^${mainRev}`] : [target.tip]
  const total = await count(cwd, mainRev ? `${mainRev}..${target.tip}` : target.tip)
  const commits = parseLog((await readOk(cwd, ['log', LOG_FORMAT, `--max-count=${BRANCH_COMMITS_LIMIT}`, ...range, '--'])) ?? '')
  let files: BranchDetails['files'] = []
  let totalFiles: number | undefined
  if (mergeBase) {
    const args = ['diff', '-z', '-M', mergeBase, target.tip]
    const [nameStatus, numstat] = await Promise.all([readOk(cwd, [...args, '--name-status']), readOk(cwd, [...args, '--numstat'])])
    const all = parseCommitFiles(nameStatus ?? '', numstat ?? '').map((f) => ({
      ...f,
      path: joinRel(state.root, f.path),
      ...(f.from ? { from: joinRel(state.root, f.from) } : {})
    }))
    files = all.slice(0, COMMIT_FILES_LIMIT)
    if (all.length > COMMIT_FILES_LIMIT) totalFiles = all.length
  }
  return {
    repo: state.root,
    branch: name,
    main,
    tip: target.tip,
    base: mergeBase,
    commits,
    more: Math.max(0, total - commits.length),
    files,
    ...(totalFiles === undefined ? {} : { totalFiles })
  }
}
