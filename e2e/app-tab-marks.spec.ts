// modules: core, tabs, projects
// T-415 e2e — an app's tab says what an agent's does (docs/HOST-API.md §4 "Own tab", `tabs.update`): its
// backend opens a keyed tab in the background, titles it, marks it unread or quiet and tells its state,
// and nothing comes in front; a notice's click (`openPage`) opens that very tab, or a screen, and the
// dot goes. Each kind of caller's default project; what a restart keeps. And `visible` / `visibility.changed`:
// whether the person can see a frame. An agent's tab — the stand-in of fixtures/claude-tui.mjs — stands
// beside for the look. Set POMADE_TEST_SHOTS=<dir> for screenshots.
//
// State chains within the describe (one app): append, never insert.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp, relaunchApp } from './fixtures/app'
import { seedClaudeTui, tuiMessages } from './fixtures/claude-tui'
import { ownAgentStores } from './fixtures/comments'
import { activeProjectOf, activeTabOf, callIn, connectedFrame, eventsOf, HELLO_DIR, setActiveProject } from './fixtures/hello-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { tabsOf, writePty } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const APP_ID = 'crewish'
const AGENT = 'claude-test'
const KEY = 'session-14'
const WORKSPACE = '__workspace__'

interface KeyedTab {
  id: string
  title: string
  route?: string
  attention?: boolean
  quiet?: boolean
}

test.describe('T-415 app tabs with title, state and unread mark', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let env: Record<string, string>
  let dirs: string[]
  let log: string
  let app: ElectronApplication
  let page: Page
  let host: HostClient
  let alpha: string
  let beta: string
  let session: string

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    ;({ alpha, beta } = fixture.projects)
    const zdotdir = await tempDir('pomade-t415-zdotdir-')
    await fs.writeFile(join(zdotdir, '.zshrc'), `HISTFILE="${zdotdir}/.zsh_history"\nPROMPT="t415> "\n`)
    log = join(fixture.userDataDir, 'claude-tui.log')
    await seedClaudeTui(fixture.workspaceRoot, log, { [AGENT]: {} })
    const appDir = await tempDir('pomade-t415-app-')
    await fs.cp(HELLO_DIR, appDir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    await fs.mkdir(join(appDir, 'backend'))
    // The spec calls with the app's key, as its backend would.
    await fs.writeFile(join(appDir, 'backend', 'main.mjs'), 'setInterval(() => {}, 60_000)\n')
    await fs.writeFile(
      join(appDir, 'manifest.json'),
      JSON.stringify({
        ...manifest,
        id: APP_ID,
        name: 'Crewish',
        shortcuts: [],
        capabilities: ['project.read', 'files.read', 'tabs.open', 'agentTabs.read'],
        backend: { entry: 'backend/main.mjs', mode: 'with-pomade' }
      })
    )
    dirs = [zdotdir, appDir]
    env = { ...ownAgentStores(fixture), ZDOTDIR: zdotdir, POMADE_DEV_APPS: appDir }
    app = await launchApp(fixture, env)
    page = await firstAppWindow(app)
    await started()
    // Alpha shows a document, so opening it reads nothing.
    await setActiveProject(page, alpha)
    await page.evaluate((pid) => window.__pomadeStores.useTabsStore.getState().openDocByPath(pid, 'Projects/alpha/README.md'), alpha)
    await setActiveProject(page, beta)
  })

  test.afterAll(async () => {
    host?.close()
    await app?.close()
    await fixture?.cleanup()
    for (const dir of dirs ?? []) await fs.rm(dir, { recursive: true, force: true })
  })

  async function started(): Promise<void> {
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, APP_ID)
    host = await clientAs(fixture.userDataDir, APP_ID, 'backend')
  }
  const keyed = (projectId: string, key = KEY): Promise<KeyedTab | undefined> =>
    page.evaluate(
      ([pid, k]) => {
        const t = window.__pomadeStores.useTabsStore.getState().tabsFor(pid!).find((x) => x.kind === 'app' && x.key === k) as KeyedTab | undefined
        return t && { id: t.id, title: t.title, route: t.route, attention: t.attention, quiet: t.quiet }
      },
      [projectId, key]
    )
  const dot = (id: string) => page.getByTestId(`tab-attention-${id}`)
  const count = (projectId: string) => page.getByTestId(`project-attention-${projectId}`)
  const frameOf = (tabId: string): Promise<Frame> => connectedFrame(page.getByTestId(`app-pane-${tabId}`).locator('iframe'))
  const visibleIn = async (frame: Frame): Promise<unknown> => ((await callIn(frame, 'host.info')).value as { visible?: unknown }).visible
  const heardVisible = async (frame: Frame): Promise<unknown[]> => (await eventsOf(frame, 'visibility.changed')).map((e) => (e as { visible: unknown }).visible)

  test('the backend opens a tab in the background: neither the tab nor its project comes in front', async () => {
    const before = await activeTabOf(page, alpha)
    await host.tabs.openApp({ key: KEY, projectId: alpha, route: 'session/14', title: 'Theme toggle', kind: 'output', background: true })
    const tab = await keyed(alpha)
    expect(tab).toMatchObject({ title: 'Theme toggle', route: 'session/14' })
    session = tab!.id
    expect(await activeProjectOf(page)).toBe(beta)
    expect(await activeTabOf(page, alpha)).toBe(before)
    // Again, elsewhere: the open tab moves on, still behind.
    await host.tabs.openApp({ key: KEY, projectId: alpha, route: 'session/14b', background: true })
    expect(await keyed(alpha)).toMatchObject({ id: session, route: 'session/14b' })
    expect(await activeProjectOf(page)).toBe(beta)
    expect(await activeTabOf(page, alpha)).toBe(before)
  })

  test('working shows no mark; unread shows the dot and counts in the project; quiet keeps the dot, not the count', async () => {
    await setActiveProject(page, alpha)
    await host.tabs.update({ key: KEY, projectId: alpha, state: 'working', title: 'QuizLab · Theme toggle' })
    const strip = page.getByTestId(`tab-${session}`)
    await expect(strip).toHaveAttribute('data-app-state', 'working')
    await expect(page.getByTestId(`tab-title-${session}`)).toHaveText('QuizLab · Theme toggle')
    await expect(dot(session)).toHaveCount(0)
    await expect(count(alpha)).toHaveCount(0)

    await host.tabs.update({ key: KEY, projectId: alpha, state: 'idle', unread: true })
    await expect(dot(session)).toBeVisible()
    await expect(count(alpha)).toHaveText('1')
    await host.tabs.update({ key: KEY, projectId: alpha, quiet: true })
    await expect(count(alpha)).toHaveCount(0)
    await expect(dot(session)).toBeVisible()
    await host.tabs.update({ key: KEY, projectId: alpha, quiet: false })
    await expect(count(alpha)).toHaveText('1')
    await host.tabs.update({ key: KEY, projectId: alpha, unread: false })
    await expect(dot(session)).toHaveCount(0)
  })

  test("beside an agent's tab, both unread, the two look alike", async () => {
    const { tabId } = await host.agentTabs.launch({ agentId: AGENT, projectId: alpha, prompt: 'Look at the timer', background: true })
    const live = (): Promise<string | undefined> =>
      page.evaluate(
        ([pid, id]) => {
          const s = window.__pomadeStores
          const t = s.useTabsStore.getState().tabsFor(pid!).find((x) => x.id === id)
          return s.useAgentLiveStore.getState().states[(t as { termId?: string } | undefined)?.termId ?? '']
        },
        [alpha, tabId]
      )
    await expect.poll(() => tuiMessages(log), { timeout: 30_000 }).toContain('Look at the timer')
    await expect.poll(live, { timeout: 10_000 }).toBe('idle')
    const termId = (await tabsOf(page, alpha)).find((t) => t.id === tabId)!.termId!
    await writePty(page, termId, '/work\r')
    await expect.poll(live, { timeout: 10_000 }).toBe('working')
    await writePty(page, termId, '/done\r')
    await expect(dot(tabId)).toBeVisible()
    await host.tabs.update({ key: KEY, projectId: alpha, unread: true })
    await expect(dot(session)).toBeVisible()
    await expect(count(alpha)).toHaveText('2')
    // Icon, title, dot, close: the same parts at the same size and place in both tabs.
    const parts = (id: string): Promise<unknown> =>
      page.evaluate((tid) => {
        const el = document.querySelector(`[data-testid="tab-${tid}"]`)!
        const at = el.getBoundingClientRect()
        const mark = el.querySelector(`[data-testid="tab-attention-${tid}"]`)!
        const m = mark.getBoundingClientRect()
        const title = getComputedStyle(el.querySelector(`[data-testid="tab-title-${tid}"]`)!)
        return {
          height: at.height,
          mark: [m.width, m.height, m.top - at.top, getComputedStyle(mark).backgroundColor],
          title: [title.fontSize, title.fontFamily, title.color],
          parts: el.childElementCount
        }
      }, id)
    expect(await parts(session)).toEqual(await parts(tabId))
    await saveShot(SHOTS, page, '01-app-tab-beside-an-agents-tab.png')
    await saveShot(SHOTS, page.getByTestId('tabstrip'), '02-the-strip.png')
    await page.getByTestId(`tab-${tabId}`).click()
    await expect(dot(tabId)).toHaveCount(0)
    await expect(count(alpha)).toHaveText('1')
  })

  test("a notice's click opens that very tab, and the dot goes", async () => {
    const page14 = { tab: { key: KEY, projectId: alpha, route: 'session/14' } }
    await host.notices.post({ title: 'Theme toggle is ready', action: { kind: 'openPage', page: page14 } })
    await page.getByTestId('notice-toast-open').click()
    await expect.poll(() => activeTabOf(page, alpha)).toBe(session)
    expect(await keyed(alpha)).toMatchObject({ id: session, route: 'session/14' })
    await expect(dot(session)).toHaveCount(0)
    await expect(count(alpha)).toHaveCount(0)
    // The tab in front takes no dot.
    await host.tabs.update({ key: KEY, projectId: alpha, unread: true })
    await expect(dot(session)).toHaveCount(0)

    // From another project: the toast shows the Notices panel, the row there brings project and tab in front.
    // The tab active there before is only passed by: it stays unread.
    await host.tabs.openApp({ key: 'other', projectId: alpha, title: 'Other session' })
    const other = (await keyed(alpha, 'other'))!.id
    await setActiveProject(page, beta)
    await host.tabs.update({ key: 'other', projectId: alpha, unread: true })
    await host.tabs.update({ key: KEY, projectId: alpha, unread: true })
    await expect(count(alpha)).toHaveText('2')
    await host.notices.post({ title: 'Theme toggle asks', action: { kind: 'openPage', page: page14 } })
    await page.getByTestId('notice-toast-open').click()
    await page.getByTestId('side-panel-notices').getByText('Theme toggle asks').click()
    await expect.poll(() => activeProjectOf(page)).toBe(alpha)
    await expect.poll(() => activeTabOf(page, alpha)).toBe(session)
    await expect(dot(session)).toHaveCount(0)
    await expect(dot(other)).toBeVisible()
    await expect(count(alpha)).toHaveText('1')
    await page.getByTestId(`tab-${other}`).click()
    await expect(count(alpha)).toHaveCount(0)
  })

  test("a notice's click opens the app's screen; a page that is gone says why", async () => {
    await setActiveProject(page, WORKSPACE)
    await host.notices.post({ title: 'The crew waits', action: { kind: 'openPage', page: { screen: { screen: 'crew', key: 'alpha' } } } })
    await page.getByTestId('notice-toast-open').click()
    await expect(page.getByTestId('screen-host')).toHaveAttribute('data-shown', `${APP_ID}/crew/alpha`)
    await setActiveProject(page, WORKSPACE)
    await expect(page.getByTestId('screen-host')).toHaveAttribute('data-shown', '')
  })

  test("a name the user gave stays, whatever the app sends", async () => {
    await setActiveProject(page, alpha)
    await page.getByTestId(`tab-title-${session}`).dblclick()
    const input = page.getByTestId(`tab-rename-input-${session}`)
    await input.fill('My session')
    await input.press('Enter')
    await host.tabs.update({ key: KEY, projectId: alpha, title: 'QuizLab · done' })
    await host.tabs.openApp({ key: KEY, projectId: alpha, title: 'QuizLab · again', route: 'session/14', background: true })
    await expect(page.getByTestId(`tab-title-${session}`)).toHaveText('My session')
  })

  test('a call that names no project: a tab frame acts in its own, a panel in the active one, a backend and a screen in the Workspace', async () => {
    const own = await frameOf(session)
    await setActiveProject(page, beta)
    expect(await callIn(own, 'tabs.openApp', { key: 'from-tab', background: true })).toEqual({ ok: true, value: {} })
    expect(await keyed(alpha, 'from-tab')).toBeDefined()
    expect(await callIn(own, 'tabs.update', { key: 'from-tab', unread: true })).toEqual({ ok: true, value: {} })
    expect((await keyed(alpha, 'from-tab'))?.attention).toBe(true)
    // Opened in its own project behind this one it is active there, and nobody has seen it.
    expect(await callIn(own, 'tabs.openApp', { key: 'from-tab' })).toEqual({ ok: true, value: {} })
    expect(await activeProjectOf(page)).toBe(beta)
    expect((await keyed(alpha, 'from-tab'))?.attention).toBe(true)
    await setActiveProject(page, alpha)
    await expect.poll(async () => (await keyed(alpha, 'from-tab'))?.attention).toBeUndefined()

    await setActiveProject(page, beta)
    await page.getByTestId(`strip-app-${APP_ID}-panel`).click()
    const panel = await connectedFrame(page.getByTestId(`panel-frame-app-${APP_ID}-panel`))
    expect(await callIn(panel, 'tabs.openApp', { key: 'from-panel', background: true })).toEqual({ ok: true, value: {} })
    expect(await keyed(beta, 'from-panel')).toBeDefined()
    expect(await callIn(panel, 'tabs.update', { key: 'from-panel', title: 'Panel' })).toEqual({ ok: true, value: {} })

    await host.tabs.openApp({ key: 'from-backend', background: true })
    await host.tabs.update({ key: 'from-backend', title: 'Backend' })
    expect((await keyed(WORKSPACE, 'from-backend'))?.title).toBe('Backend')

    await callIn(panel, 'screen.open', { screen: 'crew', key: 'alpha' })
    const screen = await connectedFrame(page.locator(`[data-screen-id="${APP_ID}/crew/alpha"]`).getByTestId(`screen-frame-${APP_ID}`))
    expect(await callIn(screen, 'tabs.update', { key: 'from-backend', title: 'Screen' })).toEqual({ ok: true, value: {} })
    expect((await keyed(WORKSPACE, 'from-backend'))?.title).toBe('Screen')
    expect((await callIn(screen, 'tabs.update', { key: 'from-tab' })).error?.code).toBe('not-found')
    expect((await callIn(screen, 'tabs.update', { key: 'from-tab', projectId: 'gone' })).error?.code).toBe('not-found')
    expect((await callIn(screen, 'tabs.update', { key: 'from-tab', state: 'busy' })).error?.code).toBe('invalid-params')
    await setActiveProject(page, beta)
  })

  test('visible: only while the tab is in front in the active project, no screen over it, the window up', async () => {
    const tab = await frameOf(session)
    expect(await visibleIn(tab)).toBe(false)
    const from = (await heardVisible(tab)).length
    const heard = async (): Promise<unknown[]> => (await heardVisible(tab)).slice(from)

    await setActiveProject(page, alpha)
    await page.getByTestId(`tab-${session}`).click()
    await expect.poll(heard).toEqual([true])
    expect(await visibleIn(tab)).toBe(true)
    // A screen in front of the columns; the screen's own frame is the one seen.
    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: 'alpha' })).toEqual({ ok: true, value: {} })
    await expect.poll(heard).toEqual([true, false])
    const screen = await connectedFrame(page.locator(`[data-screen-id="${APP_ID}/crew/alpha"]`).getByTestId(`screen-frame-${APP_ID}`))
    await expect.poll(() => visibleIn(screen)).toBe(true)
    await setActiveProject(page, alpha)
    await expect.poll(heard).toEqual([true, false, true])
    await expect.poll(() => visibleIn(screen)).toBe(false)

    // The window minimized (its event alone: a test window never moves on the screen).
    const emit = (name: string): Promise<unknown> =>
      app.evaluate(({ BrowserWindow }, event) => BrowserWindow.getAllWindows()[0]!.emit(event as 'minimize'), name)
    await emit('minimize')
    await expect.poll(heard).toEqual([true, false, true, false])
    expect(await visibleIn(tab)).toBe(false)
    await emit('restore')
    await expect.poll(heard).toEqual([true, false, true, false, true])

    await page.getByTestId('tabstrip').getByText('README.md').click()
    await expect.poll(heard).toEqual([true, false, true, false, true, false])
    // A backend has no frame to see.
    expect(await host.info()).not.toHaveProperty('visible')
  })

  test('a restart keeps the dot and quiet, not the state', async () => {
    await host.tabs.update({ key: KEY, projectId: alpha, state: 'needs-you', unread: true, quiet: true })
    await expect(page.getByTestId(`tab-${session}`)).toHaveAttribute('data-app-state', 'needs-you')
    await setActiveProject(page, beta)
    host.close()
    ;({ app, page } = await relaunchApp(app, fixture, env))
    await started()
    await setActiveProject(page, alpha)
    await expect(dot(session)).toBeVisible()
    await expect(page.getByTestId(`tab-${session}`)).not.toHaveAttribute('data-app-state', /./)
    expect(await keyed(alpha)).toMatchObject({ title: 'My session', attention: true, quiet: true })
    await expect(count(alpha)).toHaveCount(0)
    await page.getByTestId(`tab-${session}`).click()
    await expect(dot(session)).toHaveCount(0)
  })
})
