// modules: git, agents, terminal
// Pomade T-345 e2e — the Owner's walk of T-339, in its own layout: the workspace is itself a git
// repository that ignores its project folders, and the project's folder `Projects/alpha` is a
// repository of its own (branches main, checked out, and feature). A busy agent working in alpha's
// own checkout holds what rewrites it:
//   - a Runner agent run that only the agents app knows of (a stand-in `pomade-agents` answers
//     `sessions.liveIn`; no tab, no terminal of Pomade's): pressing Merge into main on a panel
//     opened before the run started refuses it, a Merge dialog opened before it turns the run
//     down, Pull refuses, `pomade-git commit-push` skips;
//   - an agent tab there, once it works (an idle one at its prompt holds nothing), seen by
//     Pomade's own terminal and by the app alike.
// The agent is a zsh stand-in that draws claude's window title and empty prompt: idle at start,
// `/work` puts it mid-turn, `/rest` ends the turn, `/exit` quits. A real zsh — heavy partition. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { expect, test, type ElectronApplication, type Frame, type Locator, type Page } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { promises as fs, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { GitOpRequest } from '../src/shared/git-ops'
import { launchAppPage } from './fixtures/app'
import { seedFakeAgent } from './fixtures/fake-agent'
import { gitIn, write } from './fixtures/git-ops-repos'
import { createBranchFixture, type BranchFixture } from './fixtures/git-branch-repos'
import { openHelloFromMenu } from './fixtures/hello-app'
import { showGitPanel } from './fixtures/panels'
import { saveShot, shotsDir } from './fixtures/shots'
import { readBuffer, tabsOf, writePty } from './fixtures/stores'
import { tempDir } from './fixtures/temp'

const AGENTS_DIR = resolve(__dirname, 'fixtures/apps/agents')
const BIN = resolve(__dirname, '../bin/pomade-git')
const SHOTS = shotsDir(__filename)

/** The stand-in agent CLI: at start claude's idle title over its empty prompt box (what the agent
 *  scanner reads as idle), its working title on `/work`, idle again on `/rest`. */
const FAKE_AGENT_TURNS = `#!/bin/zsh
rest() {
  printf '\\e]0;✳ Claude\\a'
  echo AGENT_READY
  echo '────────────────────────'
  echo '❯ '
  echo '────────────────────────'
}
rest
while IFS= read -r line; do
  case "$line" in
    /work) printf '\\e]0;◐ Working\\a'; echo WORKING ;;
    /rest) rest ;;
    /exit) exit 0 ;;
    *) echo "AGENT_GOT: $line" ;;
  esac
done
`

const MERGE: GitOpRequest = { op: 'merge-branch', branch: 'feature', mode: 'squash' }

let fx: BranchFixture
let app: ElectronApplication
let page: Page
let agents: Frame
let alphaReal: string
let home: string
let zdotdir: string

test.describe.configure({ mode: 'serial' })

async function shot(name: string): Promise<void> {
  if (SHOTS) await saveShot(SHOTS, page, `${name}.png`)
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

/** What the stand-in agents app answers `sessions.liveIn` from now on. */
async function setLive(live: unknown[]): Promise<void> {
  await agents.evaluate((l) => Object.assign(window.__agents, { live: l, sessions: [] }), live)
}

async function blockedOf(req: GitOpRequest): Promise<string | null> {
  return (await page.evaluate((r) => window.pomade.git.preview('Projects/alpha', r), req)).blocked?.message ?? null
}

const view = (): ReturnType<Page['getByTestId']> => page.getByTestId('git-repo-view')
const pane = (): ReturnType<Page['locator']> => page.locator('[data-testid="branch-pane"]:visible')
const dialog = (): ReturnType<Page['getByTestId']> => page.getByTestId('git-op-dialog')

/** The Git panel on alpha's repo view, freshly read, with feature's branch tab open. */
async function openFeature(): Promise<void> {
  await page.getByTestId(`project-${fx.projects.alpha}`).click()
  if (await page.getByTestId('git-panel').isVisible()) {
    await page.getByTestId('git-panel-collapse').click()
    await expect(page.getByTestId('git-panel')).toBeHidden()
  }
  await showGitPanel(page)
  await expect(view()).toBeVisible()
  await view().getByTestId('git-progress-feature').click()
  await expect(pane().getByTestId('branch-merge')).toBeVisible()
}

/** Bring up what `open` shows while no agent works, let one `start`, and press `button` there. Whatever moves the
 *  repository makes the panel and a dialog read again — the background fetch of a panel just opened, a late
 *  file event — and then they show the agent by themselves: that is not the case under test, so it is set up anew. */
async function pressAfterStart(agent: { start: () => Promise<void>; end: () => Promise<void> }, open: () => Promise<void>, button: Locator): Promise<void> {
  await expect(async () => {
    await agent.end()
    if (await dialog().isVisible()) await dialog().getByTestId('git-op-cancel').click()
    await open()
    await agent.start()
    await button.click({ timeout: 1000 })
  }).toPass({ intervals: [100] })
}

/** The branch tab of feature, read anew, with nothing in the way of a merge. */
async function openMergeable(): Promise<void> {
  await openFeature()
  await expect(pane().getByTestId('branch-merge')).toBeEnabled()
}

/** `pomade-git <op> alpha --json` while Pomade is open: it asks Pomade over its socket. */
function pomadeGit(op: string): { status: string; reason: string | null; steps: { step: string; outcome: string; detail: string }[] } {
  const r = spawnSync(process.execPath, [BIN, op, 'alpha', '--json'], {
    cwd: tmpdir(),
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '', POMADE_USER_DATA: fx.userDataDir, POMADE_HOME: home, ...fx.env }
  })
  return (JSON.parse(r.stdout) as { results: { status: string; reason: string | null; steps: { step: string; outcome: string; detail: string }[] }[] }).results[0]
}

const message = (): string => `An agent is working here (claude-test in ${fx.alpha}) — this waits until it ends, so nothing changes under its feet.`

test.beforeAll(async () => {
  fx = await createBranchFixture()
  alphaReal = realpathSync(fx.alpha)
  // The workspace is a repository too, ignoring the project folders that hold repositories of their own.
  await write(join(fx.workspaceRoot, '.gitignore'), '/Projects/*/\n/Apps/*/\n/.pomade/\n')
  gitIn(fx.scratch, fx.workspaceRoot, 'init', '-q', '-b', 'main')
  gitIn(fx.scratch, fx.workspaceRoot, 'add', '-A')
  gitIn(fx.scratch, fx.workspaceRoot, 'commit', '-q', '-m', 'Workspace: start')
  await seedFakeAgent(fx, { script: FAKE_AGENT_TURNS })
  home = join(fx.scratch, 'pomade-home-t345')
  await write(join(home, 'workspace'), `${fx.workspaceRoot}\n`)
  zdotdir = await tempDir('pomade-t345-zd-')
  await fs.writeFile(join(zdotdir, '.zshrc'), `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="t345> "\n`)
  ;({ app, page } = await launchAppPage(fx, { ...fx.env, POMADE_DEV_APPS: AGENTS_DIR, ZDOTDIR: zdotdir }))
  await expect(page.getByTestId('app-shell')).toBeVisible()
  await page.getByTestId(`project-${fx.projects.alpha}`).click()
  await openHelloFromMenu(page, 'pomade-agents')
  agents = await agentsFrame()
  await setLive([])
})

test.afterAll(async () => {
  await app?.close()
  await fx?.cleanupGit()
  await fs.rm(zdotdir, { recursive: true, force: true })
})

test('T-345 a Runner run only the agents app knows of, in the repository’s own checkout: Merge into main, pressed on a panel read before it started, refuses; so do Pull and commit-push', async () => {
  expect(gitIn(fx.scratch, fx.alpha, 'rev-parse', '--show-toplevel').trim()).toBe(alphaReal)
  const run = { sessionId: null, agent: 'claude-test', cwd: alphaReal, source: 'run', job: 'Nightly notes' }
  const runnerRun = { start: () => setLive([run]), end: () => setLive([]) }
  const openMergeDialog = async (): Promise<void> => {
    await openMergeable()
    await pane().getByTestId('branch-merge').click()
    await expect(dialog().getByTestId('git-op-run')).toBeEnabled()
  }

  // A Merge dialog opened before the run: Run turns it down once the run has started.
  await pressAfterStart(runnerRun, openMergeDialog, dialog().getByTestId('git-op-run'))
  await expect(dialog().getByTestId('git-op-blocked')).toContainText(message())
  await expect(dialog().getByTestId('git-op-run')).toBeDisabled()
  await dialog().getByTestId('git-op-cancel').click()
  expect(gitIn(fx.scratch, fx.alpha, 'log', '-1', '--format=%s', 'main').trim()).toBe('Main: rewrite intro')

  // The branch tab still shows what it read before the run (it gets no event for one); pressing
  // Merge into main asks again and refuses.
  await pressAfterStart(runnerRun, openMergeable, pane().getByTestId('branch-merge'))
  await expect(dialog().getByTestId('git-op-blocked')).toContainText(message())
  await expect(dialog().getByTestId('git-op-run')).toBeDisabled()
  await shot('t345-runner-run-merge-dialog')
  await dialog().getByTestId('git-op-cancel').click()

  await view().getByTestId('git-repo-menu').click()
  await page.getByTestId('git-menu-pull').click()
  await expect(dialog().getByTestId('git-op-blocked')).toContainText(message())
  await expect(dialog().getByTestId('git-op-run')).toBeDisabled()
  await dialog().getByTestId('git-op-cancel').click()

  await write(join(fx.alpha, 'notes.md'), '# Notes\n')
  const skipped = pomadeGit('commit-push')
  expect(skipped).toMatchObject({ status: 'skipped', reason: 'agent working' })
  expect(skipped.steps[0].detail).toContain(`claude-test in ${alphaReal} (per Pomade)`)
  await fs.rm(join(fx.alpha, 'notes.md'))

  // Read again, the branch tab shows the checkout banner and Merge is off.
  await openFeature()
  await expect(pane().getByTestId('branch-live')).toContainText('An agent is working in this repository’s checkout (claude-test), where a merge lands')
  await expect(pane().getByTestId('branch-merge')).toBeDisabled()
  await shot('t345-runner-run-branch-tab')

  // The run ends: Merge is back.
  await setLive([])
  expect(await blockedOf(MERGE)).toBeNull()
  await openFeature()
  await expect(pane().getByTestId('branch-merge')).toBeEnabled()
})

test('T-345 an agent tab in the repository’s own checkout: idle at its prompt it holds nothing; working, Merge into main, Pull and commit-push wait', async () => {
  const before = new Set((await tabsOf(page, fx.projects.alpha)).map((t) => t.id))
  await page.getByTestId('tab-add').click()
  await page.getByTestId('tab-add-agent-claude-test').click()
  let termId = ''
  await expect
    .poll(async () => {
      termId = (await tabsOf(page, fx.projects.alpha)).find((t) => t.kind === 'agent' && !before.has(t.id))?.termId ?? ''
      return termId
    })
    .not.toBe('')
  await expect.poll(() => readBuffer(page, termId), { timeout: 15_000 }).toContain('AGENT_READY')
  // The agents app lists the tab too, without a state of its own: Pomade's reading of the terminal stands.
  await setLive([{ sessionId: null, agent: 'claude-test', cwd: alphaReal, source: 'tab', job: null }])
  const agentState = (): Promise<string | undefined> =>
    page.evaluate((t) => window.__pomadeStores.useAgentLiveStore.getState().states[t], termId)

  // Idle at its prompt (once the scanner has read it): nothing waits.
  await expect.poll(() => blockedOf(MERGE), { timeout: 10_000 }).toBeNull()
  expect((await blockedOf({ op: 'pull' })) ?? '').not.toMatch(/An agent is working/)
  expect(pomadeGit('pull').steps[0]).toMatchObject({ step: 'agents', outcome: 'done' })

  // Working: Merge into main (pressed on a panel read while it was idle), Pull and commit-push wait.
  const turn = {
    start: async (): Promise<void> => {
      await writePty(page, termId, '/work\r')
      await expect.poll(agentState, { timeout: 10_000, intervals: [50] }).toBe('working')
    },
    end: async (): Promise<void> => {
      await writePty(page, termId, '/rest\r')
      await expect.poll(agentState, { timeout: 10_000, intervals: [50] }).toBe('idle')
    }
  }
  await pressAfterStart(turn, openMergeable, pane().getByTestId('branch-merge'))
  await expect(dialog().getByTestId('git-op-blocked')).toContainText(message())
  await expect(dialog().getByTestId('git-op-run')).toBeDisabled()
  await dialog().getByTestId('git-op-cancel').click()
  expect(await blockedOf({ op: 'pull' })).toBe(message())
  await write(join(fx.alpha, 'notes.md'), '# Notes\n')
  expect(pomadeGit('commit-push')).toMatchObject({ status: 'skipped', reason: 'agent working' })
  await fs.rm(join(fx.alpha, 'notes.md'))
  await openFeature()
  await expect(pane().getByTestId('branch-live')).toContainText('An agent is working in this repository’s checkout (claude-test), where a merge lands')
  await expect(pane().getByTestId('branch-merge')).toBeDisabled()
  await shot('t345-agent-tab-branch-tab')

  // It quits: Merge is back.
  await writePty(page, termId, '/exit\r')
  await setLive([])
  await expect.poll(() => blockedOf(MERGE), { timeout: 15_000 }).toBeNull()
  await openFeature()
  await expect(pane().getByTestId('branch-merge')).toBeEnabled()
})
