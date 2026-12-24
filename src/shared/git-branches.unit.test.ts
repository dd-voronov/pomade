import { describe, expect, it } from 'vitest'

import type { LiveSession, RepoSession } from 'pomade-kit/protocol'

import {
  allRefspec,
  branchRefspec,
  countStatusEntries,
  fetchScopeOf,
  isYours,
  isBusyAgent,
  joinLiveAgents,
  parseWorktrees,
  OTHER_REMOTE_LIMIT,
  pickBranchSession,
  pickRemoteBranches,
  pullRequestUrl,
  readAgentState,
  squashMessage,
  statusPaths,
  tildePath,
  worktreeSlug,
  type LiveAgent,
  type RemoteRef
} from './git-branches'

describe('pullRequestUrl', () => {
  it('GitHub over ssh, scp-style and https: the compare page', () => {
    const want = 'https://github.com/dd-voronov/pomade/compare/main...feature/login?expand=1'
    expect(pullRequestUrl('git@github.com:dd-voronov/pomade.git', 'feature/login', 'main')).toBe(want)
    expect(pullRequestUrl('ssh://git@github.com/dd-voronov/pomade.git', 'feature/login', 'main')).toBe(want)
    expect(pullRequestUrl('https://github.com/dd-voronov/pomade', 'feature/login', 'main')).toBe(want)
    expect(pullRequestUrl('https://user@github.com/dd-voronov/pomade.git/', 'feature/login', 'main')).toBe(want)
  })
  it('GitLab (groups too): the new merge request page', () => {
    expect(pullRequestUrl('git@gitlab.com:team/sub/app.git', 'fix-typo', 'main')).toBe(
      'https://gitlab.com/team/sub/app/-/merge_requests/new?merge_request%5Bsource_branch%5D=fix-typo&merge_request%5Btarget_branch%5D=main'
    )
  })
  it('any other host, or a local path: none', () => {
    expect(pullRequestUrl('git@git.example.com:a/b.git', 'x', 'main')).toBeNull()
    expect(pullRequestUrl('/Users/me/remotes/beta.git', 'x', 'main')).toBeNull()
    expect(pullRequestUrl('git@github.com:nopath.git', 'x', 'main')).toBeNull()
  })
})

describe('worktrees and status', () => {
  it('parses git worktree list --porcelain', () => {
    const text = [
      'worktree /r/alpha',
      'HEAD aaa',
      'branch refs/heads/main',
      '',
      'worktree /w/alpha/fix',
      'HEAD bbb',
      'branch refs/heads/fix/login',
      'locked',
      '',
      'worktree /w/alpha/det',
      'HEAD ccc',
      'detached',
      'prunable gitdir file points to non-existent location',
      ''
    ].join('\n')
    expect(parseWorktrees(text)).toEqual([
      { path: '/r/alpha', head: 'aaa', branch: 'main', bare: false, locked: false, prunable: false },
      { path: '/w/alpha/fix', head: 'bbb', branch: 'fix/login', bare: false, locked: true, prunable: false },
      { path: '/w/alpha/det', head: 'ccc', branch: null, bare: false, locked: false, prunable: true }
    ])
  })
  it('counts and lists porcelain v1 -z entries, a rename once', () => {
    const z = ' M a.md\0R  new.md\0old.md\0?? n.txt\0'
    expect(countStatusEntries(z)).toBe(3)
    expect(statusPaths(z)).toEqual(['a.md', 'new.md', 'n.txt'])
    expect(countStatusEntries('')).toBe(0)
  })
  it('slugs, messages, ~ paths', () => {
    expect(worktreeSlug('feature/login form')).toBe('feature-login-form')
    expect(worktreeSlug('..')).toBe('worktree')
    expect(squashMessage('feature', ['One', 'Two'])).toBe('feature\n\n- One\n- Two\n')
    expect(squashMessage('feature', [])).toBe('feature')
    expect(tildePath('/Users/me/.pomade/worktrees/a', '/Users/me')).toBe('~/.pomade/worktrees/a')
    expect(tildePath('/tmp/x', '/Users/me')).toBe('/tmp/x')
  })
})

describe('pickBranchSession', () => {
  const at = (id: string, live: RepoSession['live'], lastActiveAt: string): RepoSession => ({
    id,
    agent: 'claude',
    name: null,
    status: 'active',
    live,
    cwd: '/ws/repo',
    branch: null,
    project: null,
    startedAt: '2026-11-01T10:00:00Z',
    lastActiveAt
  })
  it('none without sessions', () => {
    expect(pickBranchSession([])).toBeNull()
  })
  it('the latest when none is live', () => {
    expect(pickBranchSession([at('a', 'closed', '2026-11-02T10:00:00Z'), at('b', 'closed', '2026-11-03T10:00:00Z')])?.id).toBe('b')
  })
  it('a live one before a newer closed one; the latest of the live ones', () => {
    const sessions = [at('old-live', 'idle', '2026-11-01T10:00:00Z'), at('new-closed', 'closed', '2026-11-05T10:00:00Z'), at('live', 'working', '2026-11-02T10:00:00Z')]
    expect(pickBranchSession(sessions)?.id).toBe('live')
    expect(pickBranchSession([at('x', 'needs-you', '2026-11-01T10:00:00Z'), at('y', 'closed', '2026-11-09T10:00:00Z')])?.id).toBe('x')
  })
})

describe('readAgentState (T-323)', () => {
  it('idle only on the scanner reading idle; nothing known before its first reading', () => {
    expect(readAgentState(undefined)).toBeUndefined()
    expect(readAgentState({ kind: 'unknown' })).toBeUndefined()
    expect(readAgentState({ kind: 'working' })).toBe('working')
    expect(readAgentState({ kind: 'waiting', prompt: 'unknown', lines: [] })).toBe('needs-you')
    expect(readAgentState({ kind: 'waiting', prompt: 'unknown', lines: ['❯ and one more'], draft: true })).toBe('idle')
    expect(readAgentState({ kind: 'waiting', prompt: 'permission', lines: [] })).toBe('needs-you')
    expect(readAgentState({ kind: 'waiting', prompt: 'trust', lines: [] })).toBe('needs-you')
    expect(readAgentState({ kind: 'waiting', prompt: 'question', lines: ['☐ Pick'], highlighted: 'Yes' })).toBe('needs-you')
    expect(readAgentState({ kind: 'idle', background: false })).toBe('idle')
    expect(readAgentState({ kind: 'idle', background: true })).toBe('idle')
  })
})

describe('joinLiveAgents (T-323)', () => {
  const tab = (state?: LiveSession['state'], cwd = '/ws/repo'): LiveSession => ({ sessionId: 's1', agent: 'claude', cwd, source: 'tab', job: null, ...(state ? { state } : {}) })
  const run = (state?: LiveSession['state']): LiveSession => ({ sessionId: null, agent: 'claude', cwd: '/ws/repo', source: 'run', job: 'Nightly', ...(state ? { state } : {}) })
  const own = (state?: LiveAgent['state'], pid = 101, cwd = '/ws/repo'): LiveAgent => ({ agentId: 'claude', cwd, ...(state ? { state } : {}), terminalPids: [pid] })

  it('passes each side through when alone, each agent and folder once', () => {
    expect(joinLiveAgents(null, [])).toEqual([])
    expect(joinLiveAgents(null, [own('idle'), own(undefined, 202, '/ws/repo/sub')])).toEqual([own('idle'), own(undefined, 202, '/ws/repo/sub')])
    expect(joinLiveAgents([tab('working'), tab()], [])).toEqual([{ agentId: 'claude', cwd: '/ws/repo', state: 'working' }])
    expect(joinLiveAgents([tab()], [])).toEqual([{ agentId: 'claude', cwd: '/ws/repo' }])
  })

  it("a tab the app gives no state for takes Pomade's reading of its terminal", () => {
    expect(joinLiveAgents([tab()], [own('idle')])).toEqual([own('idle')])
    expect(joinLiveAgents([tab()], [own()])).toEqual([own()])
  })

  it('the busier state wins: working, then not known, then needs-you, then idle', () => {
    expect(joinLiveAgents([tab('idle')], [own('working')])).toEqual([own('working')])
    expect(joinLiveAgents([tab('working')], [own('idle')])).toEqual([own('working')])
    expect(joinLiveAgents([tab('needs-you')], [own('idle')])).toEqual([own('needs-you')])
    expect(joinLiveAgents([tab('needs-you')], [own()])).toEqual([own()])
    expect(joinLiveAgents([tab('idle')], [own('idle'), own('working', 202)])).toEqual([{ ...own('working'), terminalPids: [101, 202] }])
    expect(joinLiveAgents([], [own('idle'), own('idle', 202), own('idle', 101)])).toEqual([{ ...own('idle'), terminalPids: [101, 202] }])
  })

  it('a run is never idle: its missing state is not known, its idle is not taken', () => {
    expect(joinLiveAgents([run()], [own('idle')])).toEqual([own()])
    expect(joinLiveAgents([run('idle')], [own('idle')])).toEqual([own()])
    expect(joinLiveAgents([run('idle')], [])).toEqual([{ agentId: 'claude', cwd: '/ws/repo' }])
    expect(joinLiveAgents([run('needs-you')], [own('idle')])).toEqual([own('needs-you')])
  })

  it("an app's own sessions stay apart, each with its state and root processes (T-418)", () => {
    const crew = (pids?: number[], state?: LiveSession['state']): LiveSession => ({ sessionId: 's2', agent: 'claude', cwd: '/ws/repo', source: 'provider', job: null, ...(state ? { state } : {}), ...(pids ? { pids } : {}) })
    const entry = { agentId: 'claude', cwd: '/ws/repo' }
    expect(joinLiveAgents([crew([7], 'working'), crew([8], 'idle'), crew()], [own('idle')])).toEqual([own('idle'), { ...entry, state: 'working', pids: [7] }, { ...entry, state: 'idle', pids: [8] }, entry])
    expect(joinLiveAgents([crew([])], []).map(isBusyAgent)).toEqual([true])
    // One that changes no folder is no live agent.
    expect(joinLiveAgents([{ ...crew([7], 'working'), cwd: null }], [])).toEqual([])
  })

  it('root processes of a run or of an unknown source are kept; a tab is known by its terminal (T-418)', () => {
    const entry = { agentId: 'claude', cwd: '/ws/repo' }
    expect(joinLiveAgents([{ ...run('idle'), pids: [7] }, { ...tab('working'), source: 'other', pids: [8] }], [])).toEqual([{ ...entry, pids: [7] }, { ...entry, state: 'working', pids: [8] }])
    expect(joinLiveAgents([{ ...tab(), pids: [9] }], [own('idle')])).toEqual([own('idle')])
  })
})

describe('isBusyAgent (T-339)', () => {
  it('works, waits for the person or is not known — not idle', () => {
    expect(isBusyAgent({ state: 'working' })).toBe(true)
    expect(isBusyAgent({ state: 'needs-you' })).toBe(true)
    expect(isBusyAgent({})).toBe(true)
    expect(isBusyAgent({ state: 'idle' })).toBe(false)
  })

  it('a Runner run is busy whatever the app says; a tab at its empty prompt is not', () => {
    const run: LiveSession = { sessionId: null, agent: 'claude', cwd: '/ws/repo', source: 'run', job: 'Nightly' }
    const tab: LiveSession = { sessionId: 's1', agent: 'codex', cwd: '/ws/repo', source: 'tab', job: null }
    const idleTerminal: LiveAgent = { agentId: 'codex', cwd: '/ws/repo', state: 'idle', terminalPids: [101] }
    expect(joinLiveAgents([run, { ...run, state: 'idle' }], []).map(isBusyAgent)).toEqual([true])
    expect(joinLiveAgents([tab], [idleTerminal]).map(isBusyAgent)).toEqual([false])
  })
})

describe('pickRemoteBranches (T-362)', () => {
  const ref = (n: number, email = 'nora@example.com', committer = email): RemoteRef => ({
    name: `origin/team/b${String(n).padStart(3, '0')}`,
    tip: `tip${n}`,
    date: n * 1000,
    subject: `Change ${n}`,
    emails: [email, committer]
  })
  const names = (refs: readonly RemoteRef[]): string[] => refs.map((r) => r.name)

  it('yours by author or committer email, any case; the rest are others; each most recent first', () => {
    const refs = [ref(1), ref(2, 'Me@Example.com'), ref(3, 'nora@example.com', 'me@example.com'), ref(4)]
    const r = pickRemoteBranches(refs, 'me@example.com', {})
    expect(names(r.yours)).toEqual(['origin/team/b003', 'origin/team/b002'])
    expect(names(r.others)).toEqual(['origin/team/b004', 'origin/team/b001'])
    expect(r.summary).toEqual({ total: 4, others: 2, grouped: false, matched: 2, query: '' })
  })

  it('no user.email: nothing is yours', () => {
    const r = pickRemoteBranches([ref(1), ref(2)], null, {})
    expect(r.yours).toEqual([])
    expect(r.summary.others).toBe(2)
  })

  it(`up to ${OTHER_REMOTE_LIMIT} others: all listed, not grouped, whatever the request`, () => {
    const refs = Array.from({ length: OTHER_REMOTE_LIMIT }, (_, i) => ref(i + 1))
    const r = pickRemoteBranches(refs, 'me@example.com', { others: { query: 'zzz' } })
    expect(r.others).toHaveLength(OTHER_REMOTE_LIMIT)
    expect(r.summary).toEqual({ total: OTHER_REMOTE_LIMIT, others: OTHER_REMOTE_LIMIT, grouped: false, matched: OTHER_REMOTE_LIMIT, query: '' })
  })

  it('more than the limit: grouped, none listed until expanded; yours always listed', () => {
    const refs = [...Array.from({ length: 300 }, (_, i) => ref(i + 1)), ref(301, 'me@example.com')]
    const r = pickRemoteBranches(refs, 'me@example.com', {})
    expect(names(r.yours)).toEqual(['origin/team/b301'])
    expect(r.others).toEqual([])
    expect(r.summary).toEqual({ total: 301, others: 300, grouped: true, matched: 300, query: '' })
  })

  it('expanded: the most recent matches of the query (part of the name, any case), at most the limit', () => {
    const refs = Array.from({ length: 300 }, (_, i) => ref(i + 1))
    const all = pickRemoteBranches(refs, null, { others: { query: '' } })
    expect(all.others).toHaveLength(OTHER_REMOTE_LIMIT)
    expect(all.others[0].name).toBe('origin/team/b300')
    expect(all.summary.matched).toBe(300)
    const some = pickRemoteBranches(refs, null, { others: { query: ' B12 ' } })
    expect(names(some.others)).toEqual(['origin/team/b129', 'origin/team/b128', 'origin/team/b127', 'origin/team/b126', 'origin/team/b125', 'origin/team/b124', 'origin/team/b123', 'origin/team/b122', 'origin/team/b121', 'origin/team/b120'])
    expect(some.summary).toEqual({ total: 300, others: 300, grouped: true, matched: 10, query: 'B12' })
    expect(pickRemoteBranches(refs, null, { others: { query: 'nothing' } }).summary.matched).toBe(0)
  })
})

describe('fetchScopeOf (T-363)', () => {
  const all = allRefspec('origin')
  it('reads every branch, one by one, or a setting of its own', () => {
    expect(all).toBe('+refs/heads/*:refs/remotes/origin/*')
    expect(branchRefspec('origin', 'fix/a')).toBe('+refs/heads/fix/a:refs/remotes/origin/fix/a')
    expect(fetchScopeOf('origin', [all])).toEqual({ mode: 'all', branches: [] })
    expect(fetchScopeOf('origin', ['refs/heads/*:refs/remotes/origin/*'])).toEqual({ mode: 'all', branches: [] })
    expect(fetchScopeOf('origin', [branchRefspec('origin', 'main'), 'refs/heads/fix/a:refs/remotes/origin/fix/a'])).toEqual({
      mode: 'narrowed',
      branches: ['main', 'fix/a']
    })
  })
  it('refspecs outside refs/heads/ count neither way', () => {
    expect(fetchScopeOf('origin', [all, '+refs/pull/*/head:refs/remotes/origin/pr/*'])).toEqual({ mode: 'all', branches: [] })
    expect(fetchScopeOf('origin', [branchRefspec('origin', 'main'), '+refs/tags/*:refs/tags/*'])).toEqual({ mode: 'narrowed', branches: ['main'] })
  })
  it('a branch mapped elsewhere, a partial pattern, a negative refspec or no branch refspec: custom', () => {
    expect(fetchScopeOf('origin', ['+refs/heads/*:refs/remotes/upstream/*']).mode).toBe('custom')
    expect(fetchScopeOf('origin', ['+refs/heads/main:refs/remotes/origin/trunk']).mode).toBe('custom')
    expect(fetchScopeOf('origin', ['+refs/heads/feat/*:refs/remotes/origin/feat/*']).mode).toBe('custom')
    expect(fetchScopeOf('origin', [all, '^refs/heads/wip/*']).mode).toBe('custom')
    expect(fetchScopeOf('origin', []).mode).toBe('custom')
    expect(fetchScopeOf('origin', ['+refs/tags/*:refs/tags/*']).mode).toBe('custom')
  })
})

describe('isYours (T-363)', () => {
  it('the author or committer email, any case; nothing without an email', () => {
    expect(isYours({ emails: ['nora@example.com', 'User@Example.com'] }, 'user@example.com')).toBe(true)
    expect(isYours({ emails: ['nora@example.com'] }, ' user@example.com ')).toBe(false)
    expect(isYours({ emails: ['user@example.com'] }, null)).toBe(false)
    expect(isYours({ emails: [''] }, '')).toBe(false)
  })
})
