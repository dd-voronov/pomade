// T-386 — `pomade-git` on branches and worktrees, against real repos in temp dirs: a workspace
// whose project holds the repo, a test user data and home, git's config isolated. What the Git
// panel shares with it is git-core/branches.ts; the panel's own specs cover it from that side.

import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { isGitBranchOutput, type GitBranchOutput, type GitBranchResult, type LiveAgentEntry } from 'pomade-kit/protocol'

import type { LiveAgent } from '@shared/git-branches'
import { summarizeRuns } from '@shared/git-runs'

import { agentProcessesIn, type AgentProcess } from './agent-processes'
import { branchesPreview, branchesRun, type BranchWorld } from './branches'
import { main, parseArgs, type CommandDeps } from './command'
import { LANDINGS_FILE } from './landings'
import type { AgentProbe } from './live-agents'
import { tryLockRepo } from './lock'
import { readRemotes, readRepoState } from './repo-state'

// Every test runs tens of git processes: the budget is for real work on a loaded machine.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

let scratch: string
const savedEnv = { ...process.env }

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

async function write(path: string, text: string, mode?: number): Promise<void> {
  await fs.mkdir(join(path, '..'), { recursive: true })
  await fs.writeFile(path, text)
  if (mode) await fs.chmod(path, mode)
}

interface Fixture {
  root: string
  ws: string
  repo: string
  userData: string
  home: string
}

let n = 0
/** A workspace with one project, `Projects/quizlab`, whose folder is the repo: main with one commit. The
 *  file holds the folder as a hand-typed `./Projects/quizlab`, which reads as the same project. */
async function fixture(): Promise<Fixture> {
  const root = join(scratch, `f${++n}`)
  const ws = join(root, 'ws')
  const repo = join(ws, 'Projects', 'quizlab')
  const home = join(root, 'home')
  await write(join(repo, '.gitignore'), '*.log\n')
  await write(join(repo, 'notes.md'), 'one\n')
  await write(join(repo, 'debug.log'), 'ignored, never touched\n')
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'start')
  await write(join(ws, '.pomade', 'workspace.json'), JSON.stringify({ groups: [], projects: [{ id: 'p', rootPath: './Projects/quizlab' }] }))
  await write(join(home, 'workspace'), `${ws}\n`)
  return { root, ws, repo, userData: join(root, 'ud'), home }
}

const noAgents: AgentProbe = { pomade: async () => null, processes: async () => [] }

interface Ran {
  code: number
  out: GitBranchOutput
  r: GitBranchResult
}

async function run(f: Fixture, argv: string[], agents: AgentProbe = noAgents, over: Partial<CommandDeps> = {}): Promise<Ran> {
  const text: string[] = []
  const code = await main([...argv, '--json'], {
    env: {},
    cwd: f.root,
    now: Date.now,
    stdout: (t) => text.push(t),
    stderr: () => {},
    agents: () => agents,
    userData: () => f.userData,
    home: () => f.home,
    ...over
  })
  const out = JSON.parse(text.join('')) as GitBranchOutput
  expect(isGitBranchOutput(out)).toBe(true)
  return { code, out, r: out.results[0] }
}

/** HEAD, the branch, every ref, the index, the full status and every file's bytes. */
async function snapshot(repo: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  const walk = async (dir: string): Promise<void> => {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === '.pomade') continue
      const p = join(dir, e.name)
      if (e.isDirectory()) await walk(p)
      else files[relative(repo, p)] = createHash('sha1').update(await fs.readFile(p)).digest('hex')
    }
  }
  await walk(repo)
  return {
    head: git(repo, 'rev-parse', 'HEAD'),
    branch: git(repo, 'symbolic-ref', 'HEAD'),
    refs: git(repo, 'for-each-ref'),
    worktrees: git(repo, 'worktree', 'list', '--porcelain'),
    index: git(repo, 'ls-files', '-s'),
    status: git(repo, 'status', '--porcelain=v2', '--ignored'),
    files: JSON.stringify(files)
  }
}

async function commitIn(cwd: string, file: string, text: string, message: string): Promise<string> {
  await write(join(cwd, file), text)
  git(cwd, 'add', '-A')
  git(cwd, 'commit', '-q', '-m', message)
  return git(cwd, 'rev-parse', 'HEAD')
}

/** A new branch in its worktree with one commit; the folder. */
async function branchWith(f: Fixture, branch: string, file = 'new.md', text = 'new\n'): Promise<string> {
  const { r } = await run(f, ['worktree', 'quizlab', branch, '--new'])
  expect(r.status).toBe('done')
  await commitIn(r.worktree!, file, text, `Work on ${branch}`)
  return r.worktree!
}

beforeAll(async () => {
  scratch = await fs.realpath(await mkdtemp(join(tmpdir(), 'pomade-git-branch-')))
  await write(join(scratch, 'gitconfig'), '[user]\n\tname = Pomade Test\n\temail = t@pomade.test\n[commit]\n\tgpgsign = false\n')
  process.env.GIT_CONFIG_GLOBAL = join(scratch, 'gitconfig')
  process.env.GIT_CONFIG_NOSYSTEM = '1'
})

afterAll(async () => {
  process.env = savedEnv
  await fs.rm(scratch, { recursive: true, force: true })
})

let f: Fixture
beforeEach(async () => {
  f = await fixture()
})

describe('the command line', () => {
  it('a branch operation takes one repo and one branch; list takes repos', () => {
    expect(parseArgs(['worktree', 'quizlab', 'fix', '--new'])).toMatchObject({ op: 'worktree', repos: ['quizlab'], branch: 'fix', create: true })
    expect(parseArgs(['merge', 'quizlab', 'fix', '--merge-commit', '-m', 'Fix'])).toMatchObject({ op: 'merge', branch: 'fix', mergeCommit: true, message: 'Fix' })
    expect(parseArgs(['list', 'quizlab', 'Knowledge'])).toMatchObject({ op: 'list', repos: ['quizlab', 'Knowledge'] })
    expect(parseArgs(['merge', 'quizlab'])).toEqual({ error: 'merge takes one repo and one branch.' })
    expect(parseArgs(['remove', 'quizlab', 'a', 'b'])).toEqual({ error: 'remove takes one repo and one branch.' })
    expect(parseArgs(['list'])).toEqual({ error: 'Name at least one repo.' })
  })

  it('an option of another operation, or a force, is refused; --help after an operation is help', () => {
    expect(parseArgs(['merge', 'quizlab', 'fix', '--new'])).toEqual({ error: '--new is for worktree.' })
    expect(parseArgs(['remove', 'quizlab', 'fix', '--merge-commit'])).toEqual({ error: '--merge-commit is for merge.' })
    expect(parseArgs(['rebase', 'quizlab', 'fix', '-m', 'x'])).toEqual({ error: '--message is for commit-push and merge.' })
    expect(parseArgs(['remove', 'quizlab', 'fix', '--force'])).toEqual({ error: 'Unknown option "--force".' })
    expect(parseArgs(['merge', '--help'])).toEqual({ error: '' })
  })
})

describe('from a branch to main', () => {
  it('a worktree on a new branch, a commit in it, a squash into main, the branch removed — each step in the run log', async () => {
    const made = await run(f, ['worktree', 'quizlab', 'fix/login', '--new'])
    const folder = join(f.repo, '.pomade/worktrees/quizlab/fix-login')
    expect(made.code).toBe(0)
    expect(made.r).toMatchObject({ repo: 'quizlab', path: f.repo, op: 'worktree', status: 'done', reason: null, branch: 'fix/login', worktree: folder, commit: null })
    expect(made.r.steps.map((s) => [s.step, s.outcome])).toEqual([['branch', 'done'], ['worktree', 'done']])
    expect(git(folder, 'symbolic-ref', '--short', 'HEAD')).toBe('fix/login')
    expect(git(f.repo, 'status', '--porcelain')).toBe('')
    const tip = await commitIn(folder, 'login.md', 'login\n', 'Fix the login')

    const listed = await run(f, ['list', 'quizlab'])
    expect(listed.r.list).toEqual({
      main: 'main',
      checkout: { branch: 'main', uncommitted: 0, agents: [] },
      branches: [{ branch: 'fix/login', tip, worktree: folder, current: false, ahead: 1, behind: 0, uncommitted: 0, landed: false, agents: [] }]
    })

    const merged = await run(f, ['merge', 'quizlab', 'fix/login', '--message', 'Login works again'])
    const head = git(f.repo, 'rev-parse', 'HEAD')
    expect(merged.r).toMatchObject({ status: 'done', commit: head, branch: 'fix/login', worktree: folder, conflicts: [] })
    expect(merged.r.steps.map((s) => [s.step, s.outcome])).toEqual([['agents', 'done'], ['merge', 'done']])
    expect(git(f.repo, 'log', '-1', '--format=%s|%P')).toBe(`Login works again|${git(f.repo, 'rev-parse', 'HEAD~1')}`)
    expect((await run(f, ['list', 'quizlab'])).r.list?.branches[0]).toMatchObject({ ahead: 1, landed: true })

    // Landed already: a second merge makes no second commit.
    const again = await run(f, ['merge', 'quizlab', 'fix/login'])
    expect(again.r).toMatchObject({ status: 'done', commit: null, steps: [{ step: 'merge', outcome: 'skipped', detail: `“fix/login” is on main already, as ${head.slice(0, 7)}` }] })

    const removed = await run(f, ['remove', 'quizlab', 'fix/login'])
    expect(removed.r).toMatchObject({ status: 'done', worktree: folder })
    expect(removed.r.steps.map((s) => [s.step, s.outcome])).toEqual([['agents', 'done'], ['worktree', 'done'], ['branch', 'done']])
    expect(git(f.repo, 'for-each-ref', '--format=%(refname)', 'refs/heads')).toBe('refs/heads/main')
    await expect(fs.access(folder)).rejects.toThrow()
    await expect(fs.access(join(f.repo, '.git', LANDINGS_FILE))).rejects.toThrow()

    // `list` leaves no line: the last run stays the one that changed something.
    await run(f, ['list', 'quizlab'])
    const log = await fs.readFile(join(f.userData, 'git', 'runs.jsonl'), 'utf8')
    expect(log.trim().split('\n').map((l) => (JSON.parse(l) as { result: GitBranchResult }).result.op)).toEqual(['worktree', 'merge', 'merge', 'remove'])
    expect(summarizeRuns(log).get(f.repo)?.result.op).toBe('remove')
  })

  it('--merge-commit keeps the commits; without --message the message is the panel’s prefill', async () => {
    const folder = await branchWith(f, 'fix')
    await commitIn(folder, 'more.md', 'more\n', 'More work')
    const { r } = await run(f, ['merge', folder, 'fix', '--merge-commit'])
    // Named by its worktree, the repo is still its own checkout.
    expect(r).toMatchObject({ status: 'done', repo: 'quizlab', path: f.repo })
    expect(git(f.repo, 'log', '-1', '--format=%P').split(' ')).toHaveLength(2)
    expect(git(f.repo, 'log', '-1', '--format=%B')).toBe('fix\n\n- Work on fix\n- More work')
    expect((await run(f, ['remove', 'quizlab', 'fix'])).r.status).toBe('done')
  })

  it('rebase puts the branch on top of main; on top already, there is nothing to do', async () => {
    const folder = await branchWith(f, 'fix')
    await commitIn(f.repo, 'main.md', 'main\n', 'Main moves')
    const { r } = await run(f, ['rebase', 'quizlab', 'fix'])
    expect(r).toMatchObject({ status: 'done', worktree: folder })
    expect(git(f.repo, 'merge-base', 'main', 'fix')).toBe(git(f.repo, 'rev-parse', 'main'))
    const again = await run(f, ['rebase', 'quizlab', 'fix'])
    expect(again.r).toMatchObject({ status: 'done', reason: null, steps: [{ step: 'rebase', outcome: 'skipped' }] })
  })
})

describe('worktree', () => {
  it('an existing branch, and one only on a remote', async () => {
    git(f.repo, 'branch', 'old')
    expect((await run(f, ['worktree', 'quizlab', 'old'])).r).toMatchObject({ status: 'done', branch: 'old', worktree: join(f.repo, '.pomade/worktrees/quizlab/old') })
    const remote = join(f.root, 'remote.git')
    git(f.repo, 'clone', '-q', '--bare', f.repo, remote)
    git(remote, 'branch', 'theirs', 'main')
    git(f.repo, 'remote', 'add', 'origin', remote)
    git(f.repo, 'fetch', '-q', 'origin')
    const { r } = await run(f, ['worktree', 'quizlab', 'origin/theirs'])
    expect(r).toMatchObject({ status: 'done', branch: 'theirs' })
    expect(git(r.worktree!, 'rev-parse', '--abbrev-ref', '@{u}')).toBe('origin/theirs')
  })

  it('refuses a branch that is not there, one that is with --new, one checked out, and a bad name', async () => {
    git(f.repo, 'branch', 'old')
    const before = await snapshot(f.repo)
    const reason = async (...args: string[]): Promise<string | null> => {
      const { code, r } = await run(f, ['worktree', 'quizlab', ...args])
      expect([code, r.status, r.worktree]).toEqual([1, 'failed', null])
      return r.reason
    }
    expect(await reason('typo')).toBe('There is no branch “typo” here. Add --new to make it from main.')
    expect(await reason('old', '--new')).toBe('A branch “old” already exists.')
    expect(await reason('main')).toBe('“main” is this checkout’s branch already — it is open right here.')
    expect(await reason('a..b', '--new')).toContain('can’t be a branch name')
    expect(await snapshot(f.repo)).toEqual(before)
    const { r } = await run(f, ['worktree', 'quizlab', 'old'])
    expect(await reason('old')).toBe(`“old” is checked out already in ${r.worktree}.`)
  })

  it('a checkout that fails leaves neither the folder nor the new branch', async () => {
    await write(join(f.repo, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\necho no room >&2\nexit 1\n', 0o755)
    const before = await snapshot(f.repo)
    const { r } = await run(f, ['worktree', 'quizlab', 'fix', '--new'])
    expect(r).toMatchObject({ status: 'failed', worktree: null })
    expect(r.reason).toContain('Nothing was left behind.')
    expect(await snapshot(f.repo)).toEqual(before)
    await expect(fs.access(join(f.repo, '.pomade/worktrees/quizlab/fix'))).rejects.toThrow()
  })

  it('a repo outside the workspace gets its folder inside itself', async () => {
    const lone = join(f.root, 'lone')
    await write(join(lone, 'a.md'), 'a\n')
    git(lone, 'init', '-q', '-b', 'main')
    git(lone, 'add', '-A')
    git(lone, 'commit', '-q', '-m', 'start')
    expect((await run(f, ['worktree', lone, 'fix', '--new'])).r.worktree).toBe(join(lone, '.pomade/worktrees/lone/fix'))
    expect(git(lone, 'status', '--porcelain')).toBe('')
  })
})

describe('a merge or rebase that cannot finish puts everything back', () => {
  it('a conflict names the files; checkout, HEAD, the branch and its worktree are as before', async () => {
    const folder = await branchWith(f, 'fix', 'docs/notes.md', 'theirs\n')
    await commitIn(folder, 'notes.md', 'branch\n', 'Branch notes')
    await commitIn(f.repo, 'notes.md', 'main\n', 'Main notes')
    const before = [await snapshot(f.repo), await snapshot(folder)]
    const merged = await run(f, ['merge', 'quizlab', 'fix'])
    expect(merged.code).toBe(1)
    expect(merged.r).toMatchObject({ status: 'failed', commit: null, conflicts: ['notes.md'] })
    expect(merged.r.reason).toBe(
      `“fix” conflicts with main in notes.md. Nothing was changed — the repository is exactly as before. Solve it in its worktree (${folder}): git rebase main, then pomade-git merge again.`
    )
    const rebased = await run(f, ['rebase', 'quizlab', 'fix'])
    expect(rebased.r).toMatchObject({ status: 'failed', conflicts: ['notes.md'] })
    expect(rebased.r.reason).toContain('“fix” is exactly as before.')
    expect(rebased.r.reason).not.toContain('conflict tab')
    expect([await snapshot(f.repo), await snapshot(folder)]).toEqual(before)
    await expect(fs.access(join(f.repo, '.git', 'MERGE_HEAD'))).rejects.toThrow()
  })

  it.each([[[]], [['--merge-commit']]])('a hook that refuses the commit: nothing stays staged (%j)', async (extra) => {
    await branchWith(f, 'fix')
    await write(join(f.repo, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho tests are red >&2\nexit 1\n', 0o755)
    const before = await snapshot(f.repo)
    const { r } = await run(f, ['merge', 'quizlab', 'fix', ...extra])
    expect(r).toMatchObject({ status: 'failed', commit: null, conflicts: [] })
    expect(r.reason).toBe('Merging “fix” failed: the commit was not made (tests are red). Nothing was changed — the repository is exactly as before.')
    expect(await snapshot(f.repo)).toEqual(before)
  })
})

describe('what it refuses', () => {
  it('to merge into a checkout that is dirty or not on main, or work that is not committed', async () => {
    const folder = await branchWith(f, 'fix')
    const reason = async (): Promise<string | null> => (await run(f, ['merge', 'quizlab', 'fix'])).r.reason
    await write(join(folder, 'left.md'), 'not committed\n')
    expect(await reason()).toContain('has 1 uncommitted change in its worktree')
    await fs.rm(join(folder, 'left.md'))
    await write(join(f.repo, 'mine.md'), 'mine\n')
    expect(await reason()).toContain('There are uncommitted changes on main here.')
    await fs.rm(join(f.repo, 'mine.md'))
    git(f.repo, 'switch', '-q', '-c', 'side')
    expect(await reason()).toBe('This checkout is on “side” — a merge lands on main here, so switch it to main first.')
  })

  it('to remove a branch that has not landed, whose landing no longer holds, or whose worktree is dirty', async () => {
    const folder = await branchWith(f, 'fix')
    const reason = async (): Promise<string | null> => {
      const before = await snapshot(f.repo)
      const { r } = await run(f, ['remove', 'quizlab', 'fix'])
      expect(r.status).toBe('failed')
      expect(await snapshot(f.repo)).toEqual(before)
      return r.reason
    }
    const notLanded = '“fix” has not landed on main — Pomade removes a branch only when its work is in main.'
    expect(await reason()).toBe(notLanded)
    expect((await run(f, ['merge', 'quizlab', 'fix'])).r.status).toBe('done')
    await write(join(folder, 'left.md'), 'not committed\n')
    expect(await reason()).toContain('has 1 uncommitted change')
    // The branch moved on since: what was squashed is not all of it.
    await commitIn(folder, 'left.md', 'later\n', 'Later')
    expect(await reason()).toBe(notLanded)
    git(folder, 'update-ref', 'refs/heads/fix', 'fix~1')
    git(folder, 'restore', '--staged', '.')
    await fs.rm(join(folder, 'left.md'))
    // The squash commit is not on main any more (amended, as a rebase would rewrite it).
    git(f.repo, 'commit', '-q', '--amend', '-m', 'Rewritten')
    expect(await reason()).toBe(notLanded)
  })

  it('a landing record it cannot trust says nothing landed', async () => {
    await branchWith(f, 'fix')
    const file = join(f.repo, '.git', LANDINGS_FILE)
    for (const text of ['{', '[{"branch":"fix"}]', JSON.stringify([{ branch: 'fix', tip: git(f.repo, 'rev-parse', 'fix'), commit: 'f'.repeat(40) }])]) {
      await fs.writeFile(file, text)
      expect((await run(f, ['remove', 'quizlab', 'fix'])).r.status).toBe('failed')
    }
    expect(git(f.repo, 'rev-parse', '--verify', 'fix')).not.toBe('')
  })

  it('to remove the worktree it is run from, or that the agent running it works in', async () => {
    const folder = await branchWith(f, 'fix')
    await run(f, ['merge', 'quizlab', 'fix'])
    const shell = await run(f, ['remove', 'quizlab', 'fix'], noAgents, { cwd: folder })
    expect(shell.r.reason).toBe(`Its worktree (${folder}) is the folder you work in — run this from another folder, such as ${f.repo}.`)
    const caller: AgentProbe = { ...noAgents, processes: async () => [{ pid: 7, agent: 'claude', cwd: folder, ancestors: [] }], self: async () => [9, 7] }
    expect((await run(f, ['remove', 'quizlab', 'fix'], caller)).r.reason).toContain('is the folder you work in')
    expect((await run(f, ['remove', 'quizlab', 'fix'])).r.status).toBe('done')
  })

  it('while the Git panel, or a run in the branch’s worktree, holds a lock', async () => {
    const folder = await branchWith(f, 'fix')
    for (const path of [f.repo, folder]) {
      const held = await tryLockRepo(path, 'Commit & push')
      const { code, r } = await run(f, ['merge', 'quizlab', 'fix', '--wait', '0'])
      expect([code, r.status, r.reason]).toEqual([0, 'skipped', 'busy — “Commit & push” is running in this repository'])
      if (held.ok) await held.release()
    }
    // Neither lock was left behind by the refused runs.
    expect((await run(f, ['merge', 'quizlab', 'fix', '--wait', '0'])).r.status).toBe('done')
  })
})

describe('agents', () => {
  const says = (entries: LiveAgentEntry[], processes: AgentProcess[] = [], self: number[] = [], noFolderPids: number[] = []): AgentProbe => ({
    pomade: async () => ({ agents: entries, noFolderPids }),
    processes: async () => processes,
    self: async () => self
  })

  it('rebase and remove wait for an agent in the worktree, idle or not; merge only for a busy one in the checkout', async () => {
    const folder = await branchWith(f, 'fix')
    await commitIn(f.repo, 'main.md', 'main\n', 'Main moves')
    const inFolder = says([{ agentId: 'claude', cwd: folder, state: 'idle' }])
    const { code, r } = await run(f, ['rebase', 'quizlab', 'fix'], inFolder)
    expect([code, r.status, r.reason]).toEqual([0, 'skipped', 'agent working'])
    expect(r.steps).toEqual([
      { step: 'agents', outcome: 'skipped', detail: `An agent is working here (claude in ${folder}) — this waits until it ends, so nothing changes under its feet.` }
    ])
    expect((await run(f, ['merge', 'quizlab', 'fix'], says([{ agentId: 'codex', cwd: f.repo, state: 'working' }]))).r.reason).toBe('agent working')
    expect((await run(f, ['list', 'quizlab'], inFolder)).r.list?.branches[0].agents).toEqual(['claude'])
    // Working in the branch's worktree, idle in the checkout, or in the folder above it: none holds a
    // merge, as in the panel.
    const beside: LiveAgentEntry[] = [{ agentId: 'claude', cwd: folder, state: 'working' }, { agentId: 'codex', cwd: f.repo, state: 'idle' }, { agentId: 'claude', cwd: f.ws }]
    expect((await run(f, ['merge', 'quizlab', 'fix'], says(beside))).r.status).toBe('done')
    expect((await run(f, ['remove', 'quizlab', 'fix'], inFolder)).r.reason).toBe('agent working')
    expect((await run(f, ['remove', 'quizlab', 'fix'])).r.status).toBe('done')
  })

  it('the agent that runs the command does not hold it; another one with its name and folder does', async () => {
    await branchWith(f, 'fix')
    const mine: AgentProcess = { pid: 20, agent: 'claude', cwd: f.repo, ancestors: [10] }
    const other: AgentProcess = { pid: 40, agent: 'claude', cwd: f.repo, ancestors: [30] }
    const self = [22, 21, 20, 10]
    const entry = (terminalPids?: number[]): LiveAgentEntry => ({ agentId: 'claude', cwd: f.repo, state: 'working', ...(terminalPids ? { terminalPids } : {}) })
    const status = async (probe: AgentProbe): Promise<string> => (await run(f, ['merge', 'quizlab', 'fix'], probe)).r.status
    // One entry of Pomade's stands for both terminals; the other's process gives it away too.
    expect(await status(says([entry([10, 30])], [mine], self))).toBe('skipped')
    expect(await status(says([entry([10])], [mine, other], self))).toBe('skipped')
    expect(await status(says([entry()], [mine, other], self))).toBe('skipped')
    // A shell that is not the caller's: an agent Pomade sees, whatever its process says.
    expect(await status(says([entry([30])], [], self))).toBe('skipped')
    expect(await status(says([entry([10])], [mine], self))).toBe('done')
  })

  it('a Runner run, which has no terminal, is known by its folder and name', async () => {
    await branchWith(f, 'fix')
    const mine: AgentProcess = { pid: 20, agent: 'claude', cwd: f.repo, ancestors: [10] }
    const probe = says([{ agentId: 'claude', cwd: f.repo }], [mine], [21, 20, 10])
    expect((await run(f, ['merge', 'quizlab', 'fix'], probe)).r.status).toBe('done')
  })

  it('commit-push from an agent’s own terminal goes on too', async () => {
    await write(join(f.repo, 'notes.md'), 'changed\n')
    const probe = says([{ agentId: 'claude', cwd: f.repo, state: 'working', terminalPids: [10] }], [{ pid: 20, agent: 'claude', cwd: f.repo, ancestors: [10] }], [21, 20, 10])
    const text: string[] = []
    const deps = { env: {}, cwd: f.root, now: Date.now, stdout: (t: string) => text.push(t), stderr: () => {}, agents: () => probe, userData: () => f.userData, home: () => f.home }
    expect(await main(['commit-push', 'quizlab', '--json'], deps)).toBe(0)
    expect(text.join('')).toContain('"status": "done"')
    expect(git(f.repo, 'status', '--porcelain')).toBe('')
  })

  it('an app’s session is known by its root process: it goes on, and waits for another one of that app (T-418)', async () => {
    const folder = await branchWith(f, 'fix')
    const self = [22, 21, 20, 10]
    const crew = (pid: number, cwd = f.repo): LiveAgent => ({ agentId: 'crew', cwd, state: 'working', pids: [pid] })
    expect((await run(f, ['merge', 'quizlab', 'fix'], says([crew(20), crew(30)], [], self))).r.reason).toBe('agent working')
    expect((await run(f, ['merge', 'quizlab', 'fix'], says([crew(20)], [], self))).r.status).toBe('done')
    // Its own worktree it cannot remove.
    expect((await run(f, ['remove', 'quizlab', 'fix'], says([crew(20, folder)], [], self))).r).toMatchObject({ status: 'failed', reason: expect.stringContaining('is the folder you work in') })
  })

  it('a session that changes no folder holds nothing, wherever its process stands; an unreported process there does', async () => {
    const folder = await branchWith(f, 'fix')
    await commitIn(f.repo, 'main.md', 'main\n', 'Main moves')
    const mates = [f.repo, folder].map((cwd, i): AgentProcess => ({ pid: 20 + i, agent: 'claude', cwd, ancestors: [10] }))
    const mate = says([], mates, [], [20, 21])
    for (const op of ['rebase', 'merge', 'remove']) {
      expect((await run(f, [op, 'quizlab', 'fix'], says([], mates))).r.reason).toBe('agent working')
      expect((await run(f, [op, 'quizlab', 'fix'], mate)).r.status).toBe('done')
    }
  })

  it('an agent process in the worktree holds it with Pomade closed', async () => {
    const folder = await branchWith(f, 'fix')
    const agent = join(f.root, 'bin', 'claude')
    await write(agent, '#!/bin/sh\nwhile true; do sleep 1; done\n', 0o755)
    const proc = spawn(agent, [], { cwd: folder, stdio: 'ignore', detached: true })
    try {
      const closed: AgentProbe = { pomade: async () => null, processes: agentProcessesIn }
      await expect.poll(async () => (await agentProcessesIn(folder)).length, { timeout: 10_000 }).toBe(1)
      expect((await run(f, ['merge', 'quizlab', 'fix'], closed)).r.status).toBe('done')
      expect((await run(f, ['remove', 'quizlab', 'fix'], closed)).r.reason).toBe('agent working')
    } finally {
      process.kill(-proc.pid!, 'SIGKILL')
    }
  })
})

describe('with the Git panel', () => {
  const panel: BranchWorld = { liveIn: async () => [], projectRoots: async () => ['Projects/quizlab'], unattended: false }
  const root = 'Projects/quizlab'
  const state = (): ReturnType<typeof readRepoState> => readRepoState(f.ws, root, [root], readRemotes(f.ws, root))
  const inPanel = async (req: Parameters<typeof branchesPreview>[2], message?: string): ReturnType<typeof branchesRun> =>
    branchesRun(panel, await state(), req, { token: (await branchesPreview(panel, await state(), req)).token, message })

  it('a branch the panel squashed is removed by the command, and the other way round', async () => {
    await branchWith(f, 'one', 'one.md')
    expect(await inPanel({ op: 'merge-branch', branch: 'one', mode: 'squash' }, 'One')).toMatchObject({ ok: true, landed: { branch: 'one' } })
    expect((await run(f, ['remove', 'quizlab', 'one'])).r.status).toBe('done')

    await branchWith(f, 'two', 'two.md')
    expect((await run(f, ['merge', 'quizlab', 'two'])).r.status).toBe('done')
    expect(await inPanel({ op: 'remove-landed', branch: 'two' })).toMatchObject({ ok: true })
    expect(git(f.repo, 'for-each-ref', '--format=%(refname)', 'refs/heads')).toBe('refs/heads/main')
  })

  it('the panel still stops on a conflict, for its conflict tab', async () => {
    await branchWith(f, 'fix', 'notes.md', 'branch\n')
    await commitIn(f.repo, 'notes.md', 'main\n', 'Main notes')
    expect(await inPanel({ op: 'merge-branch', branch: 'fix', mode: 'squash' }, 'Fix')).toMatchObject({ ok: true, paused: { files: ['Projects/quizlab/notes.md'] } })
    // The command leaves the person's half-done merge alone.
    const { r } = await run(f, ['merge', 'quizlab', 'fix'])
    expect(r).toMatchObject({ status: 'failed' })
    expect(r.reason).toContain('A merge is in progress')
    expect(await inPanel({ op: 'merge-abort' })).toMatchObject({ ok: true })
  })
})
