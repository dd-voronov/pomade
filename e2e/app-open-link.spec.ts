// modules: core, browser, tabs
// T-394 e2e — `tabs.openLink` (docs/HOST-API.md §4 "tabs.open"): an app's web link opens as a link in
// Pomade's own views does. With "Web links open in" on Pomade it opens a browser tab right of the active
// tab and the page loads; flipped in Settings to Default browser it goes to the default browser
// (`__pomadeOpenedUrls`) and Pomade opens no tab; a `file:`, `javascript:` or other non-web address is
// `invalid-params` and opens nothing; the target project follows the tabs.open rules. The pages come from
// a local website. LIGHT partition: no terminal panes.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { present } from './fixtures/assert'
import type { CallResult } from './fixtures/globals'
import { HELLO_DIR } from './fixtures/hello-app'
import { readSettingsJson } from './fixtures/settings'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, tabsOf, type TabSnap } from './fixtures/stores'
import { tempDir } from './fixtures/temp'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const APP_ID = 'hello-links'

test.describe('T-394 tabs.openLink', () => {
  test.describe.configure({ mode: 'serial' })
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let frame: Frame
  let appDir: string
  let alpha: string
  let beta: string
  const web = new WebServer()

  const openLink = (params: unknown): Promise<CallResult> =>
    frame.evaluate((p) => window.__hello.call('tabs.openLink', p), params)
  const outside = (): Promise<string[]> => app.evaluate(() => (globalThis.__pomadeOpenedUrls ?? []) as string[])
  const browserTabs = async (projectId: string): Promise<TabSnap[]> =>
    (await tabsOf(page, projectId)).filter((t) => t.kind === 'browser')
  const activeProject = (): Promise<string> =>
    page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().activeProjectId)
  const appTabId = async (): Promise<string> =>
    present((await tabsOf(page, alpha)).find((t) => t.kind === 'app'), 'the app tab').id
  const showAppTab = async (): Promise<void> => {
    const id = await appTabId()
    await page.evaluate(([p, t]) => window.__pomadeStores.useTabsStore.getState().setActive(p, t), [alpha, id])
  }
  const closeBrowserTabs = (projectId: string): Promise<void> =>
    page.evaluate((p) => {
      const s = window.__pomadeStores.useTabsStore.getState()
      for (const t of s.tabsFor(p).filter((x) => x.kind === 'browser')) s.closeTab(p, t.id)
    }, projectId)
  const setPlaceInSettings = async (place: 'pomade' | 'default-browser'): Promise<void> => {
    await page.getByTestId('projects-panel-settings').click()
    await page.getByTestId('settings-nav-browser').click()
    const setting = page.getByTestId('setting-web-links-open-in')
    await setting.selectOption(place)
    await expect.poll(async () => (await readSettingsJson(fixture.workspaceRoot))['webLinksOpenIn']).toBe(place)
    await page.getByTestId('modal-close').click()
  }

  test.beforeAll(async () => {
    await web.start()
    fixture = await createFixtureWorkspace()
    ;({ alpha, beta } = fixture.projects)
    appDir = await tempDir('pomade-hello-links-')
    await fs.cp(HELLO_DIR, appDir, { recursive: true })
    const manifest = JSON.parse(await fs.readFile(join(appDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    await fs.writeFile(join(appDir, 'manifest.json'), JSON.stringify({ ...manifest, id: APP_ID, capabilities: ['tabs.open'] }))
    app = await launchApp(fixture, { POMADE_DEV_APPS: appDir })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    await page.getByTestId('tab-add').click()
    await page.getByTestId(`tab-add-app-${APP_ID}`).click()
    const prefix = `pomade-app://${APP_ID}/`
    await expect.poll(() => page.frames().some((f) => f.url().startsWith(prefix))).toBe(true)
    frame = present(
      page.frames().find((f) => f.url().startsWith(prefix)),
      'the app frame'
    )
    await expect.poll(() => frame.evaluate(() => window.__hello?.status ?? 'loading')).toBe('connected')
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
    await web.stop()
    if (appDir) await fs.rm(appDir, { recursive: true, force: true })
  })

  test('on Pomade the link opens in a browser tab right of the app tab, and the page loads', async () => {
    const url = web.url('/beds')
    const from = await appTabId()
    expect(await activeIdOf(page, alpha)).toBe(from)
    expect(await openLink({ url })).toMatchObject({ ok: true, value: {} })
    await expect.poll(async () => (await browserTabs(alpha)).length).toBe(1)
    const tabs = await tabsOf(page, alpha)
    const opened = present(tabs.find((t) => t.kind === 'browser'), 'the browser tab')
    expect(opened).toMatchObject({ url })
    expect(tabs.indexOf(opened)).toBe(tabs.findIndex((t) => t.id === from) + 1)
    expect(await activeIdOf(page, alpha)).toBe(opened.id)
    await expect.poll(() => web.loads['/beds'] ?? 0).toBe(1)
    await expect(page.getByTestId(`tab-${opened.id}`)).toContainText('Beds')
    await saveShot(SHOTS, page, '01-link-in-browser-tab')
    await expectQuiet(async () => {
      expect(await outside()).toEqual([])
      expect(await browserTabs(alpha)).toHaveLength(1)
    }, 300)
    await closeBrowserTabs(alpha)
    await showAppTab()
  })

  test('flipped to Default browser in Settings, the link goes to the default browser and Pomade opens no tab', async () => {
    await setPlaceInSettings('default-browser')
    const url = web.url('/seeds')
    const before = await tabsOf(page, alpha)
    expect(await openLink({ url })).toMatchObject({ ok: true, value: {} })
    await expect.poll(outside).toEqual([url])
    await expectQuiet(async () => {
      expect(await outside()).toEqual([url])
      expect(await tabsOf(page, alpha)).toEqual(before)
      expect(await activeProject()).toBe(alpha)
    }, 300)
    expect(web.loads['/seeds'] ?? 0).toBe(0)
    await setPlaceInSettings('pomade')
  })

  test('a file:, javascript: or other non-web address is invalid-params and opens nothing', async () => {
    const before = await tabsOf(page, alpha)
    for (const url of [
      `file://${join(fixture.workspaceRoot, 'Projects/alpha/README.md')}`,
      'javascript:alert(1)',
      'mailto:user@example.com',
      'data:text/html,<h1>x</h1>',
      'Projects/alpha/README.md',
      ''
    ]) {
      const r = await openLink({ url })
      expect(r.error?.code, url).toBe('invalid-params')
    }
    expect((await openLink({})).error?.code).toBe('invalid-params')
    expect((await openLink({ url: web.url('/beds'), projectId: 'ghost' })).error?.code).toBe('not-found')
    await expectQuiet(async () => {
      expect(await outside()).toEqual([web.url('/seeds')])
      expect(await tabsOf(page, alpha)).toEqual(before)
    }, 300)
  })

  test('the project: a named one gets the tab and comes to the front; unnamed, a hidden tab frame opens it in its own project', async () => {
    expect(await openLink({ url: web.url('/garden'), projectId: beta })).toMatchObject({ ok: true })
    await expect.poll(async () => (await browserTabs(beta)).map((t) => t.url)).toEqual([web.url('/garden')])
    expect(await activeProject()).toBe(beta)
    expect(await browserTabs(alpha)).toEqual([])

    expect(await openLink({ url: web.url('/beds') })).toMatchObject({ ok: true })
    await expect.poll(async () => (await browserTabs(alpha)).map((t) => t.url)).toEqual([web.url('/beds')])
    await expectQuiet(async () => {
      expect(await activeProject()).toBe(beta)
      expect((await browserTabs(beta)).map((t) => t.url)).toEqual([web.url('/garden')])
    }, 300)
  })
})
