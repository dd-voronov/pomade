// modules: core, projects, git
// T-449 e2e — the Workspace row and the apps' rows under it (docs/HOST-API.md §1 `workspaceRow`, §4
// `workspaceRow`). Without such an app the row is one line, or two while the workspace's repository has
// something to commit or push. A copy of the hello fixture declares a `workspaceRow` ("First Mate", its
// `board` screen) and a `groupRow`: its line opens the screen without a key, takes a number, is folded
// away by a click on the icon (a dot stands for its number) and is hidden and shown from the right-click
// menu; the app reads that and hears it change. The rail has the same. `screen.open` with the key of a
// top-level group unfolds the group and scrolls the app's row in it into view.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { launchAppPage } from './fixtures/app'
import { present } from './fixtures/assert'
import { configRepo, git } from './fixtures/git-repos'
import { callIn, connectedFrame, eventsOf, HELLO_DIR, openHelloFromMenu } from './fixtures/hello-app'
import { readSettingsJson, setTheme } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const FIRST = 'firstGroup1'
const LAST = 'lastGroup2'

test.describe('T-449 the Workspace row and an app row under it', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let appDir: string
  let app: ElectronApplication
  let page: Page
  let tab: Frame

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    appDir = await tempDir('pomade-hello-workspace-row-')
    await fs.cp(HELLO_DIR, appDir, { recursive: true })
    const manifestPath = join(appDir, 'manifest.json')
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as { events: { publish: string[]; subscribe: string[] } }
    await fs.writeFile(
      manifestPath,
      JSON.stringify({
        ...manifest,
        groupRow: { title: 'Group Leader', screen: 'crew' },
        workspaceRow: { title: 'First Mate', icon: 'board.svg', screen: 'board' },
        // A command is what lets an app connect over the socket.
        commands: [{ name: 'hello-count', entry: 'count.mjs' }],
        events: { ...manifest.events, subscribe: [...manifest.events.subscribe, 'workspaceRow.changed'] }
      })
    )
    await fs.writeFile(join(appDir, 'count.mjs'), '')
    const configPath = join(fixture.workspaceRoot, '.pomade/workspace.json')
    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as { projects: Record<string, unknown>[] }
    await fs.writeFile(
      configPath,
      JSON.stringify({
        groups: [
          { id: FIRST, name: 'Bakery', order: 0 },
          { id: LAST, name: 'Garden', order: 1 }
        ],
        projects: [
          { ...config.projects[0], groupId: FIRST },
          { ...config.projects[1], groupId: LAST }
        ]
      })
    )
    ;({ app, page } = await launchAppPage(fixture))
    await expect(page.getByTestId('app-shell')).toBeVisible()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (appDir) await fs.rm(appDir, { recursive: true, force: true })
  })

  const row = () => page.getByTestId('project-__workspace__')
  const icon = () => page.getByTestId('workspace-icon-button')
  const gitLine = () => page.getByTestId('project-git-__workspace__')
  const line = () => page.getByTestId('workspace-app-hello')
  const number = () => page.getByTestId('workspace-app-count-hello')
  const dot = () => page.getByTestId('workspace-dot')
  const alpha = () => page.getByTestId(`project-${fixture.projects.alpha}`)
  const screenHost = () => page.getByTestId('screen-host')
  const box = async (testId: string) => present(await page.getByTestId(testId).boundingBox(), testId)

  async function launchWithApp(): Promise<void> {
    await app.close()
    ;({ app, page } = await launchAppPage(fixture, { POMADE_DEV_APPS: appDir }))
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(row()).toBeVisible()
  }

  /** The frame of Alpha's Hello tab, which a restart brings back. */
  async function connectTab(): Promise<void> {
    await alpha().click()
    tab = await connectedFrame(page.getByTestId('app-frame-hello'))
  }

  /** The app's screen in front, by its frame id. */
  const screenFrame = (id: string): Promise<Frame> =>
    connectedFrame(page.locator(`[data-screen-id="${id}"]`).getByTestId('screen-frame-hello'))

  async function pickInMenu(testId: string, label: string): Promise<void> {
    await row().click({ button: 'right' })
    await expect(page.getByTestId(testId)).toContainText(label)
    await page.getByTestId(testId).click()
    await expect(page.getByTestId('workspace-context-menu')).toHaveCount(0)
  }

  /** The panel in both kinds of theme, the pointer away from it. */
  async function shots(name: string, height = 420): Promise<void> {
    if (!SHOTS) return
    await page.mouse.move(700, 5)
    for (const [theme, kind] of [['neon-club', 'dark'], ['paper', 'light']] as const) {
      await setTheme(page, theme)
      await saveShot(SHOTS, page, `${name}-${kind}.png`, { clip: { x: 0, y: 0, width: 420, height } })
    }
  }

  test('without such an app the row is one line, and the icon opens Workspace like the rest of it', async () => {
    await expect(row()).toHaveText(/Workspace$/)
    await expect(gitLine()).toHaveCount(0)
    await alpha().click()
    await expect(row()).toHaveAttribute('data-active', 'false')
    await expect(icon()).toHaveAttribute('aria-label', 'Open Workspace')
    await icon().click()
    await expect(row()).toHaveAttribute('data-active', 'true')
    await expect(page.getByTestId('workspace-icon-modal')).toHaveCount(0)
    await shots('01-one-line')
    // The menu offers the icon alone: Workspace cannot be hidden.
    await row().click({ button: 'right' })
    await expect(page.getByTestId('workspace-context-menu').getByRole('menuitem')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('workspace-context-menu')).toHaveCount(0)
  })

  test('with something to commit it is two lines; with the app three, tight under each other', async () => {
    const root = fixture.workspaceRoot
    await fs.writeFile(join(root, '.gitignore'), '.pomade/\nProjects/\nApps/\n')
    git(root, 'init', '-q', '-b', 'main')
    configRepo(root)
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'v1')
    await fs.appendFile(join(root, 'welcome.md'), 'changed\n')
    await app.close()
    ;({ app, page } = await launchAppPage(fixture))
    await expect(gitLine()).toBeVisible()
    await expect(line()).toHaveCount(0)
    await shots('02-two-lines')

    await launchWithApp()
    await alpha().click()
    await openHelloFromMenu(page)
    await connectTab()
    await expect(gitLine()).toBeVisible()
    await expect(line()).toHaveText('First Mate')
    const [name, numbers, mate, all, first] = [
      await box('workspace-name'),
      await box('project-git-__workspace__'),
      await box('workspace-app-hello'),
      await box('project-__workspace__'),
      await box(`group-header-${FIRST}`)
    ]
    expect(numbers.x).toBe(name.x)
    expect(numbers.y).toBe(name.y + name.height)
    expect(mate.y).toBe(numbers.y + numbers.height)
    expect(mate.x).toBe(name.x - 5)
    expect(mate.y + mate.height).toBeLessThanOrEqual(all.y + all.height)
    expect(first.y).toBeGreaterThan(all.y + all.height)
  })

  test('workspaceRow.setCount, from a frame and over the socket, puts the number right after the title', async () => {
    expect(await callIn(tab, 'workspaceRow.setCount', { count: 3 })).toEqual({ ok: true, value: {} })
    await expect(number()).toHaveText('3')
    const title = present(await line().getByText('First Mate').boundingBox(), 'title')
    const bubble = await box('workspace-app-count-hello')
    expect(bubble.x - (title.x + title.width)).toBeGreaterThanOrEqual(0)
    expect(bubble.x - (title.x + title.width)).toBeLessThan(10)
    const host = await clientAs(fixture.userDataDir, 'hello')
    await host.workspaceRow.setCount({ count: 2 })
    await expect(number()).toHaveText('2')
    host.close()
    expect(await callIn(tab, 'workspaceRow.setCount', { count: -1 })).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    await expect(number()).toHaveText('2')

    // Unread tabs of Workspace stand at the right edge, centered on the three lines.
    await page.evaluate(() => {
      const tabs = window.__pomadeStores.useTabsStore.getState()
      tabs.openTab({ id: 'ws-unread', projectId: '__workspace__', kind: 'doc', title: 'todo.txt', path: 'todo.txt', mode: 'raw', dirty: false })
      tabs.updateTab('__workspace__', 'ws-unread', { attention: true })
    })
    await expect(page.getByTestId('project-attention-__workspace__')).toHaveText('1')
    const [unread, all] = [await box('project-attention-__workspace__'), await box('project-__workspace__')]
    expect(Math.abs(unread.y + unread.height / 2 - (all.y + all.height / 2))).toBeLessThanOrEqual(1)
    expect(all.x + all.width - (unread.x + unread.width)).toBeLessThanOrEqual(8)
    await shots('03-three-lines')
  })

  test('a click on the line opens the screen without a key; the line is active while it is in front', async () => {
    await expect(line()).toHaveAttribute('data-active', 'false')
    await line().click()
    await expect(screenHost()).toHaveAttribute('data-shown', 'hello/board/')
    await expect(line()).toHaveAttribute('data-active', 'true')
    await expect(row()).toHaveAttribute('data-active', 'false')
    const screen = await screenFrame('hello/board/')
    const welcome = await screen.evaluate(() => window.__hello.welcome)
    expect(welcome).toMatchObject({ surface: 'screen', screen: 'board' })
    expect(welcome).not.toHaveProperty('key')
    await shots('04-screen-in-front')
    // The name beside it opens Workspace.
    await page.getByTestId('workspace-name').click()
    await expect(screenHost()).toHaveAttribute('data-shown', '')
    await expect(line()).toHaveAttribute('data-active', 'false')
    await expect(row()).toHaveAttribute('data-active', 'true')
  })

  test('the icon folds the lines away and brings them back; folded, a dot stands for the number', async () => {
    await alpha().click()
    await expect(icon()).toHaveAttribute('aria-expanded', 'true')
    await expect(dot()).toHaveCount(0)
    await icon().click()
    await expect(line()).toHaveCount(0)
    await expect(gitLine()).toHaveCount(0)
    await expect(icon()).toHaveAttribute('aria-expanded', 'false')
    await expect(row()).toHaveAttribute('data-active', 'false')
    await expect(dot()).toBeVisible()
    await expect(icon()).toHaveAttribute('aria-label', 'Unfold Workspace, First Mate, 2 awaiting attention')
    await shots('05-folded-dot')

    expect(await callIn(tab, 'workspaceRow.setCount', { count: 0 })).toEqual({ ok: true, value: {} })
    await expect(dot()).toHaveCount(0)
    expect(await callIn(tab, 'workspaceRow.setCount', { count: 2 })).toEqual({ ok: true, value: {} })
    await expect(dot()).toBeVisible()

    // The screen in front with its line folded away: the row looks active for it.
    await icon().click()
    await line().click()
    await icon().click()
    await expect(line()).toHaveCount(0)
    await expect(row()).toHaveAttribute('data-active', 'true')
    await alpha().click()
    await expect(row()).toHaveAttribute('data-active', 'false')
  })

  test('folded survives a restart', async () => {
    await launchWithApp()
    await expect(icon()).toHaveAttribute('aria-expanded', 'false')
    await expect(gitLine()).toHaveCount(0)
    await expect(line()).toHaveCount(0)
    await icon().click()
    await expect(gitLine()).toBeVisible()
    await expect(line()).toBeVisible()
    await connectTab()
    expect(await callIn(tab, 'workspaceRow.setCount', { count: 2 })).toEqual({ ok: true, value: {} })
  })

  test('the menu hides the line completely and shows it again; the app reads it and hears it change', async () => {
    expect(await callIn(tab, 'events.subscribe', { name: 'workspaceRow.changed' })).toMatchObject({ ok: true })
    expect(await callIn(tab, 'workspaceRow.get')).toEqual({ ok: true, value: { hidden: false } })
    await row().click({ button: 'right' })
    await expect(page.getByTestId('workspace-context-menu').getByRole('menuitem')).toHaveText([/Change icon$/, /Hide First Mate completely$/])
    await saveShot(SHOTS, page, '06-menu.png', { clip: { x: 0, y: 0, width: 420, height: 420 } })
    await page.keyboard.press('Escape')

    await pickInMenu('workspace-app-toggle-hello', 'Hide First Mate completely')
    await expect(line()).toHaveCount(0)
    await expect(gitLine()).toBeVisible()
    await expect.poll(() => eventsOf(tab, 'workspaceRow.changed')).toEqual([{ hidden: true }])
    expect(await callIn(tab, 'workspaceRow.get')).toEqual({ ok: true, value: { hidden: true } })
    await expect.poll(async () => (await readSettingsJson(fixture.workspaceRoot)).appPlacement).toEqual({ hello: { workspaceRow: 'hidden' } })
    await shots('07-hidden')
    // Hidden, its number shows nowhere, folded or not.
    await icon().click()
    await expect(gitLine()).toHaveCount(0)
    await expect(dot()).toHaveCount(0)
    await icon().click()
  })

  test('hidden, and shown again, survive a restart', async () => {
    await launchWithApp()
    await expect(gitLine()).toBeVisible()
    await expect(line()).toHaveCount(0)
    await connectTab()
    expect(await callIn(tab, 'workspaceRow.get')).toEqual({ ok: true, value: { hidden: true } })
    await pickInMenu('workspace-app-toggle-hello', 'Show First Mate')
    await expect(line()).toBeVisible()
    await expect.poll(async () => (await readSettingsJson(fixture.workspaceRoot)).appPlacement).toEqual({})
    await launchWithApp()
    await expect(line()).toBeVisible()
    await connectTab()
    expect(await callIn(tab, 'workspaceRow.get')).toEqual({ ok: true, value: { hidden: false } })
    expect(await callIn(tab, 'workspaceRow.setCount', { count: 2 })).toEqual({ ok: true, value: {} })
  })

  test('the narrow panel has the launcher with its number, and the same menu', async () => {
    await page.getByTestId('projects-panel-collapse').click()
    const launcher = page.getByTestId('rail-workspace-app-hello')
    await expect(launcher).toHaveAttribute('aria-label', 'First Mate, 2 awaiting attention')
    await expect(page.getByTestId('rail-workspace-app-count-hello')).toHaveText('2')
    await shots('08-narrow')
    await launcher.click()
    await expect(screenHost()).toHaveAttribute('data-shown', 'hello/board/')
    await expect(launcher).toHaveAttribute('data-active', 'true')
    // An app's group row is on the rail only while its screen is in front.
    const leader = page.getByTestId(`rail-row-${LAST}-hello`)
    await expect(leader).toHaveCount(0)
    expect(await callIn(await screenFrame('hello/board/'), 'screen.open', { screen: 'crew', key: LAST })).toEqual({ ok: true, value: {} })
    await expect(leader).toHaveAttribute('data-active', 'true')
    await expect(launcher).toHaveAttribute('data-active', 'false')
    await shots('09-narrow-group')

    await launcher.click({ button: 'right' })
    await page.getByTestId('workspace-app-toggle-hello').click()
    await expect(launcher).toHaveCount(0)
    await page.getByTestId('rail-project-__workspace__').click({ button: 'right' })
    await page.getByTestId('workspace-app-toggle-hello').click()
    await expect(launcher).toBeVisible()
    await page.getByTestId(`rail-project-${fixture.projects.alpha}`).click()
    await expect(leader).toHaveCount(0)
    await page.getByTestId('projects-panel-expand').click()
    await expect(line()).toBeVisible()
  })

  test("screen.open with a group's key unfolds the group and scrolls the app's row in it into view", async () => {
    // Enough projects in the first group that the last one is below the panel's edge.
    await page.evaluate(({ groupId, last }) => {
      const ws = window.__pomadeStores.useWorkspaceStore.getState()
      for (let i = 0; i < 40; i++) ws.addProject({ id: `loaf-${i}`, name: `Loaf ${i}`, rootPath: 'Projects/alpha', groupId, visibleAgents: ['*'], order: i + 1 })
      window.__pomadeStores.useWorkspaceUiStore.getState().toggleGroupCollapsed(last)
    }, { groupId: FIRST, last: LAST })
    const leader = page.getByTestId(`group-row-${LAST}-hello`)
    await expect(leader).toHaveCount(0)
    await expect(page.getByTestId(`group-header-${LAST}`)).not.toBeInViewport()
    // A key that names no group moves nothing.
    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: 'card-7' })).toEqual({ ok: true, value: {} })
    await expect(screenHost()).toHaveAttribute('data-shown', 'hello/crew/card-7')
    await expect(page.getByTestId(`group-header-${LAST}`)).not.toBeInViewport()

    expect(await callIn(await screenFrame('hello/crew/card-7'), 'screen.open', { screen: 'crew', key: LAST })).toEqual({ ok: true, value: {} })
    await expect(leader).toHaveAttribute('data-active', 'true')
    await expect(leader).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId(`group-header-${LAST}`)).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId(`group-collapse-${LAST}`)).toHaveAttribute('aria-expanded', 'true')
    await shots('10-group-revealed', 860)
  })
})
