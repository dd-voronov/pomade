// modules: agents, terminal, core
// S-065 e2e — a popup brings back the terminal it shows after a restart (docs/modules/core/app-hosting.md
// "Popups over a screen"). A copy of the hello fixture with `tabs.open` and `agentTabs.*` (a stand-in of Crew)
// launches a crewmate in project beta, which finishes its turn. Pomade restarts with alpha in front, beta never
// opened: the app's screen opens the crewmate's tab in a popup, and the popup shows the agent's screen, resumed
// on its session — beta still unopened, its other terminal still waiting for it. Opening beta brings that
// terminal back and leaves the crewmate as it is.
//
// The agent is the stand-in for claude's full-screen interface (fixtures/claude-tui.mjs): `/work` starts a
// turn that lasts until `/done`. Set POMADE_TEST_SHOTS=<dir> for screenshots.
//
// State chains within the describe (one workspace, two app runs): append, never insert.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedClaudeTui, tuiMessages } from './fixtures/claude-tui'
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

test.describe('S-065 a popup brings back the terminal it shows after a restart', () => {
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
  let shell: string
  let sessionId: string
  let shellTermBefore: string
  let mateTermRevived: string

  async function launch(): Promise<void> {
    app = await launchApp(fixture, env)
    page = await firstAppWindow(app)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1600, 1000))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1600)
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

  const betaTab = async (id: string): Promise<TabSnap> => {
    const tab = (await tabsOf(page, beta)).find((t) => t.id === id)
    expect(tab, `beta's tab ${id}`).toBeDefined()
    return tab!
  }
  const liveState = async (): Promise<string | undefined> => {
    const { termId } = await betaTab(mate)
    return page.evaluate((tid) => window.__pomadeStores.useAgentLiveStore.getState().states[tid], termId!)
  }
  const alive = (termId: string): Promise<boolean> =>
    page.evaluate(async (tid) => (await window.pomade.pty.list()).some((t) => t.termId === tid && t.alive), termId)
  const activeProject = (): Promise<string> => page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().activeProjectId)
  const popup = () => page.locator(`[data-testid="popup-layer"][data-screen-id="${SCREEN}"]`).getByTestId('popup')

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    beta = fixture.projects.beta
    const zdotdir = await tempDir('pomade-s065-zdotdir-')
    await fs.writeFile(join(zdotdir, '.zshrc'), `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="s065> "\n`)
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

  test("a crewmate of beta finishes its turn; beta has a terminal too", async () => {
    test.slow()
    const r = await callIn(screen, 'agentTabs.launch', { agentId: AGENT, projectId: beta, prompt: 'Hello, mate', background: true, crewmate: true })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    mate = (r.value as { tabId: string }).tabId
    await expect.poll(() => tuiMessages(log), { timeout: 30_000 }).toContain('Hello, mate')
    await expect.poll(liveState, { timeout: 10_000 }).toBe('idle')
    await writePty(page, (await betaTab(mate)).termId!, '/work\r')
    await expect.poll(liveState, { timeout: 10_000 }).toBe('working')
    await writePty(page, (await betaTab(mate)).termId!, '/done\r')
    await expect.poll(liveState, { timeout: 10_000 }).toBe('idle')
    await expect.poll(async () => (await betaTab(mate)).resumeSessionId ?? '', { timeout: 30_000 }).not.toBe('')
    sessionId = (await betaTab(mate)).resumeSessionId!

    expect(await callIn(screen, 'tabs.openTerminal', { cwd: 'Projects/beta', projectId: beta, title: 'Beta shell' })).toMatchObject({ ok: true })
    await expect.poll(async () => (await tabsOf(page, beta)).find((t) => t.title === 'Beta shell')?.id ?? '').not.toBe('')
    shell = (await tabsOf(page, beta)).find((t) => t.title === 'Beta shell')!.id
    expect(await betaTab(shell)).toMatchObject({ kind: 'terminal', status: 'live' })
  })

  test('after a restart, beta unopened: the popup shows the crewmate resumed on its session; beta\'s terminal still waits', async () => {
    test.slow()
    await page.evaluate(() => window.__pomadeStores.useTabsStore.getState().flush())
    await quit()
    // Alpha in front at launch: beta is not opened.
    const uiPath = join(fixture.workspaceRoot, '.pomade/state/workspace-ui.json')
    const ui = JSON.parse(await fs.readFile(uiPath, 'utf8').catch(() => '{}')) as Record<string, unknown>
    await fs.writeFile(uiPath, JSON.stringify({ ...ui, lastActiveProjectId: alpha }))
    await launch()
    expect(await activeProject()).toBe(alpha)
    const mateTermBefore = (await betaTab(mate)).termId!
    shellTermBefore = (await betaTab(shell)).termId!
    expect(await alive(mateTermBefore)).toBe(false)

    await openScreen()
    const r = await callIn(screen, 'popups.open', { main: { kind: 'terminal', tabId: mate } })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    await expect(popup().locator(`[data-pane-body="${mate}"]`)).toBeVisible()
    // The agent's own screen, drawn in the popup — not an empty terminal.
    await expect(popup().locator('.xterm-rows')).toContainText('for shortcuts', { timeout: 30_000 })
    const revived = await betaTab(mate)
    expect(revived).toMatchObject({ kind: 'agent', status: 'live', resumeSessionId: sessionId })
    expect(revived.termId).not.toBe(mateTermBefore)
    expect(revived.lastCommand).toContain(`--resume ${sessionId}`)
    expect(await readBuffer(page, revived.termId!)).toContain('for shortcuts')
    mateTermRevived = revived.termId!
    await shot(page, 'popup-revived-crewmate')

    // Only the tab the popup shows: beta is still not opened and its terminal still waits for it.
    expect(await activeProject()).toBe(alpha)
    expect((await betaTab(shell)).termId).toBe(shellTermBefore)
    expect(await alive(shellTermBefore)).toBe(false)
    await callIn(screen, 'popups.close', {})
  })

  test('opening beta brings its terminal back and leaves the crewmate as it is', async () => {
    await page.getByTestId(`project-${beta}`).click()
    await expect.poll(async () => (await betaTab(shell)).termId, { timeout: 15_000 }).not.toBe(shellTermBefore)
    expect(await betaTab(shell)).toMatchObject({ status: 'live' })
    expect(await alive((await betaTab(shell)).termId!)).toBe(true)
    expect((await betaTab(mate)).termId).toBe(mateTermRevived)
  })
})
