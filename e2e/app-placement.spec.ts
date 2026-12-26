// modules: core, tabs, git
// T-429 e2e — what the icon strip and the + menu show and do, as the user set it. One side panel for all
// projects (`sidePanelAcrossProjects`): a change anywhere — an icon, a reveal, an app's `panel.show`, a notice's
// toast — is the change everywhere, and each project's own choice is back when it is turned off. An app's icon
// hidden in a group (`appPlacement`): only the icon goes. An icon set to open a tab opens the + menu's tab.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { activeTabOf, callIn, connectedFrame, HELLO_DIR, markOf, openHelloFromMenu, routeOf, tabsOf } from './fixtures/hello-app'
import { readSettingsJson, readViewState } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const HELLO_PANEL = 'app-hello-panel'

test.describe('T-429 — the icon strip and the + menu, by the user', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page

  const start = async (): Promise<void> => {
    app = await launchApp(fixture, { POMADE_DEV_APPS: HELLO_DIR })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await expect(page.getByTestId(`strip-${HELLO_PANEL}`)).toBeVisible()
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    // Beta is in a sub-group of Work; Alpha is in no group.
    const configPath = join(fixture.workspaceRoot, '.pomade/workspace.json')
    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as { groups: unknown[]; projects: { id: string; groupId?: string }[] }
    config.groups = [
      { id: 'work', name: 'Work', order: 0 },
      { id: 'clients', name: 'Clients', parentId: 'work', order: 0 }
    ]
    config.projects.find((p) => p.id === fixture.projects.beta)!.groupId = 'clients'
    await fs.writeFile(configPath, JSON.stringify(config))
    await start()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  const go = async (project: 'alpha' | 'beta'): Promise<void> => {
    await page.getByTestId(`project-${fixture.projects[project]}`).click()
    await expect
      .poll(() => page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().activeProjectId))
      .toBe(fixture.projects[project])
  }
  const icon = (key: string) => page.getByTestId(`strip-${key}`)
  const expectPanel = async (key: string): Promise<void> => {
    await expect(page.getByTestId(`side-panel-${key}`)).toBeVisible()
    await expect(page.locator('[data-testid="side-panel"] > :not([hidden])')).toHaveCount(1)
  }
  const setAcross = async (value: string): Promise<void> => {
    await page.getByTestId('projects-panel-settings').click()
    const select = page.getByTestId('setting-side-panel-across-projects')
    await select.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await select.selectOption(value)
    await expect(select).toHaveValue(value)
    await saveShot(SHOTS, page, `settings-${value}.png`)
    await page.getByTestId('modal-close').click()
    await expect(page.getByTestId('settings-modal')).toHaveCount(0)
  }
  const place = (placement: unknown): Promise<void> =>
    page.evaluate((p) => window.__pomadeStores.useAppSettingsStore.getState().setAppPlacement('hello', p), placement)

  test('the same panel in all projects: a change anywhere is the change everywhere; off, each has its own back', async () => {
    await go('beta')
    await icon(HELLO_PANEL).click()
    await expectPanel(HELLO_PANEL)
    await go('alpha')
    await icon('git').click()
    await expectPanel('git')
    await go('beta')
    await expectPanel(HELLO_PANEL)
    await go('alpha')

    await setAcross('same')
    await expectPanel('git')
    await go('beta')
    await expectPanel('git')
    await expect(icon('git')).toHaveAttribute('aria-pressed', 'true')
    await icon('notices').click()
    await go('alpha')
    await expectPanel('notices')

    // The app's own call, and Pomade's reveal in the tree.
    const panel = await connectedFrame(page.getByTestId(`panel-frame-${HELLO_PANEL}`))
    expect(await callIn(panel, 'panel.show')).toEqual({ ok: true, value: {} })
    await expectPanel(HELLO_PANEL)
    await go('beta')
    await expectPanel(HELLO_PANEL)
    expect(await callIn(panel, 'files.reveal', { path: 'Projects/beta/README.md' })).toMatchObject({ ok: true })
    await expectPanel('files')
    await go('alpha')
    await expectPanel('files')

    // A toast of a notice without an action shows Notices; what is shown there is read.
    expect(await callIn(panel, 'notices.post', { title: 'Sync done' })).toMatchObject({ ok: true })
    await page.getByTestId('notice-toast-open').click()
    await expectPanel('notices')
    await expect(page.getByTestId('strip-badge-notices')).toHaveCount(0)
    await go('beta')
    await expectPanel('notices')

    await setAcross('per-project')
    await expectPanel(HELLO_PANEL)
    await go('alpha')
    await expectPanel('git')
  })

  test('the shared panel is kept across a restart', async () => {
    test.slow() // a second app start
    await setAcross('same')
    await icon('notices').click()
    await expect.poll(() => readViewState(fixture.workspaceRoot)).toMatchObject({ sharedSidePanel: 'notices' })
    expect(await readSettingsJson(fixture.workspaceRoot)).toMatchObject({ sidePanelAcrossProjects: 'same' })
    await app.close()
    await start()
    await go('beta')
    await expectPanel('notices')
    await go('alpha')
    await expectPanel('notices')
  })

  test('an icon hidden in a group: gone in its projects, and a shown panel of the app stays, in "same" too', async () => {
    await icon(HELLO_PANEL).click()
    const panel = await connectedFrame(page.getByTestId(`panel-frame-${HELLO_PANEL}`))
    const mark = await markOf(panel)
    await place({ icon: { groups: { work: 'hidden' } } })
    await expect(icon(HELLO_PANEL)).toHaveAttribute('aria-pressed', 'true')
    await go('beta')
    await expect(icon(HELLO_PANEL)).toHaveCount(0)
    await expect(icon('app-hello-tab')).toHaveCount(0)
    await expectPanel(HELLO_PANEL)
    await expect(page.locator('[data-testid="icon-strip"] [aria-pressed="true"]')).toHaveCount(0)
    expect(await markOf(panel)).toBe(mark)
    await saveShot(SHOTS, page, 'icon-hidden-panel-stays.png')

    // Its calls work with no icon; another panel chosen there leaves it no way back but the app's own.
    await icon('files').click()
    await expectPanel('files')
    expect(await callIn(panel, 'panel.show')).toEqual({ ok: true, value: {} })
    await expectPanel(HELLO_PANEL)

    // The project's own entry wins over its group's.
    await place({ icon: { groups: { work: 'hidden' }, projects: { [fixture.projects.beta]: 'shown' } } })
    await expect(icon(HELLO_PANEL)).toHaveAttribute('aria-pressed', 'true')
    await place({})
    await setAcross('per-project')
  })

  test('set to open a tab, the icon opens the + menu\'s tab, and its shown panel gives way to Files', async () => {
    await go('alpha')
    await icon(HELLO_PANEL).click()
    await expectPanel(HELLO_PANEL)
    const panel = await connectedFrame(page.getByTestId(`panel-frame-${HELLO_PANEL}`))
    await place({ opens: 'tab' })
    await expectPanel('files')
    await expect(icon(HELLO_PANEL)).toHaveAttribute('data-action', 'tab')
    await icon(HELLO_PANEL).hover()
    await expect(page.getByTestId(`strip-tip-${HELLO_PANEL}`)).toContainText('Opens in a tab')

    await icon(HELLO_PANEL).click()
    const appTabs = async () => (await tabsOf(page, fixture.projects.alpha)).filter((t) => t.kind === 'app')
    await expect.poll(async () => (await appTabs()).length).toBe(1)
    const [tab] = await appTabs()
    // The app's default view, not the icon's own route ("panel").
    expect(tab.icon).toBeUndefined()
    expect(tab.route).toBeUndefined()
    expect(await routeOf(await connectedFrame(page.getByTestId(`app-pane-${tab.id}`).locator('iframe')))).toBe('')
    await openHelloFromMenu(page)
    // A route that is an icon's own goes to the same tab too.
    expect(await callIn(panel, 'tabs.openApp', { route: 'board' })).toEqual({ ok: true, value: {} })
    await icon('app-hello-both').click()
    expect((await appTabs()).map((t) => t.id)).toEqual([tab.id])
    expect(await activeTabOf(page, fixture.projects.alpha)).toBe(tab.id)
    await expectPanel('files')

    // There is no panel to show now: the call is refused and changes nothing.
    expect((await callIn(panel, 'panel.show')).error?.code).toBe('not-found')
    await expectPanel('files')

    // With a view chosen, the click takes the tab there — unless it is inside it already.
    await page.evaluate(() => {
      const apps = window.__pomadeStores.useAppsStore
      apps.setState({
        apps: apps.getState().apps.map((a) => ({ ...a, tabViews: [{ id: 'roadmap', title: 'Roadmap', route: 'roadmap' }] }))
      })
    })
    await place({ opens: 'tab', tabView: 'roadmap' })
    const frame = await connectedFrame(page.getByTestId(`app-pane-${tab.id}`).locator('iframe'))
    await icon(HELLO_PANEL).click()
    await expect.poll(() => routeOf(frame)).toBe('roadmap')
    expect(await callIn(panel, 'tabs.openApp', { route: 'roadmap/T-001' })).toEqual({ ok: true, value: {} })
    await expect.poll(() => routeOf(frame)).toBe('roadmap/T-001')
    await icon(HELLO_PANEL).click()
    expect((await appTabs())[0].route).toBe('roadmap/T-001')

    // "Side panel + tab": both at once.
    await place({ opens: 'both' })
    await icon('files').click()
    await icon(HELLO_PANEL).click()
    await expectPanel(HELLO_PANEL)
    expect((await appTabs()).map((t) => t.id)).toEqual([tab.id])
    await place({})
  })

  test('an app taken out of the + menu is not in it', async () => {
    await place({ inPlusMenu: false })
    await page.getByTestId('tab-add').click()
    await expect(page.getByTestId('tab-add-browser')).toBeVisible()
    await expect(page.getByTestId('tab-add-app-hello')).toHaveCount(0)
    await saveShot(SHOTS, page, 'plus-menu-without-app.png')
    await page.keyboard.press('Escape')
    await expect.poll(() => readSettingsJson(fixture.workspaceRoot)).toMatchObject({ appPlacement: { hello: { inPlusMenu: false } } })
    await place({})
    await page.getByTestId('tab-add').click()
    await expect(page.getByTestId('tab-add-app-hello')).toBeVisible()
    await page.keyboard.press('Escape')
  })
})
