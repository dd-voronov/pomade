// modules: core, projects
// E-066 / T-433 e2e — Settings ▸ Apps: one line per installed app, folded; what a line unfolds to
// (the icon and its exceptions, what the icon opens, the + menu, the group row), each saved to
// `.pomade/settings.json` `appPlacement` or, for a group row, the group's `hiddenAppRows`; and the
// Enabled switch with its question. The workspace has 30 projects in 11 groups, four levels deep.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { HELLO_DIR } from './fixtures/hello-app'
import { hoverClick } from './fixtures/interactions'
import { readSettingsJson } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)

const GROUPS = [
  { id: 'studio', name: 'Studio', order: 0, icon: '🎨' },
  { id: 'clients', name: 'Clients', order: 0, parentId: 'studio' },
  { id: 'retail', name: 'Retail', order: 0, parentId: 'clients', icon: 'lib:usecase-music' },
  { id: 'archive', name: 'Archive of finished retail work from earlier years', order: 0, parentId: 'retail' },
  { id: 'internal', name: 'Internal', order: 1, parentId: 'studio' },
  { id: 'games', name: 'Games', order: 1, icon: '🎲' },
  { id: 'boards', name: 'Board games', order: 0, parentId: 'games' },
  { id: 'learning', name: 'Learning', order: 2 },
  { id: 'languages', name: 'Languages', order: 0, parentId: 'learning' },
  { id: 'music', name: 'Music', order: 3 },
  { id: 'home', name: 'Home', order: 4 }
]
const IN_GROUP = ['clients', 'retail', 'archive', 'internal', 'games', 'boards', 'learning', 'languages', 'music']

test.describe('T-433 Settings ▸ Apps', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let appsRoot: string
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    appsRoot = await tempDir('pomade-settings-apps-')
    const manifest = JSON.parse(await fs.readFile(join(HELLO_DIR, 'manifest.json'), 'utf8')) as Record<string, unknown>
    const own = async (id: string, patch: Record<string, unknown>): Promise<string> => {
      const dir = join(appsRoot, id)
      await fs.cp(HELLO_DIR, dir, { recursive: true })
      const plain = { shortcuts: undefined, events: undefined, skills: undefined, tabKinds: undefined }
      await fs.writeFile(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, ...plain, id, ...patch }))
      return dir
    }
    const board = [{ id: 'main', title: 'Harbor', icon: 'panel.svg', action: 'both', route: 'board', panelRoute: 'needs-you' }]
    const dirs = [
      await own('hello', { groupRow: { title: 'First mate', screen: 'crew' } }),
      await own('harbor', { name: 'Harbor', strip: board }),
      await own('almanac', { name: 'Almanac', calls: ['harbor'], tabViews: undefined, strip: [{ id: 'main', title: 'Almanac', action: 'tab' }] }),
      await own('courier', { name: 'Courier', calls: ['harbor'], strip: undefined })
    ]
    // An app that cannot run keeps its id only as a stored link.
    const lantern = await own('lantern', { name: 'Lantern', entry: 'missing.html' })
    await fs.writeFile(join(fixture.userDataDir, 'app-links.json'), JSON.stringify({ links: [{ id: 'lantern', target: lantern }] }))

    const configPath = join(fixture.workspaceRoot, '.pomade/workspace.json')
    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as { projects: Record<string, unknown>[] }
    const more = Array.from({ length: 28 }, (_, i) => ({
      id: `p${i + 1}`,
      name: `Project ${i + 1}`,
      rootPath: 'Apps/gamma',
      groupId: i < 27 ? IN_GROUP[i % IN_GROUP.length] : 'retail',
      visibleAgents: ['*'],
      order: i
    }))
    await fs.writeFile(configPath, JSON.stringify({ groups: GROUPS, projects: [...config.projects, ...more], ungroupedOrder: 5 }))

    app = await launchApp(fixture, { POMADE_DEV_APPS: dirs.join(';') })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await openApps()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    if (appsRoot) await fs.rm(appsRoot, { recursive: true, force: true })
  })

  const id = (name: string) => page.getByTestId(name)
  const modal = () => id('settings-modal')
  const picker = () => id('place-picker')
  const box = async (testId: string) => present(await id(testId).boundingBox(), testId)

  async function openApps(): Promise<void> {
    await id('projects-panel-settings').click()
    await id('settings-nav-apps').click()
    await expect(id('settings-apps')).toBeVisible()
  }

  /** Other tab views for Harbor, set where the page reads them. */
  async function giveViews(tabViews: { id: string; title: string; route: string }[]): Promise<void> {
    await page.evaluate((views) => {
      const store = window.__pomadeStores.useAppsStore
      store.setState({ apps: store.getState().apps.map((a) => (a.id === 'harbor' ? { ...a, tabViews: views } : a)) })
    }, tabViews)
  }

  const placementOf = async (appId: string): Promise<unknown> =>
    ((await readSettingsJson(fixture.workspaceRoot)).appPlacement as Record<string, unknown> | undefined)?.[appId]

  async function hiddenRowsOf(groupId: string): Promise<string[] | undefined> {
    const text = await fs.readFile(join(fixture.workspaceRoot, '.pomade/workspace.json'), 'utf8')
    return (JSON.parse(text) as { groups: { id: string; hiddenAppRows?: string[] }[] }).groups.find((g) => g.id === groupId)?.hiddenAppRows
  }

  test('Apps is second in the menu; every app is a folded line with its version and switch', async () => {
    await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button').nth(1)).toHaveText('Apps')
    for (const [appId, name] of [['almanac', 'Almanac'], ['courier', 'Courier'], ['harbor', 'Harbor'], ['hello', 'Hello']]) {
      await expect(id(`settings-app-line-${appId}`)).toHaveText(`${name}0.1.0`)
      await expect(id(`settings-app-line-${appId}`)).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByRole('switch', { name: `${name} enabled` })).toBeChecked()
    }
    await saveShot(SHOTS, modal(), '01-folded')
  })

  test('an app that cannot run says why in its line and does not unfold', async () => {
    await expect(id('settings-app-reason-lantern')).toContainText('missing.html')
    await id('settings-app-line-lantern').click()
    await expect(id('settings-app-body-lantern')).toHaveCount(0)
  })

  test('a line unfolds in place: nothing above it or in it moves', async () => {
    const before = await box('settings-app-line-harbor')
    const knob = await box('settings-app-enabled-harbor')
    const frame = await box('settings-modal')
    await id('settings-app-line-harbor').click()
    await expect(id('settings-app-body-harbor')).toBeVisible()
    expect(await box('settings-app-line-harbor')).toEqual(before)
    expect(await box('settings-app-enabled-harbor')).toEqual(knob)
    expect(await box('settings-modal')).toEqual(frame)
    // Every control ends where the switch ends.
    const right = knob.x + knob.width
    for (const c of ['icon', 'opens', 'tabview', 'plus']) {
      const b = await box(`settings-app-${c}-harbor`)
      expect(b.x + b.width).toBeCloseTo(right, 0)
    }
    await saveShot(SHOTS, modal(), '02-unfolded')
  })

  test('an exception for one project takes two picks, shows as a chip and goes with its ×', async () => {
    await id('settings-app-except-harbor-add').click()
    await expect(picker()).toBeVisible()
    await saveShot(SHOTS, page, '03-picker-groups')
    await id('place-retail').click()
    await expect(id('place-retail')).toHaveText(/^Whole groupand the groups in it/)
    await id('place-p11').hover()
    await expect(id('place-p11')).toBeFocused()
    await saveShot(SHOTS, page, '04-picker-projects')
    await id('place-p2').click()
    await expect(picker()).toHaveCount(0)
    await expect(id('settings-app-except-harbor-p2')).toContainText('Project 2')
    await expect.poll(() => placementOf('harbor')).toEqual({ icon: { projects: { p2: 'hidden' } } })

    await id('settings-app-except-harbor-remove-p2').click()
    await expect(id('settings-app-except-harbor-p2')).toHaveCount(0)
    await expect.poll(() => placementOf('harbor')).toBeUndefined()
  })

  test('the picker by keyboard: arrows, → into a group, ← back, Escape closes it alone', async () => {
    const add = id('settings-app-except-harbor-add')
    await add.focus()
    await page.keyboard.press('Enter')
    await expect(id('place-__workspace__')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(id('place-studio')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    // Studio holds groups and no project of its own.
    await expect(picker().locator('[data-place]')).toHaveCount(1)
    await page.keyboard.press('ArrowLeft')
    await expect(id('place-studio')).toBeFocused()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(picker()).toHaveCount(0)
    await expect(id('settings-app-except-harbor-studio')).toBeVisible()
    await expect(add).toBeFocused()

    // A group inside an excepted one is ticked: it opens, and nothing in it can be picked.
    await page.keyboard.press('Enter')
    await expect(id('place-retail')).toHaveAttribute('data-ticked', 'true')
    await id('place-retail').click()
    await expect(picker().locator('[data-place]:not(:disabled)')).toHaveCount(0)
    await saveShot(SHOTS, page, '05-picker-covered')
    await page.keyboard.press('Escape')
    await expect(picker()).toHaveCount(0)
    await expect(modal()).toBeVisible()
    await expect(add).toBeFocused()
  })

  test('many chips wrap inside their column; another default keeps only what still differs', async () => {
    const pick = async (...places: string[]): Promise<void> => {
      await id('settings-app-except-harbor-add').click()
      for (const p of places) await id(`place-${p}`).click()
      await expect(picker()).toHaveCount(0)
    }
    await pick('__workspace__')
    await pick('none', fixture.projects.alpha)
    for (const p of ['games', 'learning', 'home']) await pick(p, p)
    await pick('music', 'p9')
    await pick('music', 'p18')
    await expect(id('settings-app-except-harbor').locator('[data-kind]')).toHaveText([
      /Workspace/, /Studio/, /Games/, /Learning/, /Project 9/, /Project 18/, /Home/, /Alpha/
    ])
    const chips = await box('settings-app-except-harbor')
    const body = await box('settings-app-body-harbor')
    expect(chips.x + chips.width).toBeLessThanOrEqual(body.x + body.width)
    await saveShot(SHOTS, modal(), '06-many-chips')

    await id('settings-app-icon-harbor').selectOption('hidden')
    await expect(id('settings-app-except-harbor').locator('[data-kind]')).toHaveCount(0)
    await expect.poll(() => placementOf('harbor')).toEqual({ icon: { default: 'hidden' } })
    await pick('games', 'games')
    await expect.poll(() => placementOf('harbor')).toEqual({ icon: { default: 'hidden', groups: { games: 'shown' } } })
  })

  test('what the icon opens, its tab and the + menu', async () => {
    const opens = id('settings-app-opens-harbor')
    const view = id('settings-app-tabview-harbor')
    await expect(opens.locator('option')).toHaveText(['Side panel', 'Tab', 'Side panel + tab'])
    await expect(opens).toHaveValue('both')
    // The manifest's own route is the view Board.
    await expect(view.locator('option')).toHaveText(['Main tab', 'Board', 'Needs you'])
    await expect(view).toHaveValue('board')
    await view.selectOption('needs-you')
    await opens.selectOption('tab')
    await expect(view).toHaveValue('needs-you')
    await expect.poll(() => placementOf('harbor')).toMatchObject({ opens: 'tab', tabView: 'needs-you' })
    // An app that names its default view has it in place of Main tab, stored as no view.
    await giveViews([
      { id: 'needs-you', title: 'Needs you', route: 'needs-you' },
      { id: 'home', title: 'Overview', route: '' }
    ])
    await expect(view.locator('option')).toHaveText(['Needs you', 'Overview'])
    await view.selectOption({ label: 'Overview' })
    await expect.poll(async () => (await placementOf('harbor')) as object).not.toHaveProperty('tabView')
    await opens.selectOption('panel')
    await expect(view).toHaveCount(0)

    await id('settings-app-plus-harbor').click()
    await expect.poll(() => placementOf('harbor')).toMatchObject({ opens: 'panel', inPlusMenu: false })
    await id('settings-app-line-harbor').click()
    await expect(id('settings-app-body-harbor')).toHaveCount(0)
  })

  test('only what an app can do is offered', async () => {
    await id('settings-app-line-almanac').click()
    await expect(id('settings-app-opens-almanac')).toHaveText('Tab')
    await expect(id('settings-app-tabview-almanac')).toHaveCount(0)
    await id('settings-app-line-courier').click()
    await expect(id('settings-app-plus-courier')).toBeVisible()
    await expect(id('settings-app-icon-courier')).toHaveCount(0)
    await saveShot(SHOTS, modal(), '07-tab-only-and-no-icon')
    await id('settings-app-line-almanac').click()
    await id('settings-app-line-courier').click()
  })

  test('the first mate: hidden here or in the menu of the group, both show it at once', async () => {
    await id('settings-app-line-hello').click()
    await expect(id('settings-app-opens-hello')).toHaveValue('')
    await id('settings-app-row-except-hello-add').click()
    await expect(picker().locator('[data-place]')).toHaveText([/Studio/, /Games/, /Learning/, /Music/, /Home/])
    await id('place-games').click()
    await expect(id('settings-app-row-except-hello-games')).toBeVisible()
    await expect(id('group-row-games-hello')).toHaveCount(0)
    await expect(id('group-row-music-hello')).toHaveCount(1)
    await expect.poll(() => hiddenRowsOf('games')).toEqual(['hello'])
    await saveShot(SHOTS, modal(), '08-first-mate')

    await id('modal-close').click()
    await hoverClick(id('group-header-games'), id('group-menu-games'))
    await expect(id('group-row-toggle-games-hello')).toContainText('Show first mate')
    await id('group-row-toggle-games-hello').click()
    await hoverClick(id('group-header-music'), id('group-menu-music'))
    await id('group-row-toggle-music-hello').click()
    await openApps()
    await id('settings-app-line-hello').click()
    await expect(id('settings-app-row-except-hello').locator('[data-kind]')).toHaveText([/Music/])
    await id('settings-app-row-except-hello-remove-music').click()
    await expect(id('group-row-music-hello')).toHaveCount(1)
    await expect.poll(() => hiddenRowsOf('music')).toBeUndefined()
    await id('settings-app-line-hello').click()
  })

  test('disabling asks and names the apps that use it; Cancel changes nothing, enabling asks nothing', async () => {
    const enabled = page.getByRole('switch', { name: 'Harbor enabled' })
    await enabled.click()
    const question = id('confirm-dialog')
    await expect(question).toContainText('Disable Harbor?')
    await expect(question).toContainText('Its data is kept.')
    await expect(question).toContainText('Almanac and Courier use Harbor')
    await saveShot(SHOTS, page, '09-question')
    await question.getByRole('button', { name: 'Cancel' }).click()
    await expect(question).toHaveCount(0)
    await expect(enabled).toBeChecked()
    await expect(enabled).toBeFocused()

    await id('settings-app-line-harbor').click()
    await enabled.click()
    await question.getByRole('button', { name: 'Disable' }).click()
    await expect(enabled).not.toBeChecked()
    await expect(id('settings-app-body-harbor')).toHaveCount(0)
    await id('settings-app-line-harbor').click()
    await expect(id('settings-app-body-harbor')).toHaveCount(0)
    // Disabled is no fault, and what it was set to is not lost.
    await expect(id('settings-app-reason-harbor')).toHaveCount(0)
    await expect(id('settings-app-line-harbor')).toHaveText('Harbor0.1.0')
    await expect(id('settings-app-state-harbor')).toHaveText('Disabled')
    await saveShot(SHOTS, modal(), '10-disabled')

    await enabled.click()
    await expect(question).toHaveCount(0)
    await expect(enabled).toBeChecked()
    await expect(enabled).toBeFocused()
    await expect(id('settings-app-state-harbor')).toHaveText('Enabled')
    await expect(id('settings-app-line-harbor')).toHaveAttribute('aria-expanded', 'false')
    // What was set is still set.
    await id('settings-app-line-harbor').click()
    await expect(id('settings-app-icon-harbor')).toHaveValue('hidden')
  })

  test('the switch is busy until the app has stopped; a change that could not be kept says so', async () => {
    // Main's answer, held back and then refused.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('apps.setDisabled')
      ipcMain.handle('apps.setDisabled', async () => {
        await new Promise((done) => setTimeout(done, 1500))
        throw new Error('The list of disabled apps could not be written')
      })
    })
    const enabled = page.getByRole('switch', { name: 'Courier enabled' })
    await enabled.click()
    await id('confirm-ok').click()
    await expect(id('settings-app-state-courier')).toHaveText('Disabling…')
    await expect(enabled).toHaveAttribute('aria-busy', 'true')
    await expect(enabled).toBeFocused()
    await saveShot(SHOTS, modal(), '11-busy')
    await expect(page.getByText('The list of disabled apps could not be written', { exact: true })).toBeVisible()
    await expect(id('settings-app-state-courier')).toHaveText('Enabled')
    await expect(enabled).toBeChecked()
    await expect(enabled).toHaveAttribute('aria-busy', 'false')
  })
})
