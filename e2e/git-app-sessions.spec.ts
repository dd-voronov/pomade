// modules: git
// Pomade T-418 e2e — sessions an app runs itself, without a terminal, hold git like an agent in a
// tab. A stand-in `pomade-agents` answers `sessions.liveIn` with source `provider`; a stand-in
// backend (`fixtures/crew.mjs`) has two crewmates under it, real processes that run `pomade-git`:
//   - a commit is skipped under a working crewmate, for a person, for the backend and for the other
//     crewmate; the working one itself, and anybody under an idle one, goes on;
//   - a commit in the repository goes on while a crewmate, or an agent process Pomade does not know,
//     works in a worktree inside it (T-422);
//   - a merge waits only for one in the checkout it lands in, not in the branch's worktree, and goes
//     through at once after the app has said that the session ended;
//   - the Git panel shows such a session in its rows and holds what it holds for a tab.
// Fixture repos in temp dirs, a test user data and home. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'
import { fork, spawn, type ChildProcess } from 'node:child_process'
import { promises as fs, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { GitRunStatus } from 'pomade-kit/protocol'

import type { GitOpRequest } from '../src/shared/git-ops'
import { launchAppPage } from './fixtures/app'
import { createBranchFixture, type BranchFixture } from './fixtures/git-branch-repos'
import { gitIn, write } from './fixtures/git-ops-repos'
import { openHelloFromMenu } from './fixtures/hello-app'
import { showGitPanel } from './fixtures/panels'
import { saveShot, shotsDir } from './fixtures/shots'

const AGENTS_DIR = resolve(__dirname, 'fixtures/apps/agents')
const CREW = resolve(__dirname, 'fixtures/crew.mjs')
const BIN = resolve(__dirname, '../bin/pomade-git')
const SHOTS = shotsDir(__filename)

interface Result {
  status: GitRunStatus
  reason: string | null
  steps: { step: string; outcome: string; detail: string }[]
}
type Answer = { id: number; stdout: string; stderr: string }

let fx: BranchFixture
let app: ElectronApplication
let page: Page
let agents: Frame
let alphaReal: string
let worktreeReal: string
let home: string
let crew: ChildProcess
/** The crewmates' processes. */
let mates: number[] = []
let asked = 0

test.describe.configure({ mode: 'serial' })

/** What the stand-in agents app answers `sessions.liveIn` from now on, and that it changed. */
async function setLive(...live: Record<string, unknown>[]): Promise<void> {
  await agents.evaluate(async (l) => {
    Object.assign(window.__agents, { live: l })
    await window.__agents.call('events.publish', { name: 'liveNow.changed' })
  }, live)
}

/** A live crewmate as the agents app reports it. */
function crewmate(n: number, state: string | undefined, cwd = alphaReal): Record<string, unknown> {
  return { sessionId: `crewmate-${n}`, agent: 'harbor', cwd, source: 'provider', job: null, pids: [mates[n]], ...(state ? { state } : {}) }
}

/** `pomade-git <args> --json` run by a crewmate, or by the app's backend (`null`). */
async function pomadeGit(by: number | null, ...args: string[]): Promise<Result> {
  const id = ++asked
  const answer = new Promise<Answer>((done) => {
    const hear = (m: Answer): void => {
      if (m.id !== id) return
      crew.off('message', hear)
      done(m)
    }
    crew.on('message', hear)
  })
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '', POMADE_USER_DATA: fx.userDataDir, POMADE_HOME: home, ...fx.env }
  crew.send({ id, mate: by, args: [BIN, ...args, '--json'], cwd: tmpdir(), env })
  const { stdout, stderr } = await answer
  try {
    return (JSON.parse(stdout) as { results: Result[] }).results[0]
  } catch {
    throw new Error(`pomade-git printed no JSON: ${stdout}\n${stderr}`)
  }
}

async function blockedOf(req: GitOpRequest): Promise<string | null> {
  return (await page.evaluate((r) => window.pomade.git.preview('Projects/alpha', r), req)).blocked?.message ?? null
}

async function shot(name: string): Promise<void> {
  if (SHOTS) await saveShot(SHOTS, page, `${name}.png`)
}

const pane = (): ReturnType<Page['locator']> => page.locator('[data-testid="branch-pane"]:visible')
const view = (): ReturnType<Page['getByTestId']> => page.getByTestId('git-repo-view')
const held = (cwd: string): string => `An agent is working here (harbor in ${cwd}) — this waits until it ends, so nothing changes under its feet.`

test.beforeAll(async () => {
  fx = await createBranchFixture()
  alphaReal = realpathSync(fx.alpha)
  worktreeReal = realpathSync(fx.agentWt)
  home = join(fx.scratch, 'pomade-home-t418')
  await write(join(home, 'workspace'), `${fx.workspaceRoot}\n`)
  crew = fork(CREW, [], { execArgv: [] })
  mates = await new Promise<number[]>((done) => crew.once('message', (m) => done((m as { pids: number[] }).pids)))
  ;({ app, page } = await launchAppPage(fx, { ...fx.env, POMADE_DEV_APPS: AGENTS_DIR }))
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${fx.projects.alpha}`).click()
  await openHelloFromMenu(page, 'pomade-agents')
  const iframe = page.getByTestId('app-frame-pomade-agents').first()
  await expect
    .poll(async () => {
      const frame = (await (await iframe.elementHandle())?.contentFrame()) ?? null
      if (frame) agents = frame
      return frame?.evaluate(() => window.__agents?.status ?? 'loading').catch(() => 'loading') ?? 'no frame'
    })
    .toBe('connected')
  await setLive()
  await showGitPanel(page)
  await expect(view()).toBeVisible()
})

test.afterAll(async () => {
  crew?.disconnect()
  await app?.close()
  await fx?.cleanupGit()
})

test('a commit is skipped under a working crewmate, but not when it asks itself; an idle one holds nothing', async () => {
  await write(join(fx.alpha, 'notes.md'), '# Notes\n')
  await setLive(crewmate(0, 'working'))
  for (const by of [null, 1]) {
    const r = await pomadeGit(by, 'commit-push', 'alpha')
    expect(r).toMatchObject({ status: 'skipped', reason: 'agent working' })
    expect(r.steps[0].detail).toBe(`agent working: harbor in ${alphaReal} (per Pomade)`)
  }
  await setLive(crewmate(0, 'needs-you'))
  expect((await pomadeGit(1, 'commit-push', 'alpha')).steps[0].detail).toBe(`agent working: harbor in ${alphaReal} (per Pomade, waits for you)`)

  // Two at work in one folder, with one agent and one parent process: each waits for the other only.
  await setLive(crewmate(0, 'working'), crewmate(1, 'working'))
  expect(await pomadeGit(0, 'commit-push', 'alpha')).toMatchObject({ status: 'skipped', reason: 'agent working' })
  await setLive(crewmate(0, 'working'), crewmate(1, 'idle'))
  expect(await pomadeGit(1, 'commit-push', 'alpha')).toMatchObject({ status: 'skipped', reason: 'agent working' })
  const own = await pomadeGit(0, 'commit-push', 'alpha')
  expect(own).toMatchObject({ status: 'done' })
  expect(own.steps[0].detail).toBe(`no agent working here — idle: harbor in ${alphaReal} (per Pomade)`)

  await write(join(fx.alpha, 'notes.md'), '# Notes\n\nMore.\n')
  await setLive(crewmate(0, 'idle'))
  expect(await pomadeGit(null, 'commit-push', 'alpha')).toMatchObject({ status: 'done' })
  expect(gitIn(fx.scratch, fx.alpha, 'status', '--porcelain').trim()).toBe('')
})

test('a crewmate at work above the repo holds it too: Pomade asks the app about the whole workspace', async () => {
  await write(join(fx.alpha, 'notes.md'), '# Notes\n\nAnd more.\n')
  const above = realpathSync(fx.workspaceRoot)
  await setLive(crewmate(0, 'working', above))
  expect((await pomadeGit(null, 'commit-push', 'alpha')).steps[0]).toMatchObject({ outcome: 'skipped', detail: `agent working: harbor in ${above} (per Pomade)` })
  expect(await pomadeGit(0, 'commit-push', 'alpha')).toMatchObject({ status: 'done' })
})

test('T-422 a commit in the repo goes on while agents work in a worktree inside it; the same crewmate in the checkout holds it', async () => {
  const made = await pomadeGit(null, 'worktree', 'alpha', 'side', '--new')
  expect(made).toMatchObject({ status: 'done' })
  const side = realpathSync(join(fx.worktrees, 'side'))
  expect(side.startsWith(`${alphaReal}/`)).toBe(true)
  await write(join(side, 'side.md'), 'half done\n')
  await write(join(fx.scratch, 'agent-bin', 'claude'), '#!/bin/sh\nwhile true; do sleep 1; done\n')
  await fs.chmod(join(fx.scratch, 'agent-bin', 'claude'), 0o755)
  const stray = spawn(join(fx.scratch, 'agent-bin', 'claude'), [], { cwd: side, stdio: 'ignore', detached: true })
  try {
    await write(join(fx.alpha, 'notes.md'), '# Notes\n\nWith a crew at work.\n')
    await setLive(crewmate(0, 'working'))
    const held = await pomadeGit(null, 'commit-push', 'alpha')
    expect(held).toMatchObject({ status: 'skipped', reason: 'agent working' })
    expect(held.steps[0].detail).toBe(`agent working: harbor in ${alphaReal} (per Pomade)`)

    await setLive(crewmate(0, 'working', side))
    const through = await pomadeGit(null, 'commit-push', 'alpha')
    expect(through).toMatchObject({ status: 'done' })
    expect(through.steps[0]).toEqual({ step: 'agents', outcome: 'done', detail: 'no agent working here' })
    expect(gitIn(fx.scratch, fx.alpha, 'show', '--format=', '--name-only', 'HEAD').trim()).toBe('notes.md')
    expect(gitIn(fx.scratch, side, 'status', '--porcelain').trim()).toBe('?? side.md')
    // The process alone holds what it stands in: its own worktree.
    await setLive()
    expect((await pomadeGit(null, 'commit-push', side)).steps[0].detail).toBe(`agent working: claude in ${side} (pid ${stray.pid})`)
  } finally {
    process.kill(-stray.pid!, 'SIGKILL')
    gitIn(fx.scratch, fx.alpha, 'worktree', 'remove', '--force', side)
    gitIn(fx.scratch, fx.alpha, 'branch', '-D', 'side')
  }
})

test('the Git panel: one in the checkout holds Merge, Pull and Switch while it works; one in a worktree holds Rebase, not Merge', async () => {
  const merge: GitOpRequest = { op: 'merge-branch', branch: 'agent/t1', mode: 'squash' }
  await setLive(crewmate(0, undefined))
  for (const req of [merge, { op: 'pull' }, { op: 'switch-branch', branch: 'stale' }] as GitOpRequest[]) expect(await blockedOf(req)).toBe(held(fx.alpha))
  await setLive({ ...crewmate(0, undefined), source: 'cloud' })
  expect(await blockedOf(merge)).toBe(held(fx.alpha))
  await view().getByTestId('git-progress-agent/t1').click()
  await expect(pane().getByTestId('branch-live')).toContainText('An agent is working in this repository’s checkout (harbor), where a merge lands')
  await expect(pane().getByTestId('branch-merge')).toBeDisabled()
  await shot('t418-crewmate-in-checkout')
  await setLive(crewmate(0, 'idle'))
  await expect(pane().getByTestId('branch-merge')).toBeEnabled()
  expect(await blockedOf(merge)).toBeNull()

  await setLive(crewmate(0, 'working', worktreeReal))
  await expect(view().getByTestId('git-progress-live-agent/t1')).toBeVisible()
  await expect(pane().getByTestId('branch-live')).toHaveText('An agent is working here (harbor) — Rebase and Remove wait until it ends.')
  await expect(pane().getByTestId('branch-rebase')).toBeDisabled()
  await expect(pane().getByTestId('branch-merge')).toBeEnabled()
  expect(await blockedOf({ op: 'rebase-branch', branch: 'agent/t1' })).toBe(held(fx.agentWt))
  expect(await blockedOf(merge)).toBeNull()
  await shot('t418-crewmate-in-worktree')

  // Its session behind the row runs without a tab, and the row says so.
  const at = '2026-11-09T14:30:00Z'
  await agents.evaluate((s) => Object.assign(window.__agents, { sessions: [s] }), {
    id: 'crewmate-0', agent: 'harbor', name: 'Notes pass', status: 'active', live: 'working', cwd: worktreeReal, branch: 'agent/t1', project: null, startedAt: at, lastActiveAt: at
  })
  await setLive(crewmate(0, 'working', worktreeReal))
  const row = view().getByTestId('git-progress-agent/t1')
  await expect(row.getByTestId('git-progress-session')).toBeVisible()
  await row.getByTestId('git-progress-counts-agent/t1').hover()
  await expect(page.getByRole('tooltip')).toContainText('Notes pass — it runs without a tab')
  await shot('t418-crewmate-row-tooltip')
  await page.mouse.move(0, 0)
})

test('a merge waits for a crewmate in the checkout, and goes through right after the app says it ended', async () => {
  await setLive(crewmate(0, 'working'), crewmate(1, 'working', worktreeReal))
  expect(await pomadeGit(null, 'merge', 'alpha', 'agent/t1')).toMatchObject({ status: 'skipped', reason: 'agent working' })
  // The app ends the crewmate in the checkout; the other one still works in the branch's worktree.
  await setLive(crewmate(1, 'working', worktreeReal))
  expect(await pomadeGit(null, 'merge', 'alpha', 'agent/t1')).toMatchObject({ status: 'done' })
  expect(await pomadeGit(null, 'remove', 'alpha', 'agent/t1')).toMatchObject({ status: 'skipped', reason: 'agent working' })
  await setLive()
  expect(await pomadeGit(null, 'remove', 'alpha', 'agent/t1')).toMatchObject({ status: 'done' })
  await expect(fs.access(fx.agentWt)).rejects.toThrow()
})
