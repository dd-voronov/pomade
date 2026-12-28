// modules: git
// Pomade T-386 e2e — `pomade-git` on branches and worktrees (docs/modules/git/pomade-git.md), run as
// its own process (`bin/pomade-git`, the built out/main/pomade-git.js) while the Git panel shows the
// repo: a worktree on a new and on an existing branch, a merge, a landed branch removed — each shows
// in the panel at once; a conflict puts everything back and marks the repo; a branch the panel
// squashed is removed by the command and the other way round, across a restart of Pomade; a stop
// sent during a merge lets it finish. Fixture repos in temp dirs, a test user data and home.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { spawn, spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { GitBranchResult } from 'pomade-kit/protocol'

import { launchAppPage } from './fixtures/app'
import { createBranchFixture, type BranchFixture } from './fixtures/git-branch-repos'
import { gitIn, write } from './fixtures/git-ops-repos'
import { showGitPanel } from './fixtures/panels'
import { saveShot, shotsDir } from './fixtures/shots'

const BIN = resolve(__dirname, '../bin/pomade-git')
const SHOTS = shotsDir(__filename)

let fx: BranchFixture
let home: string
let app: ElectronApplication | null = null
let page: Page

const g = (cwd: string, ...args: string[]): string => gitIn(fx.scratch, cwd, ...args).trim()
const view = (): ReturnType<Page['locator']> => page.getByTestId('git-repo-view')
const row = (name: string): ReturnType<Page['locator']> => view().getByTestId(`git-progress-${name}`)

/** The command's environment: the test's user data and home, git's config isolated. */
const env = (): NodeJS.ProcessEnv => ({
  PATH: process.env.PATH ?? '/usr/bin:/bin',
  HOME: process.env.HOME ?? '',
  POMADE_USER_DATA: fx.userDataDir,
  POMADE_HOME: home,
  ...fx.env
})

function pomadeGit(...args: string[]): { code: number; r: GitBranchResult } {
  const p = spawnSync(process.execPath, [BIN, ...args, '--json'], { cwd: tmpdir(), encoding: 'utf8', env: env() })
  try {
    return { code: p.status ?? -1, r: (JSON.parse(p.stdout) as { results: GitBranchResult[] }).results[0] }
  } catch {
    throw new Error(`pomade-git printed no JSON (exit ${p.status}): ${p.stdout}\n${p.stderr}`)
  }
}

async function commitIn(cwd: string, file: string, text: string, message: string): Promise<void> {
  await write(join(cwd, file), text)
  g(cwd, 'add', '-A')
  g(cwd, 'commit', '-q', '-m', message)
}

async function shot(name: string): Promise<void> {
  if (SHOTS) await saveShot(SHOTS, page, `${name}.png`)
}

async function launch(extraEnv: Record<string, string> = {}, branch = 'stale'): Promise<void> {
  await app?.close()
  ;({ app, page } = await launchAppPage(fx, { ...fx.env, ...extraEnv }))
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${fx.projects.alpha}`).click()
  await showGitPanel(page)
  await expect(row(branch)).toBeVisible()
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  fx = await createBranchFixture()
  home = join(fx.scratch, 'pomade-home')
  await write(join(home, 'workspace'), `${fx.workspaceRoot}\n`)
  await launch()
})

test.afterAll(async () => {
  await app?.close()
  await fx?.cleanupGit()
})

test('worktree, a commit in it, merge, remove: the In progress list follows each step', async () => {
  const made = pomadeGit('worktree', 'alpha', 'fix/login', '--new')
  expect(made.r).toMatchObject({ status: 'done', branch: 'fix/login' })
  const folder = made.r.worktree!
  // The folder the panel's own checkout makes: in the project that holds the repo.
  expect(folder).toBe(join(await fs.realpath(fx.alpha), '.pomade/worktrees/alpha/fix-login'))
  await expect(row('fix/login')).toHaveAttribute('data-kind', 'worktree')

  await commitIn(folder, 'login.md', '# Login\n', 'Fix the login')
  await expect(row('fix/login')).toHaveAttribute('data-ahead', '1')

  const merged = pomadeGit('merge', 'alpha', 'fix/login', '--message', 'Login works again')
  expect(merged.r).toMatchObject({ status: 'done', commit: g(fx.alpha, 'rev-parse', 'HEAD') })
  await expect(view().getByTestId(`git-commit-${merged.r.commit!.slice(0, 7)}`)).toContainText('Login works again')
  await row('fix/login').click()
  await expect(page.locator('[data-testid="branch-pane"]:visible').getByTestId('branch-remove')).toBeVisible()
  await shot('t386-landed-by-command')

  expect(pomadeGit('remove', 'alpha', 'fix/login').r).toMatchObject({ status: 'done', worktree: folder })
  await expect(row('fix/login')).toHaveCount(0)
  await expect(fs.access(folder)).rejects.toThrow()
})

test('an existing branch checked out to a worktree turns its row into a worktree’s', async () => {
  await expect(row('stale')).toHaveAttribute('data-kind', 'branch')
  const { r } = pomadeGit('worktree', 'alpha', 'stale')
  expect(r.status).toBe('done')
  await expect(row('stale')).toHaveAttribute('data-kind', 'worktree')
  expect(pomadeGit('rebase', 'alpha', 'stale').r.status).toBe('done')
  await expect(row('stale')).toHaveAttribute('data-behind', '0')
})

test('an unmerged branch is not removed; a conflict puts everything back, names the file and marks the repo', async () => {
  const before = [g(fx.alpha, 'rev-parse', 'HEAD'), g(fx.alpha, 'status', '--porcelain=v2', '--branch', '--ignored'), g(fx.alpha, 'for-each-ref')]
  const refused = pomadeGit('remove', 'alpha', 'feature')
  expect(refused.code).toBe(1)
  expect(refused.r.reason).toContain('“feature” has not landed on main')
  const conflict = pomadeGit('merge', 'alpha', 'feature')
  expect(conflict.code).toBe(1)
  expect(conflict.r).toMatchObject({ status: 'failed', commit: null, conflicts: ['intro.md'] })
  expect([g(fx.alpha, 'rev-parse', 'HEAD'), g(fx.alpha, 'status', '--porcelain=v2', '--branch', '--ignored'), g(fx.alpha, 'for-each-ref')]).toEqual(before)

  await page.getByTestId('project-__workspace__').click()
  await showGitPanel(page)
  const line = page.getByTestId('git-run-Projects/alpha')
  await expect(line).toBeVisible()
  await expect(line).toHaveAttribute('data-status', 'failed')
  await expect(line).toContainText(/^Merge into main failed \d\d:\d\d · “feature” conflicts with main in intro\.md\./)
  await shot('t386-conflict-run-line')
})

test('a squash of the command is known to a Pomade started later, and one of the panel to the command', async () => {
  expect(pomadeGit('merge', 'alpha', 'stale').r.status).toBe('done')
  await expect(page.getByTestId('git-run-Projects/alpha')).toContainText(/^Merge into main done \d\d:\d\d · landed “stale” on main as 1 commit/)
  await shot('t386-merge-run-line')
  await launch()
  const run = (req: { op: 'merge-branch'; branch: string; mode: 'squash' } | { op: 'remove-landed'; branch: string }, message?: string): Promise<{ ok: boolean }> =>
    page.evaluate(
      async ([r, m]) => {
        const p = await window.pomade.git.preview('Projects/alpha', r)
        return window.pomade.git.run('Projects/alpha', r, { token: p.token, message: m })
      },
      [req, message] as const
    )
  expect(await run({ op: 'remove-landed', branch: 'stale' })).toMatchObject({ ok: true })
  expect(await run({ op: 'merge-branch', branch: 'agent/t1', mode: 'squash' }, 'Agent notes')).toMatchObject({ ok: true })
  expect(pomadeGit('remove', 'alpha', 'agent/t1').r).toMatchObject({ status: 'done', worktree: fx.agentWt })
  await expect(row('agent/t1')).toHaveCount(0)
})

test('a stop sent during a merge lets it finish: nothing half-done stays', async () => {
  const { r } = pomadeGit('worktree', 'alpha', 'slow', '--new')
  await commitIn(r.worktree!, 'slow.md', '# Slow\n', 'Slow work')
  const started = join(fx.scratch, 'hook-started')
  const hook = join(fx.alpha, '.git/hooks/pre-commit')
  await write(hook, `#!/bin/sh\ntouch '${started}'\nsleep 1\n`)
  await fs.chmod(hook, 0o755)
  const proc = spawn(process.execPath, [BIN, 'merge', 'alpha', 'slow'], { cwd: tmpdir(), stdio: 'ignore', env: env() })
  const ended = new Promise<number | null>((done) => proc.on('close', done))
  await expect.poll(() => fs.access(started).then(() => true, () => false)).toBe(true)
  proc.kill('SIGTERM')
  expect(await ended).toBe(0)
  expect(g(fx.alpha, 'log', '-1', '--format=%s')).toBe('slow')
  expect(g(fx.alpha, 'status', '--porcelain')).toBe('')
  await fs.rm(hook)
  expect(pomadeGit('remove', 'alpha', 'slow').r.status).toBe('done')
})

test('T-422 a worktree made by hand in a folder git does not ignore is no change: the panel lists the new file beside it, and commit-push takes only that', async () => {
  const hand = join(fx.alpha, '.crew', 'hand')
  g(fx.alpha, 'worktree', 'add', '-q', '-b', 'hand', hand)
  await write(join(hand, 'half-done.md'), 'half\n')
  await write(join(fx.alpha, '.crew', 'plan.md'), '# Plan\n')
  try {
    await expect(view().getByTestId('git-change-letter-Projects/alpha/.crew/plan.md')).toBeVisible()
    await expect(view().locator('[data-testid^="git-change-letter-"]')).toHaveCount(1)
    await shot('t422-worktree-by-hand')
    expect(pomadeGit('commit-push', 'alpha').r).toMatchObject({ status: 'done' })
    expect(g(fx.alpha, 'show', '--format=', '--name-only', 'HEAD')).toBe('.crew/plan.md')
    expect(g(fx.alpha, 'ls-files', '-s', '.crew')).not.toContain('160000')
    await expect(view().getByTestId('git-changes-empty')).toBeVisible()
  } finally {
    g(fx.alpha, 'worktree', 'remove', '--force', hand)
    g(fx.alpha, 'branch', '-D', 'hand')
  }
})

test('a run whose watch event was lost still shows on the repo’s row', async () => {
  expect(pomadeGit('remove', 'alpha', 'feature').code).toBe(1)
  await launch({ POMADE_TEST_WATCH_LOSS_MS: '600000' }, 'feature')
  await page.getByTestId('project-__workspace__').click()
  await showGitPanel(page)
  const line = page.getByTestId('git-run-Projects/alpha')
  await expect(line).toContainText(/^Remove branch and worktree failed/)
  expect(pomadeGit('merge', 'alpha', 'feature').code).toBe(1)
  await expect(line).toContainText(/^Merge into main failed/)
})
