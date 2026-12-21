// modules: browser, tabs, editor, core
// T-369 e2e — pages after a restart: only the tab on screen has a page process; the others keep their
// title, icon and address and load when they are first shown, after a move to another project and after
// Reopen closed tab too. A tab opened in this run, behind the active one, loads at once.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp, relaunchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import { addressField, goTo, newBrowserTab } from './fixtures/browser-pages'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, tabsOf } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const REPORT = 'Projects/alpha/spring-yield.html'

test.describe('T-369 restored pages', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let alpha: string
  let beta: string
  /** Tab ids. */
  let garden: string
  let beds: string
  let seeds: string
  let report: string
  let inBeta: string
  const web = new WebServer()

  /** The processes that run pages, and how many pages there are. */
  const pages = (): Promise<{ pages: number; processes: number }> =>
    app.evaluate(({ webContents }) => {
      const guests = webContents.getAllWebContents().filter((w) => w.getType() === 'webview')
      return { pages: guests.length, processes: new Set(guests.map((w) => w.getOSProcessId())).size }
    })
  const title = async (project: string, id: string): Promise<string | undefined> =>
    (await tabsOf(page, project)).find((t) => t.id === id)?.title
  const open = async (project: string, path: string, name: string): Promise<string> => {
    const id = await newBrowserTab(page, project)
    await goTo(page, web.url(path))
    await expect.poll(() => title(project, id)).toBe(name)
    return id
  }

  test.beforeAll(async () => {
    await web.start()
    web.extra['/plot'] = { body: '<!doctype html><title>Plot</title><link rel="icon" href="/icon.png"><h1>Plot</h1>' }
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    beta = fixture.projects.beta
    await fs.writeFile(join(fixture.workspaceRoot, REPORT), '<!doctype html><title>Yield</title><h1>Yield</h1>')
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${beta}`).click()
    inBeta = await open(beta, '/beds', 'Beds')
    await page.getByTestId(`project-${alpha}`).click()
    garden = await open(alpha, '/garden', 'Garden Almanac')
    await expect(page.getByTestId(`page-icon-${garden}`)).toBeVisible()
    beds = await open(alpha, '/plot', 'Plot')
    await expect(page.getByTestId(`page-icon-${beds}`)).toBeVisible()
    report = await page.evaluate(
      ([p, path]) => window.__pomadeStores.useTabsStore.getState().openDocByPath(p, path) as string,
      [alpha, REPORT]
    )
    seeds = await open(alpha, '/seeds', 'Seeds')
    await expect.poll(async () => (await pages()).pages).toBe(5)
    ;({ app, page } = await relaunchApp(app, fixture))
    await expect(page.getByTestId('app-shell')).toBeVisible()
  })

  test.afterAll(async () => {
    await app?.close()
    await web.stop()
    await fixture?.cleanup()
  })

  test('only the shown tab has a page process; the others keep title and icon', async () => {
    await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', alpha)
    expect(await activeIdOf(page, alpha)).toBe(seeds)
    await expect(page.getByTestId(`browser-page-${seeds}`)).toBeVisible()
    await expect.poll(pages).toEqual({ pages: 1, processes: 1 })
    await expect(page.getByTestId(`page-icon-${garden}`)).toHaveAttribute('src', /^data:image\/png;base64,/)
    await expect(page.getByTestId(`page-icon-${beds}`)).toBeVisible()
    await expect(page.getByTestId(`tab-${garden}`)).toContainText('Garden Almanac')
    await expect(page.getByTestId(`tab-${report}`)).toContainText('spring-yield.html')
    await saveShot(SHOTS, page, '01-restored')
    await expectQuiet(async () => expect(await pages()).toEqual({ pages: 1, processes: 1 }), 1500)
  })

  test('a tab loads when it is first shown, and stays loaded', async () => {
    const loads = web.loads['/garden']
    await page.getByTestId(`tab-${garden}`).click()
    await expect(addressField(page)).toHaveValue(web.url('/garden'))
    await expect.poll(() => web.loads['/garden']).toBe(loads + 1)
    await expect.poll(async () => (await pages()).pages).toBe(2)
    await page.getByTestId(`tab-${seeds}`).click()
    await page.getByTestId(`tab-${garden}`).click()
    await expectQuiet(async () => {
      expect(web.loads['/garden']).toBe(loads + 1)
      expect((await pages()).pages).toBe(2)
    }, 500)
    // A local html file's page too.
    await page.getByTestId(`tab-${report}`).click()
    await expect(page.getByTestId(`browser-page-${report}`)).toBeVisible()
    await expect.poll(async () => (await pages()).pages).toBe(3)
  })

  test('a waiting tab moved to another project still waits, and loads there', async () => {
    const loads = web.loads['/plot']
    await page.evaluate(
      ([from, t, to]) => window.__pomadeStores.useTabsStore.getState().moveTabToProject(from, t, to),
      [alpha, beds, beta]
    )
    await expectQuiet(async () => expect(web.loads['/plot']).toBe(loads), 500)
    await page.getByTestId(`project-${beta}`).click()
    // Beta's own active tab is on screen now, and only that one.
    await expect(page.getByTestId(`browser-page-${inBeta}`)).toBeVisible()
    await expect.poll(async () => (await pages()).pages).toBe(4)
    expect(web.loads['/plot']).toBe(loads)
    await expect(page.getByTestId(`page-icon-${beds}`)).toBeVisible()
    await page.getByTestId(`tab-${beds}`).click()
    await expect.poll(() => web.loads['/plot']).toBe(loads + 1)
    await expect(addressField(page)).toHaveValue(web.url('/plot'))
  })

  test('a waiting tab that is closed comes back with Reopen closed tab on its page', async () => {
    ;({ app, page } = await relaunchApp(app, fixture))
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    await page.getByTestId(`tab-${seeds}`).click()
    await expect(page.getByTestId(`browser-page-${seeds}`)).toBeVisible()
    await expect(page.getByTestId(`browser-page-${garden}`)).toHaveCount(0)
    await page.evaluate(([p, id]) => window.__pomadeStores.useTabsStore.getState().closeTab(p, id), [alpha, garden])
    const loads = web.loads['/garden']
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('menu-reopen-closed-tab')!.click())
    await expect.poll(() => activeIdOf(page, alpha)).toBe(garden)
    await expect.poll(() => web.loads['/garden']).toBe(loads + 1)
    await expect(addressField(page)).toHaveValue(web.url('/garden'))
  })

  test('a tab opened behind the active one in this run loads at once', async () => {
    const before = (await pages()).pages
    const loads = web.loads['/seeds']
    await page.evaluate(
      ([p, url]) =>
        window.__pomadeStores.useTabsStore
          .getState()
          .openTab({ id: 'behind', projectId: p, kind: 'browser', url, title: 'Seeds' }, { background: true }),
      [alpha, web.url('/seeds')]
    )
    await expect.poll(() => web.loads['/seeds']).toBe(loads + 1)
    await expect.poll(async () => (await pages()).pages).toBe(before + 1)
    expect(present(await activeIdOf(page, alpha), 'an active tab')).toBe(garden)
  })
})
