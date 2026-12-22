// modules: agents, terminal, core
// S-071 e2e — `agentTabs.resume` without `background` of a session that an agent tab of an earlier run holds
// while it waits to come back (docs/HOST-API.md §4 `agentTabs`). A copy of the hello fixture with
// `agentTabs.*` (a stand-in of Crew) launches a crewmate in project beta, which finishes its turn. Pomade
// restarts with alpha in front, beta never opened: the crewmate's tab waits to come back. A resume of its
// session brings that tab back, in front — beta opens with it as the active tab, its agent resumed on the
// session — and opens no second tab on it. After another restart, beta is opened and the session resumed at
// the same moment (the project's revive and the resume overlap): still the one tab, one agent. A resume
// while beta is in front with the tab live returns that tab and starts nothing.
//
// The agent is the stand-in for claude's full-screen interface (fixtures/claude-tui.mjs). Set
// POMADE_TEST_SHOTS=<dir> for screenshots.
//
// State chains within the describe (one workspace, three app runs): append, never insert.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedClaudeTui, tuiLog, tuiMessages } from './fixtures/claude-tui'
import { ownAgentStores } from './fixtures/comments'
import { callIn, connectedFrame, HELLO_DIR, openHelloFromMenu } from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { readBuffer, tabsOf, writePty, type TabSnap } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const APP = 'crewish'
const AGENT = 'claude-test'
const SCREEN = `${APP}/crew/alpha`

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await saveShot(SHOTS, page, name)
}

test.describe('S-071 resume of a session an agent tab waiting to come back holds', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let dirs: string[]
  let env: Record<string, string>
  let log: string
  let app: ElectronApplication
  let page: Page
  let screen: Frame
  let alpha: string
  let beta: string
  let mate: string
  let sessionId: string
  let mateTermBefore: string
  let startsBefore: number

  async function launch(): Promise<void> {
    app = await launchApp(fixture, env)
    page = await firstAppWindow(app)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1440)
    await expect(page.getByTestId('app-shell')).toBeVisible()
  }

  /** Open the app's tab in alpha, and from it the screen. */
  async function openScreen(): Promise<void> {
    await page.getByTestId(`project-${alpha}`).click()
    if ((await page.getByTestId(`app-frame-${APP}`).count()) === 0) await openHelloFromMenu(page, APP)
    else await page.getByTestId('tabstrip').getByText('Crewish').click()
    const tab = await connectedFrame(page.getByTestId(`app-frame-${APP}`))
    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: 'alpha' })).toEqual({ ok: true, value: {} })
    screen = await connectedFrame(page.locator(`[data-testid="screen-slot"][data-screen-id="${SCREEN}"]`).getByTestId(`screen-frame-${APP}`))
  }

  async function quit(): Promise<void> {
    const closing = app.waitForEvent('close')
    await page.evaluate(() => window.pomade.app.confirmQuit()).catch(() => undefined)
    await closing
  }

  /** Quit, and launch again with alpha in front: beta is not opened, the crewmate's tab waits to come back. */
  async function restartWithBetaUnopened(): Promise<void> {
    await page.evaluate(() => window.__pomadeStores.useTabsStore.getState().flush())
    await quit()
    const uiPath = join(fixture.workspaceRoot, '.pomade/state/workspace-ui.json')
    const ui = JSON.parse(await fs.readFile(uiPath, 'utf8').catch(() => '{}')) as Record<string, unknown>
    await fs.writeFile(uiPath, JSON.stringify({ ...ui, lastActiveProjectId: alpha }))
    await launch()
    expect(await activeProject()).toBe(alpha)
    await openScreen()
    await expect.poll(waits).toBe(true)
    mateTermBefore = (await mateTab()).termId!
    expect(await alive(mateTermBefore)).toBe(false)
    startsBefore = await starts()
  }

  const mateTab = async (): Promise<TabSnap> => {
    const tab = (await tabsOf(page, beta)).find((t) => t.id === mate)
    expect(tab, `beta's tab ${mate}`).toBeDefined()
    return tab!
  }
  /** Every agent tab in the workspace whose session is the crewmate's, by id. */
  const tabsOnSession = (): Promise<string[]> =>
    page.evaluate(
      ({ agent, session }) =>
        Object.values(window.__pomadeStores.useTabsStore.getState().tabsByProject)
          .flat()
          .filter((t) => t.kind === 'agent' && t.agentId === agent && t.resumeSessionId === session)
          .map((t) => t.id),
      { agent: AGENT, session: sessionId }
    )
  const agentTabsOfBeta = async (): Promise<string[]> => (await tabsOf(page, beta)).filter((t) => t.kind === 'agent').map((t) => t.id)
  const liveState = async (): Promise<string | undefined> => {
    const { termId } = await mateTab()
    return page.evaluate((tid) => window.__pomadeStores.useAgentLiveStore.getState().states[tid], termId!)
  }
  const alive = (termId: string): Promise<boolean> =>
    page.evaluate(async (tid) => (await window.pomade.pty.list()).some((t) => t.termId === tid && t.alive), termId)
  /** Agent processes running in the workspace's terms. */
  const aliveTerms = (): Promise<string[]> =>
    page.evaluate(async () => (await window.pomade.pty.list()).filter((t) => t.alive).map((t) => t.termId).sort())
  const activeProject = (): Promise<string> => page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().activeProjectId)
  const activeTabOfBeta = (): Promise<string | undefined> =>
    page.evaluate((pid) => window.__pomadeStores.useTabsStore.getState().activeTabByProject[pid], beta)
  const waits = (): Promise<boolean> => page.evaluate((id) => window.__pomadeStores.waitsToComeBack(id), mate)
  const starts = async (): Promise<number> => (await tuiLog(log)).filter((e) => e.started !== undefined).length
  const resume = (): Promise<unknown> => callIn(screen, 'agentTabs.resume', { agentId: AGENT, sessionId, projectId: beta })

  /** The crewmate's own tab is in front of beta, its agent resumed on the session, alone on it. */
  async function expectOneTabResumed(): Promise<void> {
    expect(await activeProject()).toBe(beta)
    expect(await activeTabOfBeta()).toBe(mate)
    const pane = page.locator(`[data-pane-body="${mate}"]`)
    await expect(pane).toBeVisible()
    // The agent's own screen — not an empty terminal.
    await expect(pane.locator('.xterm-rows')).toContainText('for shortcuts', { timeout: 30_000 })
    const revived = await mateTab()
    expect(revived).toMatchObject({ kind: 'agent', status: 'live', resumeSessionId: sessionId })
    expect(revived.termId).not.toBe(mateTermBefore)
    expect(revived.lastCommand).toContain(`--resume ${sessionId}`)
    expect(await alive(revived.termId!)).toBe(true)
    expect(await readBuffer(page, revived.termId!)).toContain('for shortcuts')
    expect(await waits()).toBe(false)
    // One tab on the session, one agent started for it, no other agent running in beta.
    expect(await tabsOnSession()).toEqual([mate])
    expect(await agentTabsOfBeta()).toEqual([mate])
    expect(await starts()).toBe(startsBefore + 1)
    await expect.poll(liveState).toBe('idle')
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    beta = fixture.projects.beta
    const zdotdir = await tempDir('pomade-s071-zdotdir-')
    await fs.writeFile(join(zdotdir, '.zshrc'), `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="s071> "\n`)
    log = join(fixture.userDataDir, 'claude-tui.log')
    await seedClaudeTui(fixture.workspaceRoot, log, { [AGENT]: {} })
    const appDir = await tempDir(`pomade-${APP}-`)
    await fs.cp(HELLO_DIR, appDir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    await fs.writeFile(
      join(appDir, 'manifest.json'),
      JSON.stringify({
        ...manifest,
        id: APP,
        name: 'Crewish',
        shortcuts: [],
        capabilities: ['project.read', 'tabs.open', 'agentTabs.read', 'agentTabs.write']
      })
    )
    dirs = [zdotdir, appDir]
    env = { ...ownAgentStores(fixture), ZDOTDIR: zdotdir, POMADE_DEV_APPS: appDir, POMADE_TEST_QUIT_CONFIRM: '1' }
    await launch()
    await openScreen()
  })

  test.afterAll(async () => {
    if (app) await quit().catch(() => undefined)
    await fixture?.cleanup()
    for (const dir of dirs ?? []) await fs.rm(dir, { recursive: true, force: true })
  })

  test('a crewmate of beta finishes its turn on a bound session', async () => {
    test.slow()
    const r = await callIn(screen, 'agentTabs.launch', { agentId: AGENT, projectId: beta, prompt: 'Hello, mate', background: true, crewmate: true })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    mate = (r.value as { tabId: string }).tabId
    await expect.poll(() => tuiMessages(log), { timeout: 30_000 }).toContain('Hello, mate')
    await expect.poll(liveState, { timeout: 10_000 }).toBe('idle')
    await writePty(page, (await mateTab()).termId!, '/work\r')
    await expect.poll(liveState, { timeout: 10_000 }).toBe('working')
    await writePty(page, (await mateTab()).termId!, '/done\r')
    await expect.poll(liveState, { timeout: 10_000 }).toBe('idle')
    await expect.poll(async () => (await mateTab()).resumeSessionId ?? '', { timeout: 30_000 }).not.toBe('')
    sessionId = (await mateTab()).resumeSessionId!
  })

  test('after a restart, beta unopened: resume brings the waiting tab back in front, no second tab', async () => {
    test.slow()
    await restartWithBetaUnopened()
    expect(await resume()).toEqual({ ok: true, value: { tabId: mate } })
    await expectOneTabResumed()
    await shot(page, 'resume-brings-waiting-tab-back')
  })

  test('after a restart, beta opened as the session is resumed: still one tab, one agent', async () => {
    test.slow()
    await restartWithBetaUnopened()
    // Opening beta brings its waiting tabs back; the resume lands while that revive runs.
    const [r] = await Promise.all([
      resume(),
      page.evaluate((pid) => window.__pomadeStores.useWorkspaceStore.getState().setActiveProject(pid), beta)
    ])
    expect(r).toEqual({ ok: true, value: { tabId: mate } })
    await expectOneTabResumed()
  })

  test('beta in front, the tab live: resume returns it and starts nothing', async () => {
    const termBefore = (await mateTab()).termId!
    const termsBefore = await aliveTerms()
    expect(await resume()).toEqual({ ok: true, value: { tabId: mate } })
    expect(await activeProject()).toBe(beta)
    expect(await activeTabOfBeta()).toBe(mate)
    expect((await mateTab()).termId).toBe(termBefore)
    expect(await tabsOnSession()).toEqual([mate])
    expect(await starts()).toBe(startsBefore + 1)
    expect(await aliveTerms()).toEqual(termsBefore)
  })
})
