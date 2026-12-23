// T-422 — a repository's own worktrees are never among its changes, so no commit takes one in as a
// gitlink. Real git: a repo with worktrees in the places people and agents put them.

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { RepoState } from '@shared/git-state'

import { commitAll } from './commit'
import { discoverRepos, readRemotes, readRepoState, worktreesInside } from './repo-state'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const IDENTITY = ['-c', 'user.name=Nora', '-c', 'user.email=user@example.com', '-c', 'commit.gpgsign=false']
const ENV = { ...process.env, GIT_AUTHOR_NAME: 'Nora', GIT_AUTHOR_EMAIL: 'user@example.com', GIT_COMMITTER_NAME: 'Nora', GIT_COMMITTER_EMAIL: 'user@example.com' }

let root: string
let ws: string
let repo: string

const git = (cwd: string, ...args: string[]): string => execFileSync('git', [...IDENTITY, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

function write(path: string, text = 'x\n'): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function init(dir: string): void {
  write(join(dir, 'README.md'))
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'start')
}

const addWorktree = (path: string, branch: string): string => git(repo, 'worktree', 'add', '-q', '-b', branch, join(repo, path))

/** The repo as the main process reads it: a repo of the workspace, its roots found by the walk. */
async function read(at = 'quizlab'): Promise<RepoState> {
  return readRepoState(ws, at, await discoverRepos(ws), readRemotes(ws, at))
}
const listed = (s: RepoState): string[] => s.changes.map((c) => (c.dir ? `${c.path}/` : c.path)).sort()
const gitlinks = (): string[] => git(repo, 'ls-tree', '-r', 'HEAD').split('\n').filter((l) => l.startsWith('160000')).map((l) => l.split('\t')[1])

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pomade-t422-')))
  ws = join(root, 'ws')
  repo = join(ws, 'quizlab')
  init(repo)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe("a repository's own worktrees", () => {
  it('are not its changes in a dot folder, an ordinary one, or one that holds other new files, which are listed and committed', async () => {
    addWorktree('.crew/one', 'one')
    addWorktree('plain', 'two')
    addWorktree('.drafts/deep/three', 'three')
    addWorktree('a/b/c/d/four', 'four')
    expect(listed(await read())).toEqual([])
    write(join(repo, '.drafts', 'new.md'))
    write(join(repo, '.drafts', 'deep', 'more.md'))
    write(join(repo, 'a', 'b', 'c', 'note.md'))
    write(join(repo, '.crew', 'one', 'half-done.md'))
    const state = await read()
    expect(listed(state)).toEqual(['quizlab/.drafts/deep/more.md', 'quizlab/.drafts/new.md', 'quizlab/a/b/c/note.md'])

    await commitAll(state, ENV, 'All of it')
    expect(git(repo, 'show', '--format=', '--name-only', 'HEAD').trim().split('\n')).toEqual(['.drafts/deep/more.md', '.drafts/new.md', 'a/b/c/note.md'])
    expect(gitlinks()).toEqual([])
    expect(listed(await read())).toEqual([])
  })

  it('also of a repository read as a worktree of another, or through a symbolic link', async () => {
    addWorktree('.crew/one', 'one')
    const one = join(repo, '.crew', 'one')
    git(repo, 'worktree', 'add', '-q', '-b', 'inner', join(one, '.crew', 'inner'))
    write(join(one, 'new.md'))
    expect(await worktreesInside(one)).toEqual(['.crew/inner'])
    expect(listed(await readRepoState(one, '', [''], readRemotes(one, '')))).toEqual(['new.md'])
    symlinkSync(repo, join(root, 'link'))
    expect((await worktreesInside(join(root, 'link'))).sort()).toEqual(['.crew/one', '.crew/one/.crew/inner'])
  })

  it('leaves the rest as it was: a worktree elsewhere, a nested repository, an ignored worktree, one whose folder is gone', async () => {
    git(repo, 'worktree', 'add', '-q', '-b', 'out', join(root, 'out'))
    init(join(repo, '.vendor', 'lib'))
    addWorktree('.kept/one', 'one')
    write(join(repo, '.git', 'info', 'exclude'), '/.kept/\n')
    addWorktree('gone', 'gone')
    renameSync(join(repo, 'gone'), join(root, 'gone'))
    expect(await worktreesInside(repo)).toEqual(['.kept/one'])
    const state = await read()
    expect(listed(state)).toEqual(['quizlab/.vendor/'])
    expect(state.ignored).toEqual([{ path: 'quizlab/.kept', dir: true }])
    expect(state.ignoredHolders).toEqual([])
  })

  it('one committed as a gitlink before stays in the history, and is listed when its commit moved', async () => {
    addWorktree('.crew/one', 'one')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'With a gitlink')
    expect(listed(await read())).toEqual([])
    git(join(repo, '.crew', 'one'), 'commit', '-q', '--allow-empty', '-m', 'on')
    expect((await read()).changes).toEqual([{ path: 'quizlab/.crew/one', status: 'modified' }])
    expect(gitlinks()).toEqual(['.crew/one'])
  })
})
