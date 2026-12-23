// modules: git, agents, terminal
// Pomade E-043 e2e — the branch ↔ agent session link. A stand-in agents app (e2e/fixtures/apps/
// agents, id `pomade-agents`) answers `sessions.forRepo` and `sessions.liveIn` through the broker:
// each local In progress row names the session working on it (agent + session name), and its link
// resumes the session in a new agent tab, or goes to the live tab already on it. "Is an agent live
// here?" asks the app too — a rebase waits on an agent only the app knows of, and so does
// `pomade-git` (Pomade open, over its socket) unless the app says that agent is idle (T-323); a Runner run in the repository's
// own checkout holds Merge into main and Pull, an idle tab there does not (T-339). A session with no project, or one since removed,
// resumes in the Workspace project (T-227, PLATFORM rule 9). Without the app (installed but not running, or not
// responding): no link, and the platform's own answer stands. The rows follow the app starting or stopping to serve and its `sessions.changed` / `liveNow.changed` notices with no git change (T-252). A session that an app runs (`reported` in the stand-in's `sessions.list`)
// opens that app's page, or says why not, and is never resumed (T-423; the app is a copy of the hello fixture); nor is one that a Runner run runs now. A real zsh — heavy partition.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { promises as fs, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { GitOpRequest } from '../src/shared/git-ops'
import { launchAppPage } from './fixtures/app'
import { FAKE_AGENT_RESUME, seedFakeAgent } from './fixtures/fake-agent'
import { write } from './fixtures/git-ops-repos'
import { createBranchFixture, type BranchFixture } from './fixtures/git-branch-repos'
import { activeProjectOf, connectedFrame, HELLO_DIR, openHelloFromMenu, routeOf } from './fixtures/hello-app'
import { activeIdOf, readBuffer, tabsOf, writePty } from './fixtures/stores'
import { showGitPanel } from './fixtures/panels'
import { saveShot, shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'

const AGENTS_DIR = resolve(__dirname, 'fixtures/apps/agents')
const BIN = resolve(__dirname, '../bin/pomade-git')
const SHOTS = shotsDir(__filename)

const SESSION = '7b5c3451-0370-4bf9-b6fd-617d56545a78'
const FEATURE_SESSION = '0f9e8d7c-6b5a-4938-8271-605f4e3d2c1b'

let fx: BranchFixture
let app: ElectronApplication
let page: Page
let agents: Frame
let alphaReal: string
/** The app that runs agents itself. */
let harborDir: string

test.describe.configure({ mode: 'serial' })

async function shot(name: string): Promise<void> {
  if (!SHOTS) return
  await saveShot(SHOTS, page, `${name}.png`)
}

async function agentsFrame(): Promise<Frame> {
  const iframe = page.getByTestId('app-frame-pomade-agents').first()
  let frame: Frame | null = null
  await expect
    .poll(async () => {
      frame = (await (await iframe.elementHandle())?.contentFrame()) ?? null
      return frame?.evaluate(() => window.__agents?.status ?? 'loading').catch(() => 'loading') ?? 'no frame'
    })
    .toBe('connected')
  return frame!
}

/** What the stand-in answers from now on. */
async function setApp(state: { sessions?: unknown[] | null; list?: unknown[] | null; live?: unknown[] | null; silent?: boolean }): Promise<void> {
  await agents.evaluate((s) => Object.assign(window.__agents, s), state)
}

async function requests(method: string): Promise<Record<string, unknown>[]> {
  return agents.evaluate(
    (m) => window.__agents.requests.filter((r) => r.method === m).map((r) => r.params ?? {}),
    method
  )
}

/** Open the Git panel on alpha's repo view, re-reading In progress (the panel opening reads it).
 *  An open panel is collapsed first: its strip icon only selects it, it does not close it. */
async function openRepoView(): Promise<void> {
  await page.getByTestId(`project-${fx.projects.alpha}`).click()
  if (await page.getByTestId('git-panel').isVisible()) {
    await page.getByTestId('git-panel-collapse').click()
    await expect(page.getByTestId('git-panel')).toBeHidden()
  }
  await showGitPanel(page)
  await expect(page.getByTestId('git-repo-view')).toBeVisible()
  await expect(page.getByTestId('git-progress-agent/t1')).toBeVisible()
}

function link(row: string): ReturnType<Page['getByTestId']> {
  return page.getByTestId('git-repo-view').getByTestId(`git-progress-${row}`).getByTestId('git-progress-session')
}

async function agentTabsOnSession(): Promise<{ id: string; termId: string; status?: string }[]> {
  return (await tabsOf(page, fx.projects.alpha))
    .filter((t) => t.kind === 'agent' && t.resumeSessionId === SESSION)
    .map((t) => ({ id: t.id, termId: t.termId ?? '', status: t.status }))
}

function preview(op: 'merge-branch' | 'rebase-branch'): Promise<{ blocked?: { message: string } }> {
  const req: GitOpRequest = op === 'merge-branch' ? { op, branch: 'agent/t1', mode: 'squash' } : { op, branch: 'agent/t1' }
  return page.evaluate((r) => window.pomade.git.preview('Projects/alpha', r), req) as Promise<{
    blocked?: { message: string }
  }>
}

test.beforeAll(async () => {
  fx = await createBranchFixture()
  alphaReal = realpathSync(fx.alpha)
  await seedFakeAgent(fx, { script: FAKE_AGENT_RESUME })
  // The folder agent's own store holds the worktree session's transcript (what a resume needs).
  const store = join(fx.workspaceRoot, 'Agents/claude-test')
  const line = JSON.stringify({ type: 'user', message: { role: 'user', content: 'Take notes' }, timestamp: '2026-11-09T14:00:00Z' })
  await write(join(store, 'projects', fx.agentWt.replace(/[^a-zA-Z0-9]/g, '-'), `${SESSION}.jsonl`), `${line}\n`)
  harborDir = await tempDir('pomade-t423-harbor-')
  await fs.cp(HELLO_DIR, harborDir, { recursive: true })
  const manifest = JSON.parse(await fs.readFile(join(harborDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
  await fs.writeFile(join(harborDir, 'manifest.json'), JSON.stringify({ ...manifest, id: 'harbor-app', name: 'Harbor', shortcuts: [], strip: [], skills: [] }))
  ;({ app, page } = await launchAppPage(fx, { ...fx.env, POMADE_DEV_APPS: [AGENTS_DIR, harborDir].join(';'), FAKE_AGENT_STORE: store }))
  await expect(page.getByTestId('app-shell')).toBeVisible()
})

test.afterAll(async () => {
  await app?.close()
  await fx?.cleanupGit()
  if (harborDir) await fs.rm(harborDir, { recursive: true, force: true })
})

test('the agents app installed but not running: no session links', async () => {
  await openRepoView()
  await expect(page.getByTestId('git-progress-feature')).toBeVisible()
  await expect(page.getByTestId('git-repo-view').getByTestId('git-progress-session')).toHaveCount(0)
})

test('the app answering: worktree and branch rows name agent and session; the others none', async () => {
  await page.getByTestId(`project-${fx.projects.alpha}`).click()
  await openHelloFromMenu(page, 'pomade-agents')
  agents = await agentsFrame()
  const base = { agent: 'claude-test', status: 'active', project: fx.projects.alpha, startedAt: '2026-11-09T14:00:00Z' }
  await setApp({
    live: [],
    sessions: [
      { ...base, id: SESSION, name: 'Notes pass', live: 'closed', cwd: fx.agentWt, branch: 'agent/t1', lastActiveAt: '2026-11-09T14:30:00Z' },
      // An older session in the same worktree: the row links the latest.
      { ...base, id: 'older-session', name: 'First try', live: 'closed', cwd: fx.agentWt, branch: 'agent/t1', lastActiveAt: '2026-11-08T09:00:00Z' },
      { ...base, id: FEATURE_SESSION, name: null, live: 'closed', cwd: alphaReal, branch: 'feature', lastActiveAt: '2026-11-09T12:00:00Z' }
    ]
  })
  await openRepoView()

  await expect(link('agent/t1')).toHaveText('claude-test·Notes pass')
  await expect(page.getByTestId('git-progress-agent/t1')).toHaveAttribute('data-session', SESSION)
  await expect(link('feature')).toHaveText('claude-test·unnamed session')
  await expect(link('stale')).toHaveCount(0)
  // Asked by folder: the worktree's own; a branch by the repository's folder and its name.
  const asked = await requests('sessions.forRepo')
  expect(asked).toContainEqual({ folder: fx.agentWt })
  expect(asked).toContainEqual({ folder: alphaReal, branch: 'feature' })
  expect(asked).toContainEqual({ folder: alphaReal, branch: 'stale' })
  await shot('e043-rows')
  // The row's tooltip says what the link does.
  await page.getByTestId('git-progress-agent/t1').hover()
  await expect(page.getByText('Agent session: claude-test · Notes pass — click it to resume it in a new tab')).toBeVisible()
  await shot('e043-rows-tooltip')
})

test('click: resumes the session in a new agent tab; again: goes to that tab; once it ended: a new tab', async () => {
  await link('agent/t1').click()
  await expect.poll(async () => (await agentTabsOnSession()).length, { timeout: 15_000 }).toBe(1)
  const [first] = await agentTabsOnSession()
  expect(await activeIdOf(page, fx.projects.alpha)).toBe(first.id)
  const tab = (await tabsOf(page, fx.projects.alpha)).find((t) => t.id === first.id)!
  expect(tab).toMatchObject({ agentId: 'claude-test', cwd: fx.agentWt })
  await expect.poll(() => readBuffer(page, first.termId), { timeout: 20_000 }).toContain(`RESUMED ${SESSION}`)

  // Another tab comes to the front; the link goes back to the live one — no second tab.
  await openRepoView()
  await page.getByTestId('git-progress-feature').click()
  await expect.poll(() => activeIdOf(page, fx.projects.alpha)).not.toBe(first.id)
  await link('agent/t1').click()
  await expect.poll(() => activeIdOf(page, fx.projects.alpha)).toBe(first.id)
  expect(await agentTabsOnSession()).toHaveLength(1)

  // The agent ends: the link resumes it again, in a new tab.
  await writePty(page, first.termId, '/exit\r')
  await expect.poll(() => readBuffer(page, first.termId), { timeout: 15_000 }).toContain('To resume this session')
  await openRepoView()
  await link('agent/t1').click()
  await expect
    .poll(async () => (await agentTabsOnSession()).filter((t) => t.id !== first.id).length, { timeout: 15_000 })
    .toBe(1)
  const second = (await agentTabsOnSession()).find((t) => t.id !== first.id)!
  await expect.poll(() => readBuffer(page, second.termId), { timeout: 20_000 }).toContain(`RESUMED ${SESSION}`)
  await writePty(page, second.termId, '/exit\r')
  await expect.poll(() => readBuffer(page, second.termId), { timeout: 15_000 }).toContain('To resume this session')
})

test('a session the app no longer finds: the link says so', async () => {
  await setApp({
    sessions: [
      { id: 'gone-session', agent: 'claude-test', status: 'active', project: null, startedAt: '2026-11-09T14:00:00Z', name: 'Gone', live: 'closed', cwd: fx.agentWt, branch: null, lastActiveAt: '2026-11-10T14:30:00Z' }
    ]
  })
  await openRepoView()
  await expect(link('agent/t1')).toHaveText('claude-test·Gone')
  await link('agent/t1').click()
  await expect(page.getByText(/Could not open the session: No session "gone-session"/)).toBeVisible()
})

test('T-227 a session with no project, or one since removed, resumes in the Workspace project', async () => {
  const WS = '__workspace__'
  const onSession = async (): Promise<{ id: string; termId: string }[]> =>
    (await tabsOf(page, WS)).filter((t) => t.kind === 'agent' && t.resumeSessionId === SESSION).map((t) => ({ id: t.id, termId: t.termId ?? '' }))
  const resumeFrom = async (project: string | null, name: string): Promise<void> => {
    const before = (await onSession()).length
    await setApp({
      sessions: [{ id: SESSION, agent: 'claude-test', status: 'active', project, startedAt: '2026-11-09T14:00:00Z', name, live: 'closed', cwd: fx.agentWt, branch: 'agent/t1', lastActiveAt: '2026-11-09T14:30:00Z' }]
    })
    await openRepoView()
    await expect(link('agent/t1')).toHaveText(`claude-test·${name}`)
    await link('agent/t1').click()
    await expect.poll(async () => (await onSession()).length, { timeout: 15_000 }).toBe(before + 1)
    const tab = (await onSession()).at(-1)!
    await expect.poll(() => activeProjectOf(page)).toBe(WS)
    expect(await activeIdOf(page, WS)).toBe(tab.id)
    await expect.poll(() => readBuffer(page, tab.termId), { timeout: 20_000 }).toContain(`RESUMED ${SESSION}`)
    await writePty(page, tab.termId, '/exit\r')
    await expect.poll(() => readBuffer(page, tab.termId), { timeout: 15_000 }).toContain('To resume this session')
  }
  await resumeFrom(null, 'No project')
  await resumeFrom('a-project-since-removed', 'Project removed')
})

test('"agent live here?" asks the app: a rebase waits on a Runner run only the app knows of, a merge does not; pomade-git skips', async () => {
  await expect.poll(async () => (await preview('rebase-branch')).blocked ?? null).toBeNull()
  await setApp({ live: [{ sessionId: null, agent: 'claude-test', cwd: fx.agentWt, source: 'run', job: 'Nightly notes' }] })
  expect((await preview('rebase-branch')).blocked?.message).toBe(
    `An agent is working here (claude-test in ${fx.agentWt}) — this waits until it ends, so nothing changes under its feet.`
  )
  expect((await preview('merge-branch')).blocked ?? null).toBeNull()
  expect(await requests('sessions.liveIn')).toContainEqual({ folder: fx.agentWt })

  // pomade-git, run while Pomade is open, asks Pomade over its socket — the app's answer counts.
  await setApp({ live: [{ sessionId: 's9', agent: 'claude-test', cwd: alphaReal, source: 'tab', job: null }] })
  const home = join(fx.scratch, 'pomade-home-e043')
  await write(join(home, 'workspace'), `${fx.workspaceRoot}\n`)
  await write(join(fx.alpha, 'notes.md'), '# Notes\n')
  const r = spawnSync(process.execPath, [BIN, 'commit-push', 'alpha', '--json'], {
    cwd: tmpdir(),
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '', POMADE_USER_DATA: fx.userDataDir, POMADE_HOME: home, ...fx.env }
  })
  const out = JSON.parse(r.stdout) as { results: { status: string; reason: string | null; steps: { step: string; detail: string }[] }[] }
  expect(out.results[0]).toMatchObject({ status: 'skipped', reason: 'agent working' })
  expect(out.results[0].steps[0].detail).toContain(`claude-test in ${alphaReal} (per Pomade)`)
  await fs.rm(join(fx.alpha, 'notes.md'))

  // T-323 — the app says its tab is idle: pomade-git goes on (its agents step names the idle tab),
  // while the Git panel's rebase of its worktree's branch still waits on any live agent, idle or not.
  const pomadeGit = (op: string): { status: string; steps: { step: string; outcome: string; detail: string }[] } => {
    const res = spawnSync(process.execPath, [BIN, op, 'alpha', '--json'], {
      cwd: tmpdir(),
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '', POMADE_USER_DATA: fx.userDataDir, POMADE_HOME: home, ...fx.env }
    })
    return (JSON.parse(res.stdout) as { results: { status: string; steps: { step: string; outcome: string; detail: string }[] }[] }).results[0]
  }
  await setApp({ live: [{ sessionId: 's9', agent: 'claude-test', cwd: alphaReal, source: 'tab', job: null, state: 'idle' }] })
  expect(pomadeGit('pull').steps[0]).toEqual({ step: 'agents', outcome: 'done', detail: `no agent working here — idle: claude-test in ${alphaReal} (per Pomade)` })
  await setApp({ live: [{ sessionId: 's9', agent: 'claude-test', cwd: alphaReal, source: 'tab', job: null, state: 'needs-you' }] })
  expect(pomadeGit('pull')).toMatchObject({ status: 'skipped', steps: [{ step: 'agents', outcome: 'skipped' }] })
  await setApp({ live: [{ sessionId: 's9', agent: 'claude-test', cwd: fx.agentWt, source: 'tab', job: null, state: 'idle' }] })
  expect((await preview('rebase-branch')).blocked?.message).toBe(
    `An agent is working here (claude-test in ${fx.agentWt}) — this waits until it ends, so nothing changes under its feet.`
  )
  expect((await preview('merge-branch')).blocked ?? null).toBeNull()

  await setApp({ live: [] })
  expect((await preview('rebase-branch')).blocked ?? null).toBeNull()
})

test("T-339 a Runner run in the repository's own checkout: Merge into main of a branch with no worktree and Pull wait; an idle tab there holds nothing", async () => {
  const blockedOf = async (req: GitOpRequest): Promise<string | null> =>
    (await page.evaluate((r) => window.pomade.git.preview('Projects/alpha', r), req)).blocked?.message ?? null
  const merge: GitOpRequest = { op: 'merge-branch', branch: 'feature', mode: 'squash' }
  await setApp({ live: [] })
  expect(await blockedOf(merge)).toBeNull()

  // A Runner agent run working in alpha's own checkout, on main — what the merge lands in.
  await setApp({ live: [{ sessionId: null, agent: 'claude-test', cwd: alphaReal, source: 'run', job: 'Nightly notes' }] })
  const message = `An agent is working here (claude-test in ${fx.alpha}) — this waits until it ends, so nothing changes under its feet.`
  expect(await blockedOf(merge)).toBe(message)
  expect(await blockedOf({ op: 'pull' })).toBe(message)
  expect(await blockedOf({ op: 'switch-branch', branch: 'stale' })).toBe(message)
  expect(await requests('sessions.liveIn')).toContainEqual({ folder: alphaReal })
  await openRepoView()
  await page.getByTestId('git-progress-feature').click()
  const pane = page.locator('[data-testid="branch-pane"]:visible')
  await expect(pane.getByTestId('branch-merge')).toBeDisabled()
  await expect(pane.getByTestId('branch-live')).toContainText('An agent is working in this repository’s checkout (claude-test)')
  await shot('t339-runner-run-checkout')

  // An agent tab left idle at its prompt there blocks nothing.
  await setApp({ live: [{ sessionId: 's9', agent: 'claude-test', cwd: alphaReal, source: 'tab', job: null, state: 'idle' }] })
  expect(await blockedOf(merge)).toBeNull()
  expect((await blockedOf({ op: 'pull' })) ?? '').not.toMatch(/An agent is working/)
  await openRepoView()
  await expect(pane.getByTestId('branch-merge')).toBeEnabled()
  await expect(pane.getByTestId('branch-live')).toHaveCount(0)
  await setApp({ live: [] })
})

test('T-252 the app stops and starts serving, and publishes its notices, while the panel is open: the rows follow without a git change', async () => {
  const session = (name: string, live: string): Record<string, unknown> => ({
    id: SESSION,
    agent: 'claude-test',
    status: 'active',
    project: fx.projects.alpha,
    startedAt: '2026-11-09T14:00:00Z',
    name,
    live,
    cwd: fx.agentWt,
    branch: 'agent/t1',
    lastActiveAt: '2026-11-09T14:30:00Z'
  })
  // The answers live in the app's own storage, so the app opened again answers what the closed one did.
  const seed = { sessions: [session('Notes pass', 'closed')], live: [] }
  await setApp(seed)
  await agents.evaluate((s) => localStorage.setItem('agents-seed', JSON.stringify(s)), seed)
  await openRepoView()
  await expect(link('agent/t1')).toHaveText('claude-test·Notes pass')

  // The app's tab closes: it serves no more, and the link goes with it — nothing in git moved.
  const appTab = (await tabsOf(page, fx.projects.alpha)).find((t) => t.kind === 'app' && t.appId === 'pomade-agents')!
  await page.evaluate(([p, id]) => window.__pomadeStores.useTabsStore.getState().closeTab(p, id), [fx.projects.alpha, appTab.id])
  await expect(link('agent/t1')).toHaveCount(0)
  await shot('t252-app-stopped')

  // The app opens again and serves: the link comes back on its own, with no focus or git change.
  await openHelloFromMenu(page, 'pomade-agents')
  agents = await agentsFrame()
  await expect(link('agent/t1')).toHaveText('claude-test·Notes pass')
  await shot('t252-app-serving')

  // sessions.changed: the session was renamed in the app.
  const publish = (name: string): Promise<unknown> =>
    agents.evaluate((n) => window.__agents.call('events.publish', { name: n, payload: { epoch: 'e', revision: 1 } }), name)
  await setApp({ sessions: [session('Second pass', 'closed')] })
  await publish('sessions.changed')
  await expect(link('agent/t1')).toHaveText('claude-test·Second pass')
  await expect(link('agent/t1')).not.toHaveAttribute('data-live', /.*/)

  // liveNow.changed: its tab is live now (the row's link goes to the tab instead of resuming).
  await setApp({ sessions: [session('Second pass', 'working')] })
  await publish('liveNow.changed')
  await expect(link('agent/t1')).toHaveAttribute('data-live', 'true')
  await setApp({ sessions: [session('Notes pass', 'closed')] })
})

test('T-423 a session an app runs: the click opens its page in that app, else says why not; no terminal starts', async () => {
  const PAGE = { tab: { route: 'cards/QUIZ-3' } }
  const tabs = async (): Promise<{ id: string; kind: string; appId?: string; route?: string; termId?: string; status?: string }[]> =>
    [...(await tabsOf(page, fx.projects.alpha)), ...(await tabsOf(page, '__workspace__'))]
  const terminals = async (): Promise<string[]> => (await tabs()).filter((t) => t.kind === 'agent' || t.kind === 'terminal').map((t) => `${t.id} ${t.termId} ${t.status}`)
  const report = async (reported: object | null, live = 'working'): Promise<void> => {
    await setApp({
      sessions: [{ id: SESSION, agent: 'claude-test', status: 'active', project: fx.projects.alpha, startedAt: '2026-11-09T14:00:00Z', name: 'Notes pass', live, cwd: fx.agentWt, branch: 'agent/t1', lastActiveAt: '2026-11-09T14:30:00Z' }],
      list: [{ id: SESSION, reported }]
    })
    await openRepoView()
  }
  const tip = async (how: string): Promise<void> => {
    await page.getByTestId('git-progress-agent/t1').hover()
    await expect(page.getByText(`Agent session: claude-test · Notes pass — ${how}`)).toBeVisible()
  }
  const before = await terminals()

  // Live in no tab: the app's tab comes in front at the page it named.
  await report({ app: 'harbor-app', page: PAGE })
  await tip('click it to open its page in Harbor')
  await shot('t423-tooltip')
  await expect(link('agent/t1')).toHaveAccessibleName('Open claude-test · Notes pass')
  await link('agent/t1').click()
  await expect.poll(async () => (await tabs()).filter((t) => t.appId === 'harbor-app').map((t) => t.route)).toEqual(['cards/QUIZ-3'])
  const harbor = (await tabs()).find((t) => t.appId === 'harbor-app')!
  expect(await activeIdOf(page, fx.projects.alpha)).toBe(harbor.id)
  expect(await routeOf(await connectedFrame(page.getByTestId(`app-pane-${harbor.id}`).locator('iframe')))).toBe('cards/QUIZ-3')
  await shot('t423-page')
  expect(await terminals()).toEqual(before)

  // It ended, and its app named no page: the user is told.
  await report({ app: 'harbor-app', page: null }, 'closed')
  await tip('it belongs to Harbor, which named no page for it')
  await link('agent/t1').click()
  await expect(page.getByText('Could not open the session: it belongs to Harbor, which named no page for it. Pomade does not resume it')).toBeVisible()
  await shot('t423-no-page')

  // Its app is gone, or does not have the page.
  await report({ app: 'gone-app', page: PAGE }, 'closed')
  await tip('it belongs to gone-app, which is not available')
  await link('agent/t1').click()
  await expect(page.getByText('Could not open the session: it belongs to gone-app, whose page did not open. App "gone-app" is not available')).toBeVisible()
  await report({ app: 'harbor-app', page: { screen: { screen: 'no-such-screen', key: 'g1' } } })
  await link('agent/t1').click()
  await expect(page.getByText(/Could not open the session: it belongs to Harbor, whose page did not open\./)).toBeVisible()
  expect(await terminals()).toEqual(before)

  // An app reports it after the row was read: the click asks again.
  await report(null, 'closed')
  await tip('click it to resume it in a new tab')
  await setApp({ list: [{ id: SESSION, reported: { app: 'harbor-app', page: null } }] })
  await page.getByTestId('toast').first().waitFor({ state: 'detached' })
  await link('agent/t1').click()
  await expect(page.getByText('it belongs to Harbor, which named no page for it. Pomade does not resume it')).toBeVisible()
  expect(await terminals()).toEqual(before)
})

test('T-423 a reported session that an agent tab shows is reached through its tab; without a report it resumes', async () => {
  const live = async (): Promise<string[]> => (await agentTabsOnSession()).filter((t) => t.status === 'live').map((t) => t.id)
  const seen = await live()
  await setApp({ list: [{ id: SESSION, reported: null }] })
  await openRepoView()
  await link('agent/t1').click()
  await expect.poll(async () => (await live()).filter((id) => !seen.includes(id)).length, { timeout: 15_000 }).toBe(1)
  const tab = (await agentTabsOnSession()).find((t) => t.status === 'live' && !seen.includes(t.id))!
  await expect.poll(() => readBuffer(page, tab.termId), { timeout: 20_000 }).toContain(`RESUMED ${SESSION}`)

  await setApp({ list: [{ id: SESSION, reported: { app: 'harbor-app', page: { tab: { route: 'cards/QUIZ-4' } } } }] })
  await openRepoView()
  await page.getByTestId('git-progress-agent/t1').hover()
  await expect(page.getByText('Agent session: claude-test · Notes pass — click it to go to its tab')).toBeVisible()
  await page.getByTestId('git-progress-feature').click()
  await expect.poll(() => activeIdOf(page, fx.projects.alpha)).not.toBe(tab.id)
  await link('agent/t1').click()
  await expect.poll(() => activeIdOf(page, fx.projects.alpha)).toBe(tab.id)
  expect((await tabsOf(page, fx.projects.alpha)).filter((t) => t.appId === 'harbor-app').map((t) => t.route)).toEqual(['cards/QUIZ-3'])
  await writePty(page, tab.termId, '/exit\r')
  await expect.poll(() => readBuffer(page, tab.termId), { timeout: 15_000 }).toContain('To resume this session')
})

test('T-423 a session a Runner run runs now is not resumed; once it ended it is, also from a row that is behind', async () => {
  const onSession = async (): Promise<string[]> => (await agentTabsOnSession()).map((t) => t.id)
  const before = await onSession()
  await setApp({
    sessions: [{ id: SESSION, agent: 'claude-test', status: 'active', project: fx.projects.alpha, startedAt: '2026-11-09T14:00:00Z', name: 'Notes pass', live: 'working', cwd: fx.agentWt, branch: 'agent/t1', lastActiveAt: '2026-11-09T14:30:00Z' }],
    list: [{ id: SESSION, reported: null }],
    live: [{ sessionId: SESSION, agent: 'claude-test', cwd: fx.agentWt, source: 'run', job: 'Nightly notes' }]
  })
  await openRepoView()
  await expect(link('agent/t1')).toHaveAttribute('data-live', 'true')
  await link('agent/t1').click()
  await expect(page.getByText('Could not open the session: it runs now in the Runner job “Nightly notes” and is in no agent tab. Try again when it ends')).toBeVisible()
  await shot('t423-runner-run')
  expect(await onSession()).toEqual(before)

  // The run ends; the row still says it is live.
  await setApp({ live: [] })
  await expect(link('agent/t1')).toHaveAttribute('data-live', 'true')
  await link('agent/t1').click()
  await expect.poll(async () => (await onSession()).length, { timeout: 15_000 }).toBe(before.length + 1)
  const tab = (await agentTabsOnSession()).find((t) => !before.includes(t.id))!
  await expect.poll(() => readBuffer(page, tab.termId), { timeout: 20_000 }).toContain(`RESUMED ${SESSION}`)
  await writePty(page, tab.termId, '/exit\r')
  await expect.poll(() => readBuffer(page, tab.termId), { timeout: 15_000 }).toContain('To resume this session')
})

test('the app not responding: no links, a rebase goes by Pomade\'s own terminals', async () => {
  await setApp({ silent: true })
  await openRepoView()
  await expect(page.getByTestId('git-progress-feature')).toBeVisible()
  await expect(page.getByTestId('git-repo-view').getByTestId('git-progress-session')).toHaveCount(0, { timeout: 10_000 })
  expect((await preview('rebase-branch')).blocked ?? null).toBeNull()
})
