import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { FetchMainAndYoursPreview, GitOpRequest } from '@shared/git-ops'
import type { RepoState } from '@shared/git-state'

// T-363 — which branches a repository fetches, on a real clone of a local bare remote: fetching only
// main and yours keeps main, yours and the followed, deletes the other remote-tracking refs and
// rewrites the refspecs; a later fetch brings no other branch and survives a kept branch deleted on
// the remote; a push covers its branch; Fetch a branch and Fetch all branches.

vi.mock('./git-state', () => ({ gitState: {}, operationOf: async () => null }))
vi.mock('./ws-path', () => ({ abs: (p: string) => p }))

const { fetchScopePreview, fetchScopeRun } = await import('./git-fetch-scope')
const { fetchFrom, pushTo, regexQuote } = await import('./git-run')
const { remoteHost } = await import('@shared/git-ops')

const root = realpathSync(mkdtempSync(join(tmpdir(), 'pomade-t363-')))
const remote = join(root, 'remote.git')
const other = join(root, 'other')
const clone = join(root, 'clone')
const saved = { global: process.env.GIT_CONFIG_GLOBAL, nosystem: process.env.GIT_CONFIG_NOSYSTEM }

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

/** `n` branches in `other`, each one commit by `who`, pushed. */
function pushBranches(prefix: string, n: number, who: string): void {
  const main = git(other, 'rev-parse', 'main')
  let stream = ''
  for (let i = 1; i <= n; i++) {
    stream += `commit refs/heads/${prefix}${i}\ncommitter ${who} 1800000000 +0000\ndata 3\nwip\nfrom ${main}\n\n`
  }
  execFileSync('git', ['fast-import', '--quiet'], { cwd: other, input: stream })
  git(other, 'push', '-q', 'origin', `refs/heads/${prefix}*:refs/heads/${prefix}*`)
}

const state = (): RepoState =>
  ({ root: 'clone', name: 'clone', absPath: clone, remoteUrl: remote, branch: 'main', head: null, upstream: 'origin/main', ahead: 0, behind: 0, hasCommits: true, changes: [], ignored: [], ignoredHolders: [] }) as RepoState

async function run(req: GitOpRequest): Promise<{ ok: boolean; message?: string }> {
  const p = await fetchScopePreview(state(), req as never)
  const r = await fetchScopeRun(state(), req as never, { token: p.token })
  return r.ok ? { ok: true, message: r.message } : { ok: false, message: r.failure.message }
}

const remoteRefs = (): string[] => git(clone, 'for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin/').split('\n').filter(Boolean).sort()
const refspecs = (): string[] => git(clone, 'config', '--get-all', 'remote.origin.fetch').split('\n')
const net = { net: { action: 'get' as const, host: remoteHost(remote), url: remote } }

beforeAll(() => {
  writeFileSync(join(root, 'gitconfig'), '[user]\n\tname = Nora\n\temail = user@example.com\n[init]\n\tdefaultBranch = main\n')
  process.env.GIT_CONFIG_GLOBAL = join(root, 'gitconfig')
  process.env.GIT_CONFIG_NOSYSTEM = '1'
  git(root, 'init', '-q', '--bare', '-b', 'main', remote)
  git(root, 'clone', '-q', remote, other)
  git(other, 'commit', '-q', '--allow-empty', '-m', 'start')
  git(other, 'push', '-q', 'origin', 'main')
  pushBranches('team/b', 30, 'Ana <ana@example.com>')
  pushBranches('mine/b', 2, 'Nora <USER@example.com>')
  git(root, 'clone', '-q', remote, clone)
  git(clone, 'branch', '-q', '--track', 'follow', 'origin/team/b7')
})

afterAll(() => {
  if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL
  else process.env.GIT_CONFIG_GLOBAL = saved.global
  if (saved.nosystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM
  else process.env.GIT_CONFIG_NOSYSTEM = saved.nosystem
  rmSync(root, { recursive: true, force: true })
})

describe('git-fetch-scope (T-363)', () => {
  it('regexQuote matches exactly the text', () => {
    const re = new RegExp(regexQuote('+refs/heads/a.b*:x'))
    expect(re.test('+refs/heads/a.b*:x')).toBe(true)
    expect(re.test('+refs/heads/aXb*:x')).toBe(false)
  })

  it('the preview names what stays — main, yours, the followed — and how many go', async () => {
    const p = (await fetchScopePreview(state(), { op: 'fetch-main-and-yours' })) as FetchMainAndYoursPreview
    expect(p.blocked).toBeNull()
    expect(p.stays).toEqual([
      { branch: 'origin/main', why: 'main', by: ['main'] },
      { branch: 'origin/mine/b1', why: 'yours', by: [] },
      { branch: 'origin/mine/b2', why: 'yours', by: [] },
      { branch: 'origin/team/b7', why: 'followed', by: ['follow'] }
    ])
    expect(p.goes).toBe(29)
    expect('plan' in p).toBe(false)
  })

  it('narrowing deletes the others, rewrites the refspecs and leaves local branches alone', async () => {
    const follow = git(clone, 'rev-parse', 'follow')
    expect((await run({ op: 'fetch-main-and-yours' })).ok).toBe(true)
    expect(remoteRefs()).toEqual(['HEAD', 'main', 'mine/b1', 'mine/b2', 'team/b7'])
    expect(refspecs()).toEqual(['main', 'mine/b1', 'mine/b2', 'team/b7'].map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`))
    expect(git(clone, 'rev-parse', 'follow')).toBe(follow)
    expect(git(clone, 'rev-parse', '--abbrev-ref', 'follow@{u}')).toBe('origin/team/b7')
    const again = await fetchScopePreview(state(), { op: 'fetch-main-and-yours' })
    expect(again.blocked?.message).toBe('origin fetches only main and yours already.')
  })

  it('a later fetch brings no other branch, and survives a kept branch deleted on the remote', async () => {
    pushBranches('late/b', 1, 'Ana <ana@example.com>')
    git(other, 'push', '-q', 'origin', '--delete', 'mine/b2')
    await fetchFrom(clone, process.env, 'origin', net)
    expect(remoteRefs()).toEqual(['HEAD', 'main', 'mine/b1', 'team/b7'])
    expect(refspecs()).not.toContain('+refs/heads/mine/b2:refs/remotes/origin/mine/b2')
  })

  it('a push of a new branch adds its refspec, so it gets a remote-tracking branch', async () => {
    git(clone, 'branch', '-q', 'pushed', 'main')
    await pushTo(clone, process.env, 'pushed', { remote: 'origin', branch: 'pushed', url: remote, host: remoteHost(remote), setUpstream: true })
    expect(refspecs()).toContain('+refs/heads/pushed:refs/remotes/origin/pushed')
    expect(git(clone, 'rev-parse', '--abbrev-ref', 'pushed@{u}')).toBe('origin/pushed')
  })

  it('Fetch a branch brings one by name; a name the remote lacks changes nothing', async () => {
    expect(await run({ op: 'fetch-branch', name: 'origin/team/b12' })).toEqual({ ok: true, message: 'Fetched origin/team/b12 — it comes with main and yours from now on.' })
    expect(remoteRefs()).toContain('team/b12')
    const before = refspecs()
    const missing = await run({ op: 'fetch-branch', name: 'nope' })
    expect(missing.ok).toBe(false)
    expect(missing.message).toMatch(/has no branch “nope” — nothing was changed\.$/)
    expect(refspecs()).toEqual(before)
    const blocked = await fetchScopePreview(state(), { op: 'fetch-branch', name: 'team/b12' })
    expect(blocked.blocked?.message).toBe('origin/team/b12 is fetched already.')
  })

  it('Fetch all branches puts the wildcard back and fetches them all', async () => {
    expect((await run({ op: 'fetch-all-branches' })).ok).toBe(true)
    expect(refspecs()).toEqual(['+refs/heads/*:refs/remotes/origin/*'])
    expect(remoteRefs()).toHaveLength(1 + 1 + 30 + 1 + 1 + 1) // HEAD, main, team, mine/b1, late/b1, pushed
  })
})
