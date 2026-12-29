// modules: agents, terminal, projects, core
// T-403 e2e — a group's session (docs/HOST-API.md §4 `agentTabs`, `groupId`): an app starts an agent session
// that belongs to a top-level group, not to a project — Crew's Group Leader. A copy of the hello fixture with
// `tabs.open` and `agentTabs.*` opens its `crew` screen keyed by the group and launches the session from
// there. The session is in no tab strip and brings nothing forward; it shows in the screen's popups with no
// "Open in project"; it adds to no unread count; `agentTabs.list` shows it as the Workspace project's with its
// `groupId`; a quit counts it among the agents running. After a restart Pomade brings it back at once, in its
// mode, on its model and at its effort, with no project opened. When its agent quits it closes; when its group
// is deleted, the group's confirmation says so and the session ends.
//
// The agent is the stand-in for claude's full-screen interface (fixtures/claude-tui.mjs): `/work` starts a
// turn that lasts until `/done`, `/exit` quits. Set POMADE_TEST_SHOTS=<dir> for screenshots.
//
// State chains within the describe (one workspace, two app runs): append, never insert.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { seedClaudeTui, tuiMessages } from './fixtures/claude-tui'
import { ownAgentStores } from './fixtures/comments'
import { callIn, connectedFrame, eventsOf, HELLO_DIR, openHelloFromMenu } from './fixtures/hello-app'
import { hoverClick } from './fixtures/interactions'
import { saveShot, shotsDir } from './fixtures/shots'
import { readBuffer, tabsOf, writePty, type TabSnap } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const APP = 'crewish'
const AGENT = 'claude-test'
const GROUP = 'g-crew'
const SUB = 'g-sub'
const KEY = `__group__${GROUP}`
const HOME = `Apps/crew/groups/${GROUP}`

interface AgentTab {
  tabId: string
  projectId: string
  groupId?: string
  agentId: string
  sessionId: string | null
  state: string
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await saveShot(SHOTS, page, name)
}

test.describe("T-403 a group's session", () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let dirs: string[]
  let env: Record<string, string>
  let log: string
  let app: ElectronApplication
  let page: Page
  let screen: Frame
  let alpha: string
  let mate: string
  let sessionId: string

  /** Start Pomade. */
  async function launch(): Promise<void> {
    app = await launchApp(fixture, env)
    page = await firstAppWindow(app)
    // A size every Mac screen holds: macOS clamps a window to its screen (a 1512-wide laptop one included).
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1440)
    await expect(page.getByTestId('app-shell')).toBeVisible()
  }

  /** Open the app's tab in alpha, and from it the group's screen. */
  async function openScreen(): Promise<void> {
    await page.getByTestId(`project-${alpha}`).click()
    if ((await page.getByTestId(`app-frame-${APP}`).count()) === 0) await openHelloFromMenu(page, APP)
    else await page.getByTestId('tabstrip').getByText('Crewish').click()
    const tab = await connectedFrame(page.getByTestId(`app-frame-${APP}`))
    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: GROUP })).toEqual({ ok: true, value: {} })
    screen = await connectedFrame(
      page.locator(`[data-testid="screen-slot"][data-screen-id="${APP}/crew/${GROUP}"]`).getByTestId(`screen-frame-${APP}`)
    )
  }

  /** Quit through the confirmation, as the person would. */
  async function quit(): Promise<void> {
    const closing = app.waitForEvent('close')
    await page.evaluate(() => window.pomade.app.confirmQuit()).catch(() => undefined)
    await closing
  }

  const groupTabs = (): Promise<TabSnap[]> => tabsOf(page, KEY)
  const mateTab = async (): Promise<TabSnap> => {
    const tab = (await groupTabs()).find((t) => t.id === mate)
    expect(tab, `the group's session ${mate}`).toBeDefined()
    return tab!
  }
  const liveState = async (): Promise<string | undefined> => {
    const { termId } = await mateTab()
    return page.evaluate((tid) => window.__pomadeStores.useAgentLiveStore.getState().states[tid], termId!)
  }
  const list = async (): Promise<AgentTab[]> => {
    const r = await callIn(screen, 'agentTabs.list', {})
    expect(r.ok, JSON.stringify(r)).toBe(true)
    return (r.value as { tabs: AgentTab[] }).tabs
  }
  const send = async (text: string, state: string): Promise<void> => {
    await writePty(page, (await mateTab()).termId!, `${text}\r`)
    await expect.poll(liveState, { timeout: 10_000 }).toBe(state)
  }
  const openPopup = async (): Promise<void> => {
    const r = await callIn(screen, 'popups.open', { main: { kind: 'terminal', tabId: mate } })
    expect(r.ok, JSON.stringify(r)).toBe(true)
  }
  const popup = () => page.locator(`[data-testid="popup-layer"][data-screen-id="${APP}/crew/${GROUP}"]`).getByTestId('popup')

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    // A top-level group holding alpha, with a sub-group; the app's folder for the group.
    const configPath = join(fixture.workspaceRoot, '.pomade/workspace.json')
    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as { groups: unknown[]; projects: { id: string; groupId?: string }[] }
    config.groups = [
      { id: GROUP, name: 'Crew', order: 0 },
      { id: SUB, name: 'Tools', order: 0, parentId: GROUP }
    ]
    config.projects = config.projects.map((p) => (p.id === alpha ? { ...p, groupId: GROUP } : p))
    await fs.writeFile(configPath, JSON.stringify(config, null, 2))
    await fs.mkdir(join(fixture.workspaceRoot, HOME), { recursive: true })
    const zdotdir = await tempDir('pomade-t403-zdotdir-')
    await fs.writeFile(join(zdotdir, '.zshrc'), `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="t403> "\n`)
    log = join(fixture.userDataDir, 'claude-tui.log')
    await seedClaudeTui(fixture.workspaceRoot, log, { [AGENT]: {} })
    const appDir = await tempDir(`pomade-${APP}-`)
    await fs.cp(HELLO_DIR, appDir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as { events: { subscribe: string[] } }
    await fs.writeFile(
      join(appDir, 'manifest.json'),
      JSON.stringify({
        ...manifest,
        id: APP,
        name: 'Crewish',
        shortcuts: [],
        capabilities: ['project.read', 'tabs.open', 'agentTabs.read', 'agentTabs.write'],
        events: { ...manifest.events, subscribe: [...manifest.events.subscribe, 'agentTab.changed'] }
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

  test('launched for the group: in no strip, nothing comes forward, listed as the Workspace project\'s with its group', async () => {
    test.slow()
    expect(await callIn(screen, 'events.subscribe', { name: 'agentTab.changed' })).toMatchObject({ ok: true })
    const r = await callIn(screen, 'agentTabs.launch', {
      agentId: AGENT,
      groupId: GROUP,
      cwd: HOME,
      mode: 'full-autonomy',
      model: 'opus',
      effort: 'high',
      prompt: 'Hello, Group Leader'
    })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    mate = (r.value as { tabId: string }).tabId
    await expect.poll(() => tuiMessages(log), { timeout: 30_000 }).toContain('Hello, Group Leader')
    await expect.poll(liveState, { timeout: 10_000 }).toBe('idle')

    // Kept under the group's own key: no project's tabs hold it, the screen stays in front.
    expect(await mateTab()).toMatchObject({ kind: 'agent', projectId: KEY, cwd: HOME })
    expect((await mateTab()).lastCommand).toContain('--dangerously-skip-permissions --model opus --effort high')
    for (const pid of ['__workspace__', alpha, fixture.projects.beta]) expect((await tabsOf(page, pid)).map((t) => t.id)).not.toContain(mate)
    await expect(page.getByTestId(`tab-${mate}`)).toHaveCount(0)
    await expect(page.locator(`[data-testid="screen-slot"][data-screen-id="${APP}/crew/${GROUP}"]`)).toBeVisible()
    expect(await page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().activeProjectId)).toBe(alpha)

    // Its session is bound like any tab's; the Host API shows it as the Workspace project's, with its group.
    await expect.poll(async () => (await list()).find((t) => t.tabId === mate)?.sessionId ?? null, { timeout: 30_000 }).not.toBeNull()
    const listed = (await list()).find((t) => t.tabId === mate)!
    expect(listed).toMatchObject({ projectId: '__workspace__', groupId: GROUP, agentId: AGENT, state: 'idle' })
    sessionId = listed.sessionId!
    const opened = (await eventsOf(screen, 'agentTab.changed')) as { tab: AgentTab; changes: string[] }[]
    expect(opened.find((e) => e.tab.tabId === mate && e.changes.includes('opened'))?.tab).toMatchObject({ projectId: '__workspace__', groupId: GROUP })
  })

  test("shown in the screen's popup: the agent's own terminal, no \"Open in project\"; a turn adds to no count", async () => {
    expect(await callIn(screen, 'agentTabs.setTitle', { tabId: mate, title: 'Group Leader' })).toMatchObject({ ok: true })
    await openPopup()
    await expect(popup()).toHaveCount(1)
    await expect(popup().getByTestId('popup-title')).toHaveText('Group Leader')
    await expect(popup().getByTestId('popup-open-in-project')).toHaveCount(0)
    await expect(popup().locator(`[data-pane-body="${mate}"]`)).toBeVisible()
    await expect.poll(async () => readBuffer(page, (await mateTab()).termId!)).toContain('for shortcuts')
    await shot(page, 'group-session-popup')

    // A turn that ends while nobody looks at it: no dot, no counter anywhere.
    await callIn(screen, 'popups.close', {})
    await send('/work', 'working')
    await send('/done', 'idle')
    expect((await mateTab()).attention).toBeUndefined()
    await expect(page.locator('[data-testid^="project-attention-"]')).toHaveCount(0)
  })

  test('refused: focus (no strip to show it in), a sub-group, an unknown group', async () => {
    expect(await callIn(screen, 'agentTabs.focus', { tabId: mate })).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    expect(await callIn(screen, 'agentTabs.launch', { agentId: AGENT, groupId: SUB })).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    expect(await callIn(screen, 'agentTabs.launch', { agentId: AGENT, groupId: 'g-gone' })).toMatchObject({ ok: false, error: { code: 'not-found' } })
    expect((await groupTabs()).map((t) => t.id)).toEqual([mate])
  })

  test('S-066 a quit keeps it: on a turn, the plain first dialog names it as the Group Leader of its group, not as a crewmate', async () => {
    await send('/work', 'working')
    await app.evaluate(({ app: electronApp }) => electronApp.quit())
    await expect(page.getByTestId('quit-confirm')).toBeVisible()
    await expect(page.getByTestId('quit-crewmates-message')).toHaveText(
      'The Group Leader of Crew is in the middle of work. It is cut off, and you can continue it after the next start.'
    )
    await page.getByTestId('quit-cancel').click()
    await expect(page.getByTestId('quit-confirm')).toHaveCount(0)
    await send('/done', 'idle')
  })

  test('after a restart it is back at once, on its session, in its mode, on its model and effort; the popup shows it', async () => {
    test.slow()
    await page.evaluate(() => window.__pomadeStores.useTabsStore.getState().flush())
    await quit()
    // Beta in front at launch: nothing of the group's is opened.
    const uiPath = join(fixture.workspaceRoot, '.pomade/state/workspace-ui.json')
    const ui = JSON.parse(await fs.readFile(uiPath, 'utf8').catch(() => '{}')) as Record<string, unknown>
    await fs.writeFile(uiPath, JSON.stringify({ ...ui, lastActiveProjectId: fixture.projects.beta }))
    await launch()
    expect(await page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().activeProjectId)).toBe(fixture.projects.beta)
    await expect.poll(async () => (await tabsOf(page, KEY)).find((t) => t.id === mate)?.lastCommand ?? '', { timeout: 30_000 }).toContain(`--resume ${sessionId}`)
    const revived = (await tabsOf(page, KEY)).find((t) => t.id === mate)!
    expect(revived).toMatchObject({ kind: 'agent', status: 'live', resumeSessionId: sessionId })
    expect(revived.lastCommand).toContain(`--dangerously-skip-permissions --resume ${sessionId} --model opus --effort high`)
    await expect.poll(() => page.evaluate((tid) => window.__pomadeStores.useAgentLiveStore.getState().states[tid], revived.termId!), { timeout: 30_000 }).toBe('idle')
    expect(await page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().activeProjectId)).toBe(fixture.projects.beta)

    await openScreen()
    expect((await list()).find((t) => t.tabId === mate)).toMatchObject({ projectId: '__workspace__', groupId: GROUP, sessionId, state: 'idle' })
    await openPopup()
    await expect(popup().locator(`[data-pane-body="${mate}"]`)).toBeVisible()
    await expect.poll(async () => readBuffer(page, (await mateTab()).termId!)).toContain('for shortcuts')
    await shot(page, 'group-session-after-restart')
    await callIn(screen, 'popups.close', {})
  })

  test('when its agent quits, the session closes', async () => {
    await writePty(page, (await mateTab()).termId!, '/exit\r')
    await expect.poll(async () => (await groupTabs()).length, { timeout: 15_000 }).toBe(0)
    await expect.poll(async () => (await list()).some((t) => t.tabId === mate)).toBe(false)
  })

  test("deleting the group ends its session; its confirmation says so", async () => {
    test.slow()
    const r = await callIn(screen, 'agentTabs.launch', { agentId: AGENT, groupId: GROUP, cwd: HOME, prompt: 'Hello again' })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    mate = (r.value as { tabId: string }).tabId
    await expect.poll(() => tuiMessages(log), { timeout: 30_000 }).toContain('Hello again')
    const { termId } = await mateTab()

    await page.getByTestId(`project-${alpha}`).click()
    await hoverClick(page.getByTestId(`group-header-${GROUP}`), page.getByTestId(`group-menu-${GROUP}`))
    await page.getByTestId(`group-delete-${GROUP}`).click()
    await expect(page.getByTestId('confirm-dialog')).toContainText('Files on disk are untouched. Its agent session ends.')
    await shot(page, 'group-delete-confirm')
    await page.getByTestId('confirm-ok').click()

    await expect.poll(async () => (await groupTabs()).length).toBe(0)
    await expect.poll(() => page.evaluate(async (tid) => (await window.pomade.pty.list()).some((t) => t.termId === tid && t.alive), termId!)).toBe(false)
    await expect.poll(() => fs.stat(join(fixture.workspaceRoot, `.pomade/state/${KEY}.json`)).then(() => true, () => false)).toBe(false)
  })
})
