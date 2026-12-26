// Pomade — E-041: branches and worktrees — the shared model. Main (main/git-branches.ts) reads the
// In progress list and a branch's details; the Git panel and the branch tab show them. Pure: no I/O,
// no Electron, no React; pinned by git-branches.unit.test.ts.
//
//   pullRequestUrl(remoteUrl, branch, base)   the GitHub compare / GitLab new-merge-request page
//   worktreeSlug(branch)                      a branch name as one folder name
//   squashMessage(branch, subjects)           the merge message box's prefill
//   rowKindLabel / tildePath                  wording shared by the panel and the branch tab
//   pickBranchSession(sessions)               the session a row links to (E-043)
//   pickRemoteBranches(refs, email, request)  which remote branches In progress shows: yours, then
//                                             the others — all of them, or grouped when many
//   isYours(ref, email)                       a remote branch whose tip the repository's user made
//   fetchScopeOf(remote, refspecs)            which branches a remote fetches: all, main and yours, or
//                                             a setting Pomade leaves alone; branchRefspec / allRefspec
//   readAgentState(state)                     a terminal agent's scanner reading as `agents.liveIn` says it
//   isBusyAgent(agent)                        works, waits for the person, or not known — not idle
//   joinLiveAgents(app, own)                  "is an agent live here?": the agents app's answer and
//                                             Pomade's own terminals, each agent and folder once; an
//                                             app's own session by itself

import type { LiveAgentEntry, LiveAgentState, LiveSession, RepoSession, SessionLiveState } from 'pomade-kit/protocol'

import type { AgentState } from 'pomade-kit/scanners'

import type { CommitFile, CommitSummary } from './git-history'
import { remoteHost } from './git-ops'
import type { SessionReport } from './project-sessions'

/** What an In progress row is: a linked worktree (any branch, or detached), a local branch not
 *  checked out in a worktree, or a branch only on a remote. */
export type InProgressKind = 'worktree' | 'branch' | 'remote'

/** An agent live in a folder, by its folder at launch (absolute): one running in a Pomade terminal,
 *  or one the agents app reports (an agent tab, a Runner run, a session an app runs itself) —
 *  `agents.liveIn`'s entry, with what it is doing when known and the shells of the Pomade terminals
 *  it runs in. Inside a branch's worktree the Git panel counts every one, idle or not; in the
 *  repository's own checkout, and for `pomade-git`, only a busy one (`isBusyAgent`). */
export interface LiveAgent extends LiveAgentEntry {
  /** Root processes of a session outside Pomade's terminals, when the agents app knows them: a
   *  process belongs to the session whose root is nearest among its ancestors. */
  pids?: number[]
}

/** E-043 — the agent session behind an In progress row, as the agents app (`sessions.forRepo`)
 *  reports it. */
export interface BranchSession {
  /** The provider's session id. */
  id: string
  agentId: string
  /** The agent's name in the roster; its id when the roster does not list it. */
  agentName: string
  /** The session's name; null = unnamed. */
  name: string | null
  live: SessionLiveState
  /** Its start folder (absolute) — where a resume runs. */
  cwd: string
  /** Its project (stable id); null = the Workspace project. */
  projectId: string | null
  /** What the app that runs it said of it (T-423); null = no app is known to run it. */
  reported: SessionReport | null
}

/** Where a branch's pull / merge request is made. `url` is null while the branch is not on that
 *  remote yet (publish it first). */
export interface PullRequestLink {
  host: 'GitHub' | 'GitLab'
  url: string | null
}

export interface InProgressRow {
  kind: InProgressKind
  /** `feature` (local), `origin/feature` (remote); null for a worktree on a detached HEAD. */
  branch: string | null
  /** The tip commit (full hash). */
  tip: string
  /** A worktree's folder (absolute); null for the others. */
  path: string | null
  /** Commits on it that main does not have. */
  ahead: number
  /** Commits on main it does not have. */
  behind: number
  /** Last activity (ms): its newest commit, or a newer uncommitted change in a worktree. */
  activity: number
  /** Its newest commit's subject. */
  subject: string
  /** Uncommitted changes in a worktree (untracked files included). */
  uncommitted: number
  /** The repository's own checkout is on this branch. */
  current: boolean
  /** Agents in the checkout that holds it — every live one in a worktree, the busy ones
   *  (`InProgress.checkout`) in the repository's own checkout for `current`: rebase and removal
   *  wait while any is. */
  agents: LiveAgent[]
  /** The agent session working on it (E-043): the live one, else the latest. Null without the
   *  agents app, for a remote row, or when no session worked there. */
  session: BranchSession | null
  /** A local branch's upstream (`origin/feature`), else null. */
  upstream: string | null
  pr: PullRequestLink | null
  /** Its work is in main: the tip is reachable from main, or Pomade squash-merged exactly this
   *  tip into main and that commit is still there. Only then can it be removed. */
  landed: boolean
  /** A remote row whose tip commit's author or committer is the repository's `user.email`. False
   *  for the others and for local rows. */
  yours: boolean
}

/** Most other remote branches (not yours) listed at once: past it they are one grouped row. */
export const OTHER_REMOTE_LIMIT = 50

/** What In progress reads beyond its defaults. */
export interface InProgressRequest {
  /** The grouped other remote branches are expanded, filtered by `query` (part of a branch name,
   *  any case; '' = all). Unset: they stay one row and none of them is read. */
  others?: { query: string }
}

/** The Remote group's summary. */
export interface RemoteBranches {
  /** Every branch only on a remote that main does not have — the Remote label's count. */
  total: number
  /** Of those, the ones that are not yours. */
  others: number
  /** More than OTHER_REMOTE_LIMIT others: they are one grouped row, listed only when expanded. */
  grouped: boolean
  /** Grouped and expanded: the others matching `query` (the listed ones are the most recent
   *  OTHER_REMOTE_LIMIT of them). Otherwise `others`. */
  matched: number
  /** The query the grouped others were filtered by ('' = none). */
  query: string
}

export interface InProgress {
  repo: string
  /** The branch work lands on: `main`, else `master`; null when the repository has neither. */
  main: string | null
  /** Busy agents (`isBusyAgent`) in the repository's own checkout — not those inside one of its
   *  worktrees or a repository nested in it. Merge into main, which lands there, waits while any is. */
  checkout: LiveAgent[]
  /** Local rows (worktrees and branches), then the listed remote rows — yours, then the others;
   *  each group most recent first. */
  rows: InProgressRow[]
  remote: RemoteBranches
  /** Which branches the remote Fetch uses fetches; null without a remote. */
  fetch: RemoteFetch | null
}

/** Past this many remote branches main does not have, a remote fetching all of them is offered to
 *  fetch only main and yours. */
export const NARROW_OFFER_MIN = 200

/** What a remote's `remote.<name>.fetch` refspecs fetch: every branch (`all`), main and the kept
 *  branches one by one (`narrowed`), or something Pomade leaves alone (`custom`: a mapping of
 *  branches elsewhere, a negative refspec, no branch refspec at all). */
export type FetchMode = 'all' | 'narrowed' | 'custom'

export interface RemoteFetch {
  /** The remote Fetch uses (the upstream's, else origin, else the only one). */
  remote: string
  mode: FetchMode
  /** Its branches main does not have, as of the last fetch (the offer's count). */
  branches: number
}

/** `+refs/heads/<branch>:refs/remotes/<remote>/<branch>`: one branch, fetched into its usual place. */
export function branchRefspec(remote: string, branch: string): string {
  return `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`
}

/** `+refs/heads/*:refs/remotes/<remote>/*`: every branch — what `git clone` and `git remote add` set. */
export function allRefspec(remote: string): string {
  return branchRefspec(remote, '*')
}

/** The mode of `remote`'s fetch refspecs, and the branches fetched one by one. Refspecs outside
 *  `refs/heads/` (pull-request refs, tags) do not count either way. */
export function fetchScopeOf(remote: string, refspecs: readonly string[]): { mode: FetchMode; branches: string[] } {
  let all = false
  let custom = false
  const branches: string[] = []
  for (const spec of refspecs) {
    if (spec.startsWith('^')) {
      custom = true
      continue
    }
    const [src, dst] = spec.replace(/^\+/, '').split(':')
    if (!src?.startsWith('refs/heads/')) continue
    const name = src.slice('refs/heads/'.length)
    if (dst !== `refs/remotes/${remote}/${name}` || !name) custom = true
    else if (name === '*') all = true
    else if (name.includes('*')) custom = true
    else branches.push(name)
  }
  if (custom) return { mode: 'custom', branches: [] }
  if (all) return { mode: 'all', branches: [] }
  return branches.length > 0 ? { mode: 'narrowed', branches } : { mode: 'custom', branches: [] }
}

/** A branch only on a remote, as `for-each-ref` lists it — before anything else is read for it. */
export interface RemoteRef {
  /** `origin/feature`. */
  name: string
  tip: string
  /** Its tip's committer date (ms). */
  date: number
  subject: string
  /** The tip's author and committer emails (any case, no angle brackets). */
  emails: string[]
}

/** Yours: the tip commit's author or committer email is the repository's `user.email` (any case).
 *  Without a `user.email`, nothing is. */
export function isYours(ref: Pick<RemoteRef, 'emails'>, email: string | null): boolean {
  const me = email?.trim().toLowerCase()
  return !!me && ref.emails.some((e) => e.toLowerCase() === me)
}

/** Which remote branches In progress lists: yours (the tip's author or committer is `email`)
 *  always; the others below them when there are at most OTHER_REMOTE_LIMIT, else none unless the
 *  group is expanded (`request.others`) — then the most recent OTHER_REMOTE_LIMIT whose name
 *  contains the query. Each list most recent first. */
export function pickRemoteBranches(
  refs: readonly RemoteRef[],
  email: string | null,
  request: InProgressRequest
): { yours: RemoteRef[]; others: RemoteRef[]; summary: RemoteBranches } {
  const sorted = [...refs].sort((a, z) => z.date - a.date)
  const yours = sorted.filter((r) => isYours(r, email))
  const mine = new Set(yours)
  const others = sorted.filter((r) => !mine.has(r))
  const total = refs.length
  if (others.length <= OTHER_REMOTE_LIMIT) {
    return { yours, others, summary: { total, others: others.length, grouped: false, matched: others.length, query: '' } }
  }
  if (!request.others) return { yours, others: [], summary: { total, others: others.length, grouped: true, matched: others.length, query: '' } }
  const query = request.others.query.trim()
  const q = query.toLowerCase()
  const matched = q ? others.filter((r) => r.name.toLowerCase().includes(q)) : others
  return {
    yours,
    others: matched.slice(0, OTHER_REMOTE_LIMIT),
    summary: { total, others: others.length, grouped: true, matched: matched.length, query }
  }
}

/** A branch tab's content. */
export interface BranchDetails {
  repo: string
  /** As the row names it: `feature` or `origin/feature`. */
  branch: string
  main: string | null
  tip: string
  /** Where it left main (null without a main or a common commit). */
  base: string | null
  /** `main..branch`, newest first (at most BRANCH_COMMITS_LIMIT). */
  commits: CommitSummary[]
  /** Commits past the listed ones. */
  more: number
  /** The total change against the merge base (ws-relative paths; a rename's `from` too). */
  files: CommitFile[]
  totalFiles?: number
}

export const BRANCH_COMMITS_LIMIT = 200

/** How a branch lands on main: its commits squashed into one new commit (default), or a merge
 *  commit that keeps them. */
export type LandMode = 'squash' | 'merge'

/** `owner/repo` (or a GitLab group path) from a remote URL on GitHub or GitLab; null otherwise. */
function projectPath(url: string): { host: string; path: string } | null {
  const u = url.trim()
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(u)
  const proto = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(u)
  const m = proto ?? (u.startsWith('/') || u.startsWith('.') ? null : scp)
  if (!m) return null
  const path = m[2].replace(/\/+$/, '').replace(/\.git$/, '').replace(/^\/+/, '')
  if (!path.includes('/')) return null
  return { host: m[1].toLowerCase(), path }
}

/** The page that starts a pull request (GitHub) or merge request (GitLab) of `branch` into `base`,
 *  from the remote's URL (ssh `git@host:owner/repo.git`, `ssh://`, or https). Null for any other
 *  host or a URL it cannot read. */
export function pullRequestUrl(remoteUrl: string, branch: string, base: string): string | null {
  const host = remoteHost(remoteUrl)
  if (host.kind !== 'github' && host.kind !== 'gitlab') return null
  const p = projectPath(remoteUrl)
  if (!p) return null
  const enc = (s: string): string => s.split('/').map(encodeURIComponent).join('/')
  if (host.kind === 'github') return `https://${p.host}/${p.path}/compare/${enc(base)}...${enc(branch)}?expand=1`
  const q = `merge_request%5Bsource_branch%5D=${encodeURIComponent(branch)}&merge_request%5Btarget_branch%5D=${encodeURIComponent(base)}`
  return `https://${p.host}/${p.path}/-/merge_requests/new?${q}`
}

/** A branch name as one folder name: `feature/login` → `feature-login`. */
export function worktreeSlug(branch: string): string {
  const s = branch
    .replace(/[/\\]+/g, '-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+/, '')
    .replace(/-+$/, '')
  return s || 'worktree'
}

/** The message box's prefill: the branch's name, then its commit subjects (oldest first). */
export function squashMessage(branch: string, subjects: readonly string[]): string {
  if (subjects.length === 0) return branch
  return `${branch}\n\n${subjects.map((s) => `- ${s}`).join('\n')}\n`
}

export function rowKindLabel(row: Pick<InProgressRow, 'kind' | 'current'>): string {
  if (row.kind === 'worktree') return 'worktree'
  if (row.kind === 'remote') return 'remote'
  return row.current ? 'branch · checked out here' : 'branch'
}

/** The session a row links to: a live one before a closed one, then the latest activity. */
export function pickBranchSession(sessions: readonly RepoSession[]): RepoSession | null {
  let best: RepoSession | null = null
  for (const s of sessions) {
    if (!best) {
      best = s
      continue
    }
    const live = s.live !== 'closed'
    const bestLive = best.live !== 'closed'
    if (live !== bestLive ? live : Date.parse(s.lastActiveAt) > Date.parse(best.lastActiveAt)) best = s
  }
  return best
}

/** What an agent in a Pomade terminal is doing, from its scanner's last reading: `idle` only when the scanner
 *  saw the agent's own prompt, empty or with the person's unsent text in it — its turn is over either way.
 *  Before its first reading nothing is known: `agents.liveIn` counts that as working, an agent tab's
 *  state starts idle. */
export function readAgentState(state: AgentState | undefined): LiveAgentState | undefined {
  if (!state || state.kind === 'unknown') return undefined
  if (state.kind === 'waiting') return state.draft ? 'idle' : 'needs-you'
  return state.kind
}

/** An agent that works, waits for the person, or whose state is not known (counted as working) —
 *  not one read idle at its empty prompt (T-323). Only a busy agent holds the repository's own
 *  checkout against the Git panel's operations, and a repository against `pomade-git`. */
export function isBusyAgent(agent: Pick<LiveAgent, 'state'>): boolean {
  return agent.state !== 'idle'
}

/** How busy a state is; `unknown` = not known, which counts as working. */
const BUSY: Record<LiveAgentState | 'unknown', number> = { idle: 0, 'needs-you': 1, unknown: 2, working: 3 }

/** The agents app's live sessions (null = no answer) and Pomade's own terminals' agents, each agent
 *  and folder once. A session that changes no folder (`cwd` null) is no live agent, so no entry. Entries for the same agent and folder are one entry with the busiest state:
 *  working, then not known, then needs-you, then idle — so an idle tab never hides a busy one. A
 *  state the app does not give for a tab defers to Pomade's own reading of its terminals when there
 *  is one; a run's missing state is not known, and a run's `idle` is not taken (a run is never idle).
 *  `terminalPids` gathers every terminal shell behind the entry. A session of an app (`provider`), and
 *  any other one outside a tab whose root processes are known, is an entry of its own with its `pids`:
 *  two of them in one folder stay apart, so each can tell itself from the other. */
export function joinLiveAgents(app: readonly LiveSession[] | null, own: readonly LiveAgent[]): LiveAgent[] {
  interface Group {
    agentId: string
    cwd: string
    states: (LiveAgentState | 'unknown')[]
    appTabUnknown: boolean
    own: number
    pids: number[]
  }
  const groups = new Map<string, Group>()
  const group = (agentId: string, cwd: string): Group => {
    const key = `${agentId}\0${cwd}`
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { agentId, cwd, states: [], appTabUnknown: false, own: 0, pids: [] }))
    return g
  }
  const alone: LiveAgent[] = []
  for (const s of app ?? []) {
    if (s.cwd === null) continue
    const state = s.source === 'run' && s.state === 'idle' ? undefined : s.state
    const pids = s.source === 'tab' ? [] : (s.pids ?? [])
    if (s.source === 'provider' || pids.length > 0) {
      alone.push({ agentId: s.agent, cwd: s.cwd, ...(state ? { state } : {}), ...(pids.length > 0 ? { pids } : {}) })
      continue
    }
    const g = group(s.agent, s.cwd)
    if (state) g.states.push(state)
    else if (s.source === 'tab') g.appTabUnknown = true
    else g.states.push('unknown')
  }
  for (const a of own) {
    const g = group(a.agentId, a.cwd)
    g.own++
    g.states.push(a.state ?? 'unknown')
    for (const pid of a.terminalPids ?? []) if (!g.pids.includes(pid)) g.pids.push(pid)
  }
  const joined = [...groups.values()].map((g) => {
    if (g.appTabUnknown && g.own === 0) g.states.push('unknown')
    const busiest = g.states.reduce<LiveAgentState | 'unknown' | null>((a, b) => (a === null || BUSY[b] > BUSY[a] ? b : a), null)
    const out: LiveAgent = { agentId: g.agentId, cwd: g.cwd }
    if (busiest !== null && busiest !== 'unknown') out.state = busiest
    if (g.pids.length > 0) out.terminalPids = g.pids
    return out
  })
  return [...joined, ...alone]
}

/** `~/…` for a folder under the home folder. */
export function tildePath(path: string, home: string): string {
  return home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path
}

/** One entry of `git worktree list --porcelain`. */
export interface WorktreeEntry {
  path: string
  head: string
  /** `feature` (from `branch refs/heads/feature`); null when detached. */
  branch: string | null
  bare: boolean
  locked: boolean
  prunable: boolean
}

/** Parse `git worktree list --porcelain` (blank-line separated records; the first is the main
 *  working tree). */
export function parseWorktrees(text: string): WorktreeEntry[] {
  const out: WorktreeEntry[] = []
  let cur: WorktreeEntry | null = null
  for (const line of text.split('\n')) {
    if (line.startsWith('worktree ')) {
      cur = { path: line.slice('worktree '.length), head: '', branch: null, bare: false, locked: false, prunable: false }
      out.push(cur)
    } else if (!cur) continue
    else if (line.startsWith('HEAD ')) cur.head = line.slice(5).trim()
    else if (line.startsWith('branch ')) {
      const ref = line.slice(7).trim()
      cur.branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref
    } else if (line === 'bare') cur.bare = true
    else if (line === 'locked' || line.startsWith('locked ')) cur.locked = true
    else if (line === 'prunable' || line.startsWith('prunable ')) cur.prunable = true
  }
  return out
}

/** Entries of `git status --porcelain=v1 -z` (a rename or copy counts once). */
export function countStatusEntries(z: string): number {
  const parts = z.split('\0').filter(Boolean)
  let n = 0
  for (let i = 0; i < parts.length; i++) {
    n++
    if (/^[RC]/.test(parts[i])) i++
  }
  return n
}

/** Changed paths in `git status --porcelain=v1 -z` (the new name of a rename). */
export function statusPaths(z: string): string[] {
  const parts = z.split('\0').filter(Boolean)
  const out: string[] = []
  for (let i = 0; i < parts.length; i++) {
    out.push(parts[i].slice(3))
    if (/^[RC]/.test(parts[i])) i++
  }
  return out
}
