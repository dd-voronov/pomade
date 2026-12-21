// Pomade — E-053: which branches a repository fetches (main process; no Electron). A remote's
// `remote.<name>.fetch` refspecs are the state — git's own, so a terminal's `git fetch` follows it
// too: every branch (`+refs/heads/*:refs/remotes/<name>/*`), or main and yours, one refspec each
// (`@shared/git-branches` `fetchScopeOf`). The operations, each previewed and run through
// git-ops.ts on the rails of git-run.ts (token, per-repo lock, git that never prompts):
//
//   fetch-main-and-yours  the remote Fetch uses keeps main, your branches (`isYours`) and every
//                         remote branch a local branch (a worktree's included) follows; the other
//                         remote-tracking refs are deleted, each at its tip, in one transaction
//   fetch-all-branches    the wildcard back in place of the one-by-one refspecs, then a fetch
//   fetch-branch          one more branch: fetched by name first (git refuses a name the remote
//                         does not have), then its refspec added
//
// Safety rails of this layer: only `refs/remotes/<remote>/` and `remote.<remote>.fetch` change —
// never a local branch, a worktree, an upstream setting or an object. Objects only the removed
// branches used stay until git's own cleanup (`git gc`).

import { createHash } from 'node:crypto'

import { allRefspec, branchRefspec, fetchScopeOf, isYours, type FetchMode } from '@shared/git-branches'
import {
  remoteHost,
  type FetchAllBranchesPreview,
  type FetchBranchPreview,
  type FetchMainAndYoursPreview,
  type GitBlock,
  type GitOpPreview,
  type GitOpRequest,
  type GitOpResult,
  type GitOpRun,
  type KeptWhy,
  type RemoteHost
} from '@shared/git-ops'
import type { GitRemote, RepoState } from '@shared/git-state'

import { CHANGED, StepFailure, fetchFrom, fetchRefspecs, fetchRemoteOf, opsEnv, readOk, regexQuote, remotesOf, step } from './git-run'
import { mainOf } from '../git-core/branches'
import { userEmail } from './git-branches'

type FetchScopeRequest = Extract<GitOpRequest, { op: 'fetch-main-and-yours' | 'fetch-all-branches' | 'fetch-branch' }>

export const FETCH_SCOPE_OPS: ReadonlySet<string> = new Set(['fetch-main-and-yours', 'fetch-all-branches', 'fetch-branch'])

export function isFetchScopeRequest(req: { op: string }): req is FetchScopeRequest {
  return FETCH_SCOPE_OPS.has(req.op)
}

// ── The remote and its refspecs ────────────────────────────────────────────────

interface Scope {
  remote: GitRemote
  host: RemoteHost
  refspecs: string[]
  mode: FetchMode
  /** The branches fetched one by one (narrowed). */
  branches: string[]
}

async function scopeOf(state: RepoState): Promise<Scope | null> {
  const remote = fetchRemoteOf(state, await remotesOf(state.absPath))
  if (!remote) return null
  const refspecs = await fetchRefspecs(state.absPath, remote.name)
  return { remote, host: remoteHost(remote.url), refspecs, ...fetchScopeOf(remote.name, refspecs) }
}

function token(parts: readonly string[]): string {
  return createHash('sha1').update(parts.join('\0')).digest('hex')
}

function commonBlock(state: RepoState, scope: Scope | null): GitBlock | null {
  if (state.error) return { message: state.error, copy: state.error }
  if (!scope) return { message: 'No remote — there is nothing to fetch from.' }
  if (scope.mode === 'custom') {
    return {
      message: `${scope.remote.name}’s fetch settings are its own (remote.${scope.remote.name}.fetch) — Pomade leaves them as they are.`,
      copy: `git config --get-all remote.${scope.remote.name}.fetch`
    }
  }
  return null
}

/** Each local branch's upstream branch on `remote`, read from its `branch.<name>.remote` and
 *  `.merge` settings (not through the refspecs, which may no longer map it): name on the remote →
 *  the local branches following it. */
async function followed(cwd: string, remote: string): Promise<Map<string, string[]>> {
  const out = (await readOk(cwd, ['config', '-z', '--get-regexp', '^branch\\..*\\.(remote|merge)$'])) ?? ''
  const remoteOf = new Map<string, string>()
  const mergeOf = new Map<string, string>()
  for (const entry of out.split('\0')) {
    const nl = entry.indexOf('\n')
    if (nl < 0) continue
    const key = entry.slice(0, nl)
    const value = entry.slice(nl + 1)
    if (key.endsWith('.remote')) remoteOf.set(key.slice('branch.'.length, -'.remote'.length), value)
    else if (key.endsWith('.merge')) mergeOf.set(key.slice('branch.'.length, -'.merge'.length), value)
  }
  const by = new Map<string, string[]>()
  for (const [local, merge] of mergeOf) {
    if (remoteOf.get(local) !== remote || !merge.startsWith('refs/heads/')) continue
    const name = merge.slice('refs/heads/'.length)
    by.set(name, [...(by.get(name) ?? []), local])
  }
  return by
}

// ── Fetch only main and yours ──────────────────────────────────────────────────

interface Narrowing {
  stays: FetchMainAndYoursPreview['stays']
  /** The remote-tracking refs that go, with their tips. */
  goes: { ref: string; tip: string }[]
  /** The refspecs written, main's first. */
  keep: string[]
  token: string
}

/** What narrowing `scope.remote` keeps and removes, as the repository is now. */
async function planNarrowing(state: RepoState, scope: Scope): Promise<Narrowing> {
  const cwd = state.absPath
  const remote = scope.remote.name
  const prefix = `refs/remotes/${remote}/`
  const listed = (await readOk(cwd, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(authoremail)%00%(committeremail)', prefix])) ?? ''
  const refs = listed
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [ref, tip, author, committer] = l.split('\0')
      const strip = (e: string | undefined): string => (e ?? '').replace(/^<|>$/g, '')
      return { ref, tip, name: ref.slice(prefix.length), emails: [strip(author), strip(committer)].filter(Boolean) }
    })
  // Main: the repository's own (`main`, else `master`) and the branch the remote's HEAD names.
  const mains = new Set<string>()
  const main = await mainOf(cwd)
  if (main) mains.add(main)
  const head = (await readOk(cwd, ['symbolic-ref', '-q', `${prefix}HEAD`]))?.trim()
  if (head?.startsWith(prefix)) mains.add(head.slice(prefix.length))
  const email = await userEmail(cwd)
  const follows = await followed(cwd, remote)

  const why = new Map<string, KeptWhy>()
  for (const r of refs) {
    if (r.name === 'HEAD') continue
    if (mains.has(r.name)) why.set(r.name, 'main')
    else if (isYours(r, email)) why.set(r.name, 'yours')
    else if (follows.has(r.name)) why.set(r.name, 'followed')
  }
  const order: Record<KeptWhy, number> = { main: 0, yours: 1, followed: 2 }
  const kept = [...why.entries()].sort(([a, x], [z, y]) => order[x] - order[y] || a.localeCompare(z))
  // A followed branch not fetched here yet keeps its refspec too: its local branch keeps an upstream.
  const extra = [...follows.keys()].filter((b) => !why.has(b)).sort()
  const stays = kept.map(([name, w]) => ({ branch: `${remote}/${name}`, why: w, by: follows.get(name) ?? [] }))
  const goes = refs.filter((r) => r.name !== 'HEAD' && !why.has(r.name)).map((r) => ({ ref: r.ref, tip: r.tip }))
  const names = [...[...mains].filter((m) => !why.has(m)), ...kept.map(([name]) => name), ...extra]
  const keep = [...new Set(names)].map((b) => branchRefspec(remote, b))
  return { stays, goes, keep, token: token(['narrow', remote, ...scope.refspecs, listed, ...keep, email ?? '']) }
}

async function previewNarrow(state: RepoState): Promise<FetchMainAndYoursPreview & { plan: Narrowing | null }> {
  const scope = await scopeOf(state)
  const plan = scope && scope.mode === 'all' ? await planNarrowing(state, scope) : null
  const blocked = ((): GitBlock | null => {
    const b = commonBlock(state, scope)
    if (b) return b
    if (scope?.mode === 'narrowed') return { message: `${scope.remote.name} fetches only main and yours already.` }
    if (plan && plan.goes.length === 0) return { message: `Every remote branch here is main or yours — nothing to remove.` }
    return null
  })()
  return {
    op: 'fetch-main-and-yours',
    repo: state.root,
    token: plan?.token ?? token(['narrow', ...(scope?.refspecs ?? [])]),
    remote: scope?.remote.name ?? null,
    host: scope?.host ?? remoteHost(''),
    url: scope?.remote.url ?? '',
    stays: plan?.stays ?? [],
    goes: plan?.goes.length ?? 0,
    blocked,
    plan
  }
}

async function runNarrow(state: RepoState, opts: GitOpRun): Promise<GitOpResult> {
  const p = await previewNarrow(state)
  if (p.token !== opts.token) return { ok: false, failure: CHANGED }
  if (p.blocked || !p.plan || !p.remote) return { ok: false, failure: { kind: 'blocked', ...(p.blocked ?? { message: 'No remote.' }) } }
  const cwd = state.absPath
  const env = await opsEnv(cwd)
  const remote = p.remote
  // 1. The other remote-tracking refs, each at the tip the preview saw — all or none (one transaction).
  const input = p.plan.goes.map((g) => `delete ${g.ref} ${g.tip}\n`).join('')
  await step(cwd, env, ['update-ref', '-m', 'pomade: fetch only main and yours', '--stdin'], { input })
  // 2. The refspecs: the kept ones first, then the wildcard goes — never a moment fetching nothing.
  const present = new Set((await fetchRefspecs(cwd, remote)).map((s) => s.replace(/^\+/, '')))
  for (const spec of p.plan.keep) {
    if (!present.has(spec.replace(/^\+/, ''))) await step(cwd, env, ['config', '--add', `remote.${remote}.fetch`, spec])
  }
  await step(cwd, env, ['config', '--unset-all', `remote.${remote}.fetch`, regexQuote(allRefspec(remote)).replace('^\\+', '^\\+?')])
  return {
    ok: true,
    message: `${remote} fetches only main and yours now — removed ${p.goes.toLocaleString('en-US')} remote ${p.goes === 1 ? 'branch' : 'branches'} here; ${p.stays.length} ${p.stays.length === 1 ? 'stays' : 'stay'}.`
  }
}

// ── Fetch all branches ─────────────────────────────────────────────────────────

async function previewAll(state: RepoState): Promise<FetchAllBranchesPreview> {
  const scope = await scopeOf(state)
  const blocked = ((): GitBlock | null => {
    const b = commonBlock(state, scope)
    if (b) return b
    if (scope?.mode === 'all') return { message: `${scope.remote.name} fetches every branch already.` }
    return null
  })()
  return {
    op: 'fetch-all-branches',
    repo: state.root,
    token: token(['all', scope?.remote.name ?? '', ...(scope?.refspecs ?? [])]),
    remote: scope?.remote.name ?? null,
    host: scope?.host ?? remoteHost(''),
    url: scope?.remote.url ?? '',
    blocked
  }
}

async function runAll(state: RepoState, opts: GitOpRun): Promise<GitOpResult> {
  const p = await previewAll(state)
  if (p.token !== opts.token) return { ok: false, failure: CHANGED }
  if (p.blocked || !p.remote) return { ok: false, failure: { kind: 'blocked', ...(p.blocked ?? { message: 'No remote.' }) } }
  const cwd = state.absPath
  const env = await opsEnv(cwd)
  const remote = p.remote
  // The wildcard first, then the one-by-one refspecs it covers go — never a moment fetching nothing.
  await step(cwd, env, ['config', '--add', `remote.${remote}.fetch`, allRefspec(remote)])
  const prefix = regexQuote(`refs/remotes/${remote}/`).slice(1, -1)
  await step(cwd, env, ['config', '--unset-all', `remote.${remote}.fetch`, `^\\+?refs/heads/[^*:]+:${prefix}[^*]+$`])
  try {
    await fetchFrom(cwd, env, remote, { net: { action: 'get', host: p.host, url: p.url } })
  } catch (err) {
    if (!(err instanceof StepFailure)) throw err
    return {
      ok: false,
      failure: { ...err.failure, message: `${remote} fetches every branch again, but the fetch failed: ${err.failure.message} The next Fetch brings them.` }
    }
  }
  return { ok: true, message: `${remote} fetches every branch again — fetched them all.` }
}

// ── Fetch a branch ─────────────────────────────────────────────────────────────

/** The name as typed, without a leading `<remote>/`. */
function branchName(raw: string, remote: string | undefined): string {
  const name = raw.trim()
  return remote && name.startsWith(`${remote}/`) ? name.slice(remote.length + 1) : name
}

async function previewBranch(state: RepoState, raw: string): Promise<FetchBranchPreview> {
  const scope = await scopeOf(state)
  const branch = branchName(raw, scope?.remote.name)
  const valid = branch !== '' && !branch.startsWith('-') && !branch.includes('*') && (await readOk(state.absPath, ['check-ref-format', `refs/heads/${branch}`])) !== null
  const blocked = ((): GitBlock | null => {
    const b = commonBlock(state, scope)
    if (b) return b
    if (scope?.mode === 'all') return { message: `${scope.remote.name} fetches every branch already — Fetch brings it.` }
    if (!branch) return { message: `Name the branch on ${scope?.remote.name ?? 'the remote'}, e.g. fix/login-typo.` }
    if (!valid) return { message: `“${branch}” is not a branch name.` }
    if (scope?.branches.includes(branch)) return { message: `${scope.remote.name}/${branch} is fetched already.` }
    return null
  })()
  return {
    op: 'fetch-branch',
    repo: state.root,
    token: token(['branch', scope?.remote.name ?? '', branch, ...(scope?.refspecs ?? [])]),
    remote: scope?.remote.name ?? null,
    host: scope?.host ?? remoteHost(''),
    url: scope?.remote.url ?? '',
    branch,
    blocked
  }
}

async function runBranch(state: RepoState, raw: string, opts: GitOpRun): Promise<GitOpResult> {
  const p = await previewBranch(state, raw)
  if (p.token !== opts.token) return { ok: false, failure: CHANGED }
  if (p.blocked || !p.remote) return { ok: false, failure: { kind: 'blocked', ...(p.blocked ?? { message: 'No remote.' }) } }
  const cwd = state.absPath
  const env = await opsEnv(cwd)
  const spec = branchRefspec(p.remote, p.branch)
  const where = p.host.kind === 'local' ? p.url : p.host.name
  // By name first: git refuses a branch the remote does not have, and nothing is added for it.
  try {
    await step(cwd, env, ['fetch', '--no-write-fetch-head', p.remote, spec], { net: { action: 'get', host: p.host, url: p.url } })
  } catch (err) {
    if (err instanceof StepFailure && /couldn't find remote ref/.test(`${err.failure.detail ?? ''} ${err.failure.message}`)) {
      return { ok: false, failure: { kind: 'not-found', message: `${where} has no branch “${p.branch}” — nothing was changed.` } }
    }
    throw err
  }
  await step(cwd, env, ['config', '--add', `remote.${p.remote}.fetch`, spec])
  return { ok: true, message: `Fetched ${p.remote}/${p.branch} — it comes with main and yours from now on.` }
}

// ── Dispatch ───────────────────────────────────────────────────────────────────

function str(x: unknown): string {
  return typeof x === 'string' ? x : ''
}

export async function fetchScopePreview(state: RepoState, req: FetchScopeRequest): Promise<GitOpPreview> {
  switch (req.op) {
    case 'fetch-main-and-yours': {
      const { plan, ...preview } = await previewNarrow(state)
      return preview
    }
    case 'fetch-all-branches':
      return previewAll(state)
    case 'fetch-branch':
      return previewBranch(state, str(req.name))
  }
}

export async function fetchScopeRun(state: RepoState, req: FetchScopeRequest, run: GitOpRun): Promise<GitOpResult> {
  switch (req.op) {
    case 'fetch-main-and-yours':
      return runNarrow(state, run)
    case 'fetch-all-branches':
      return runAll(state, run)
    case 'fetch-branch':
      return runBranch(state, str(req.name), run)
  }
}
