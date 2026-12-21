// Pomade — E-039: git operations that change a repository (main process). The model, the wording
// and the limits live in shared/git-ops.ts; the rails every operation runs on in git-run.ts; E-040's
// operator layer (staging, branches, fetch, pull, publish, rebase, conflicts) in git-operator.ts;
// E-041's branch operations in git-core/branches.ts (through git-branches.ts); which branches a remote fetches in git-fetch-scope.ts.
// This module is the one entry: `preview` and `runOp` dispatch every operation.
//
//   preview(repo, request)       read-only: exactly what `run` will do, or why it cannot (`blocked`)
//   run(repo, request, {token})  does it — only while the repo is as the preview saw it
//   folderInfo(rel) / initRepo   the project dialog's "Track with git"
//
// Safety rails, all enforced here:
//   - One operation at a time per repo (`withRepoLock`); a second one is refused in plain words.
//     The quiet background fetch is the exception: it gives way to any operation the user asks for.
//   - Never force, never `reset --hard`, never delete a branch that has not landed, never `clean`.
//     The only history change is Undo last commit on an UNPUSHED commit (`reset --soft`: only the branch pointer
//     moves; index and files stay byte-identical). A pushed commit is reverted instead.
//   - git never waits for a password or a prompt: GIT_TERMINAL_PROMPT=0, ssh in BatchMode (the
//     user's own ssh command and ~/.ssh/config are kept), every step bounded in time, stdin closed.
//     Pomade stores no credentials; the system git uses whatever auth works in a terminal.
//   - "Get their changes, then push" waits while an agent is busy in the checkout (git-branches.ts
//     `agentsWorkingInCheckout`), and runs only on a clean working tree, so a conflict can always be
//     aborted back to exactly the state before (HEAD, branch, index, status) — and that is checked.
//   - Discard keeps what it removes for 7 days BEFORE touching a file; when keeping fails, nothing is
//     discarded (git-discard.ts).

import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'

import {
  GIT_LOCAL_TIMEOUT_MS,
  GIT_NET_TIMEOUT_MS,
  GIT_OP_TITLE,
  classifyGitError,
  identityBlock,
  identityFailure,
  opTitle,
  remoteHost,
  remoteUrlProblem,
  targetLabel,
  timeoutFailure,
  type CommitPushPreview,
  type ConnectPreview,
  type ErrorContext,
  type FolderGitInfo,
  type GitBlock,
  type GitOpPreview,
  type GitOpRequest,
  type GitOpResult,
  type GitOpRun,
  type InitRepoResult,
  type SyncPreview,
  type UndoPreview
} from '@shared/git-ops'
import { pickRemoteUrl, type RepoState } from '@shared/git-state'

import {
  CHANGED,
  StepFailure,
  fetchFrom,
  hasIdentity,
  inProgress,
  inProgressBlock,
  isBlock,
  opsEnv,
  pushPlan,
  pushTargetOf,
  pushTo,
  raw,
  readOk,
  remotesOf,
  repoToken,
  shortHead,
  stateOf,
  step,
  withRepoLock
} from './git-run'
import { agentBlock, isBranchRequest } from '../git-core/branches'
import { agentsWorkingInCheckout, branchesPreview, branchesRun } from './git-branches'
import { commitAll } from '../git-core/commit'
import { previewDiscard, runDiscard } from './git-discard'
import { fetchScopePreview, fetchScopeRun, isFetchScopeRequest } from './git-fetch-scope'
import { operatorPreview, operatorRun, rebaseOnto } from './git-operator'
import { gitState, readRemotes } from './git-state'
import { abs, pathExists, requireRoot } from './ws-path'

// ── Previews ────────────────────────────────────────────────────────────────

async function previewCommitPush(state: RepoState, wantPush: boolean): Promise<CommitPushPreview> {
  const cwd = state.absPath
  const { target, ahead } = await pushPlan(state)
  const push = isBlock(target) ? null : target
  const files = state.changes.length
  const pushes = wantPush && push !== null
  const base = {
    op: 'commit-push' as const,
    repo: state.root,
    files,
    branch: state.branch,
    push,
    pushes,
    pushCommits: ahead + (files > 0 ? 1 : 0),
    behind: push && !push.setUpstream ? state.behind : 0
  }
  const token = await repoToken(cwd, `${state.upstream ?? ''}\0${push ? `${push.remote}\0${push.url}` : ''}`)
  const blocked = await (async (): Promise<GitBlock | null> => {
    if (state.error) return { message: state.error, copy: state.error }
    const busy = await inProgress(cwd)
    if (busy) return inProgressBlock(busy)
    if (state.branch === null) {
      return {
        message: 'This repository is not on a branch (detached HEAD) — Pomade commits only on a branch. Switch to one in a terminal, e.g. git switch main.',
        copy: 'git switch main'
      }
    }
    if (isBlock(target) && wantPush) return target
    if (files === 0 && (!pushes || base.pushCommits === 0)) return { message: pushes ? 'Nothing to commit or push — everything is on the remote.' : 'Nothing to commit.' }
    if (files === 0 && base.behind > 0 && push) {
      return {
        message: `${push.remote}/${push.branch} has ${base.behind === 1 ? '1 commit' : `${base.behind} commits`} you don’t have yet — get their changes first, or the push is turned down.`
      }
    }
    if (files > 0 && !(await hasIdentity(cwd))) return identityBlock()
    return null
  })()
  return { ...base, token, blocked }
}

async function previewSync(state: RepoState): Promise<SyncPreview> {
  const cwd = state.absPath
  const remotes = await remotesOf(cwd)
  const target = pushTargetOf(state, remotes)
  const push = isBlock(target) ? null : target
  const here = await agentsWorkingInCheckout(cwd)
  const token = await repoToken(cwd, `${state.upstream ?? ''}\0${here.length}`)
  const blocked = await (async (): Promise<GitBlock | null> => {
    if (state.error) return { message: state.error, copy: state.error }
    const busy = await inProgress(cwd)
    if (busy) return inProgressBlock(busy)
    if (state.branch === null) return { message: 'This repository is not on a branch (detached HEAD).' }
    if (here.length > 0) return agentBlock(here, cwd)
    if (isBlock(target)) return target
    if (!push) return { message: 'No remote — there is nothing to get changes from.' }
    if (push.setUpstream) return { message: 'This branch is not on the remote yet — Commit & push puts it there.' }
    if (state.ahead === 0) return { message: 'Nothing of yours to push — Pull gets their changes.' }
    if (state.changes.length > 0) {
      return {
        message:
          'There are uncommitted changes. Commit or discard them first — Pomade gets their changes only into a repository with nothing uncommitted, so it can always put everything back exactly.'
      }
    }
    if (!(await hasIdentity(cwd))) return identityBlock()
    return null
  })()
  return { op: 'sync-push', repo: state.root, token, push, local: state.ahead, blocked }
}

async function previewUndo(state: RepoState): Promise<UndoPreview> {
  const cwd = state.absPath
  const remotes = await remotesOf(cwd)
  const target = pushTargetOf(state, remotes)
  const push = isBlock(target) ? null : target
  const token = await repoToken(cwd, state.upstream ?? '')
  let commit: UndoPreview['commit'] = null
  let merge = false
  let root = false
  let pushed = false
  if (state.hasCommits) {
    const line = (await readOk(cwd, ['log', '-1', '--format=%H%x00%P%x00%s', 'HEAD']))?.replace(/\n$/, '') ?? ''
    const [hash, parents, subject] = line.split('\0')
    if (hash) {
      commit = { hash, subject: subject ?? '' }
      const ps = (parents ?? '').split(' ').filter(Boolean)
      merge = ps.length > 1
      root = ps.length === 0
      // Pushed = some remote-tracking branch holds it. A commit made here reaches a remote only by
      // a push from this clone (which moves the tracking ref), so no fetch is needed to know.
      const contains = (await readOk(cwd, ['branch', '-r', '--contains', hash, '--format=%(refname)'])) ?? ''
      pushed = contains.split('\n').some((l) => l.trim().length > 0)
    }
  }
  const mode: UndoPreview['mode'] = pushed ? 'revert' : 'undo'
  const blocked = await (async (): Promise<GitBlock | null> => {
    if (state.error) return { message: state.error, copy: state.error }
    if (!commit) return { message: 'There is no commit to undo yet.' }
    const busy = await inProgress(cwd)
    if (busy) return inProgressBlock(busy)
    if (state.branch === null) return { message: 'This repository is not on a branch (detached HEAD) — there is no “last commit” of a branch to undo.' }
    if (root) {
      return { message: 'This is the repository’s first commit — there is no earlier state to go back to, so it cannot be undone.' }
    }
    if (mode === 'revert') {
      if (state.changes.length > 0) {
        return { message: 'There are uncommitted changes. Commit or discard them first, so the cancelling commit holds only the undo.' }
      }
      if (isBlock(target)) return target
      if (!push) return { message: 'The commit is on a remote, but this branch has nowhere to push the cancelling commit.' }
      if (!(await hasIdentity(cwd))) return identityBlock()
    }
    return null
  })()
  return { op: 'undo-commit', repo: state.root, token, mode, commit, merge, push, blocked }
}

async function previewConnect(state: RepoState, url: string): Promise<ConnectPreview> {
  const cwd = state.absPath
  const clean = url.trim()
  const host = remoteHost(clean)
  const remotes = await remotesOf(cwd)
  const token = createHash('sha1').update(`${JSON.stringify(remotes)}\0${clean}`).digest('hex')
  const base = { op: 'connect-remote' as const, repo: state.root, token, url: clean, host, branches: 0, name: 'origin' }
  if (remotes.length > 0) {
    return { ...base, blocked: { message: `This repository already has a remote (${remotes.map((r) => r.name).join(', ')}).` } }
  }
  const problem = remoteUrlProblem(clean)
  if (problem) return { ...base, blocked: { message: problem } }
  // Checked against the remote before anything is added: is a repository there, can we read it?
  const env = await opsEnv(cwd)
  const r = await raw(cwd, ['ls-remote', '--heads', clean], { env, timeoutMs: GIT_NET_TIMEOUT_MS })
  const ctx: ErrorContext = { action: 'check', host, url: clean }
  if (r.timedOut) return { ...base, blocked: { message: timeoutFailure(ctx, GIT_NET_TIMEOUT_MS / 1000).message } }
  if (r.code !== 0) {
    const f = classifyGitError(`${r.stderr}\n${r.stdout}`, ctx)
    return { ...base, blocked: { message: f.message, copy: f.copy } }
  }
  return { ...base, branches: r.stdout.split('\n').filter((l) => l.trim()).length, blocked: null }
}

export async function preview(repo: unknown, req: GitOpRequest): Promise<GitOpPreview> {
  const state = await stateOf(repo)
  switch (req?.op) {
    case 'commit-push':
      return previewCommitPush(state, req.push !== false)
    case 'sync-push':
      return previewSync(state)
    case 'undo-commit':
      return previewUndo(state)
    case 'discard':
      return previewDiscard(state, Array.isArray(req.paths) ? req.paths.filter((p): p is string => typeof p === 'string') : null)
    case 'connect-remote':
      return previewConnect(state, typeof req.url === 'string' ? req.url : '')
    default:
      if (req && isFetchScopeRequest(req)) return fetchScopePreview(state, req)
      return req && isBranchRequest(req) ? branchesPreview(state, req) : operatorPreview(state, req)
  }
}

// ── Runs ────────────────────────────────────────────────────────────────────

async function runCommitPush(state: RepoState, wantPush: boolean, opts: GitOpRun): Promise<GitOpResult> {
  const message = (opts.message ?? '').trim()
  const p = await previewCommitPush(state, wantPush)
  if (p.token !== opts.token) return { ok: false, failure: CHANGED }
  if (p.blocked) return { ok: false, failure: { kind: 'blocked', ...p.blocked } }
  // Only a commit needs a message; with nothing to commit the operation is the push alone.
  if (p.files > 0 && !message) return { ok: false, failure: { kind: 'blocked', message: 'Write a message saying what changed.' } }
  const cwd = state.absPath
  const env = await opsEnv(cwd)
  let commit: string | undefined
  if (p.files > 0) commit = await commitAll(state, env, opts.message ?? message)
  if (!p.push) return { ok: true, message: `Committed ${commit} — it stays on this Mac (no remote).`, commit }
  if (!p.pushes) return { ok: true, message: `Committed ${commit} — not pushed.`, commit }
  await pushTo(cwd, env, state.branch!, p.push, commit)
  const where = targetLabel(p.push)
  return {
    ok: true,
    message: commit
      ? `Committed ${commit} and pushed to ${where}.`
      : `Pushed ${p.pushCommits} commit${p.pushCommits === 1 ? '' : 's'} to ${where}.`,
    commit
  }
}

async function runSync(state: RepoState, opts: GitOpRun): Promise<GitOpResult> {
  const p = await previewSync(state)
  if (p.token !== opts.token) return { ok: false, failure: CHANGED }
  if (p.blocked || !p.push) return { ok: false, failure: { kind: 'blocked', ...(p.blocked ?? { message: 'No remote.' }) } }
  const cwd = state.absPath
  const env = await opsEnv(cwd)
  const target = p.push
  const net: ErrorContext = { action: 'get', host: target.host, url: target.url }
  await fetchFrom(cwd, env, target.remote, { net })
  const theirs = Number((await readOk(cwd, ['rev-list', '--count', 'HEAD..@{u}']))?.trim()) || 0
  if (theirs > 0) {
    // A conflict stops the rebase for the conflict tab; it pushes once that rebase finishes.
    const r = await rebaseOnto(state, env, '@{u}', `${target.remote}/${target.branch}`, target)
    if (!r.ok || r.paused) return r
  }
  await pushTo(cwd, env, state.branch!, target)
  return {
    ok: true,
    message: theirs > 0 ? `Got ${theirs} commit${theirs === 1 ? '' : 's'} from ${targetLabel(target)} and pushed yours.` : `Nothing new there — pushed yours to ${targetLabel(target)}.`
  }
}

async function runUndo(state: RepoState, opts: GitOpRun): Promise<GitOpResult> {
  const p = await previewUndo(state)
  if (p.token !== opts.token) return { ok: false, failure: CHANGED }
  if (p.blocked || !p.commit) return { ok: false, failure: { kind: 'blocked', ...(p.blocked ?? { message: 'Nothing to undo.' }) } }
  const cwd = state.absPath
  const env = await opsEnv(cwd)
  const subject = p.commit.subject
  if (p.mode === 'undo') {
    // `--soft`: only the branch pointer moves back to the first parent. The index and every file
    // stay byte-identical, so the commit's changes show as uncommitted and nothing else moves.
    await step(cwd, env, ['reset', '-q', '--soft', `${p.commit.hash}^1`])
    return { ok: true, message: `Undid “${subject}” — its changes are back in Changes.` }
  }
  const args = ['revert', '--no-edit']
  if (p.merge) args.push('-m', '1')
  args.push(p.commit.hash)
  const r = await raw(cwd, args, { env, timeoutMs: GIT_LOCAL_TIMEOUT_MS })
  if (r.code !== 0 || r.timedOut) {
    if (await inProgress(cwd)) await raw(cwd, ['revert', '--abort'], { env, timeoutMs: GIT_LOCAL_TIMEOUT_MS })
    const f = classifyGitError(r.stderr, { action: 'push', host: remoteHost(''), url: '' })
    return { ok: false, failure: { ...f, message: `Could not make the cancelling commit: ${f.message} Nothing was changed.` } }
  }
  const commit = await shortHead(cwd)
  await pushTo(cwd, env, state.branch!, p.push!, commit)
  return { ok: true, message: `Added ${commit}, which cancels “${subject}”, and pushed it to ${targetLabel(p.push!)}.`, commit }
}

async function runConnect(state: RepoState, url: string, opts: GitOpRun): Promise<GitOpResult> {
  const cwd = state.absPath
  const remotes = await remotesOf(cwd)
  const clean = url.trim()
  const token = createHash('sha1').update(`${JSON.stringify(remotes)}\0${clean}`).digest('hex')
  if (token !== opts.token) return { ok: false, failure: CHANGED }
  if (remotes.length > 0 || remoteUrlProblem(clean)) return { ok: false, failure: CHANGED }
  const env = await opsEnv(cwd)
  await step(cwd, env, ['remote', 'add', 'origin', clean])
  const host = remoteHost(clean)
  return { ok: true, message: `Connected to ${host.kind === 'local' ? clean : host.name} as “origin”. Commit & push sends your commits there.` }
}

export async function runOp(repo: unknown, req: GitOpRequest, opts: GitOpRun): Promise<GitOpResult> {
  const state = await stateOf(repo)
  const op = req?.op
  if (!op || !(op in GIT_OP_TITLE)) throw new Error('Unknown git operation.')
  const token = typeof opts?.token === 'string' ? opts.token : ''
  const run: GitOpRun = { token, message: typeof opts?.message === 'string' ? opts.message : undefined }
  // Only a fetch runs in the background: it changes nothing but remote-tracking refs, so stopping it
  // part-way loses nothing.
  const background = opts?.background === true && op === 'fetch'
  return withRepoLock(state.root, opTitle(req), async (yielded) => {
    // Re-read inside the lock: nothing Pomade runs can interleave from here on.
    const fresh = (await gitState.freshState(state.root)) ?? state
    switch (req.op) {
      case 'commit-push':
        return runCommitPush(fresh, req.push !== false, run)
      case 'sync-push':
        return runSync(fresh, run)
      case 'undo-commit':
        return runUndo(fresh, run)
      case 'discard':
        return runDiscard(fresh, Array.isArray(req.paths) ? req.paths.filter((p): p is string => typeof p === 'string') : null, run)
      case 'connect-remote':
        return runConnect(fresh, typeof req.url === 'string' ? req.url : '', run)
      default:
        if (isFetchScopeRequest(req)) return fetchScopeRun(fresh, req, run)
        return isBranchRequest(req) ? branchesRun(fresh, req, run) : operatorRun(fresh, req, run, yielded)
    }
  }, { background })
}

// ── New projects ────────────────────────────────────────────────────────────

/** A folder's relation to git: its own repository (and remote), inside one that tracks it, or
 *  none (an enclosing repository that ignores it counts as none). */
export async function folderInfo(rel: unknown): Promise<FolderGitInfo> {
  if (typeof rel !== 'string') return { kind: 'missing' }
  const dir = abs(rel)
  try {
    if (!(await fsp.stat(dir)).isDirectory()) return { kind: 'missing' }
  } catch {
    return { kind: 'missing' }
  }
  if (await pathExists(join(dir, '.git'))) {
    const remotes = await readRemotes(requireRoot(), rel)
    const upstream = (await readOk(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']))?.trim() ?? null
    return { kind: 'repo', remoteUrl: pickRemoteUrl(remotes, upstream) }
  }
  const top = (await readOk(dir, ['rev-parse', '--show-toplevel']))?.trim()
  if (!top) return { kind: 'none' }
  const ignored = await raw(top, ['check-ignore', '-q', '--', dir], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } })
  if (ignored.code === 0) return { kind: 'none' }
  const remotes = await remotesOf(top)
  return {
    kind: 'inside',
    repoName: top.slice(top.lastIndexOf('/') + 1),
    remoteUrl: (remotes.find((r) => r.name === 'origin') ?? remotes[0])?.url ?? null
  }
}

/** `git init` in a project folder and its first commit (everything in it). A missing identity
 *  leaves the repository without a commit and says what to run. */
export async function initRepo(rel: unknown, message: unknown): Promise<InitRepoResult> {
  if (typeof rel !== 'string' || typeof message !== 'string' || !message.trim()) throw new Error('Not a folder to track.')
  const dir = abs(rel)
  if (!(await fsp.stat(dir)).isDirectory()) throw new Error(`${rel} is not a folder.`)
  if (await pathExists(join(dir, '.git'))) return { commit: (await shortHead(dir)) || null }
  const env = await opsEnv(dir)
  try {
    await step(dir, env, ['init', '-q'])
    gitState.rediscover()
    if (!(await hasIdentity(dir))) return { commit: null, failure: identityFailure() }
    await step(dir, env, ['add', '-A'])
    const staged = (await readOk(dir, ['ls-files', '-z'])) ?? ''
    const args = ['commit', '-q', '--cleanup=whitespace', '-F', '-']
    if (!staged) args.push('--allow-empty')
    await step(dir, env, args, { input: message.trim() })
    return { commit: await shortHead(dir) }
  } catch (err) {
    if (err instanceof StepFailure) return { commit: null, failure: err.failure }
    throw err
  } finally {
    gitState.rediscover()
  }
}
