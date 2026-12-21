// modules: browser, tabs, core
// T-374 e2e — visited pages: the address field suggests them by address and title, with the keyboard and
// the mouse, across projects and a restart; what is not kept (pages that failed, sources, passwords, a
// local page's own address). Clear browser data…, from the ⋯ menu and from Settings: signed out, nothing
// stored, nothing suggested, also after an open page is reloaded and after a restart.
// The pages come from local websites. Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp, relaunchApp } from './fixtures/app'
import { addressField, browserTab, goTo, newBrowserTab, runInPage } from './fixtures/browser-pages'
import { saveShot, shotsDir } from './fixtures/shots'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)

test.describe('T-374 visited pages', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let alpha: string
  let beta: string
  let tab: string
  const web = new WebServer()
  /** Asks for a user name and password (HTTP sign-in). */
  let guarded: Server
  let guardedHost: string

  const rows = () => page.getByTestId('browser-suggestion')
  const list = () => page.getByTestId('browser-suggestions')
  const type = async (text: string): Promise<void> => {
    await addressField(page).click()
    await addressField(page).fill(text)
  }
  const key = (name: string): Promise<void> =>
    addressField(page).dispatchEvent('keydown', { key: name, code: name, bubbles: true, cancelable: true })
  const url = async (project = alpha, id = tab): Promise<string | undefined> => (await browserTab(page, project, id))?.url
  const visit = async (address: string, title: string): Promise<void> => {
    await goTo(page, address)
    await expect.poll(() => runInPage(app, page, tab, 'document.title + document.readyState')).toBe(`${title}complete`)
  }
  const inPage = <T,>(script: string): Promise<T> => runInPage<T>(app, page, tab, script)
  const stored = (): Promise<string> => fs.readFile(join(fixture.userDataDir, 'browser-visited.json'), 'utf8').catch(() => '')
  const storedUrls = async (): Promise<string[]> => {
    const text = await stored()
    return text ? (JSON.parse(text) as { pages: { url: string }[] }).pages.map((p) => p.url) : []
  }
  const suggested = (text: string): Promise<{ url: string; title: string }[]> =>
    page.evaluate((t) => window.pomade.browser.suggestPages(t), text)
  const report = (): string => join(fixture.workspaceRoot, 'Projects/alpha/spring yield.html')

  test.beforeAll(async () => {
    await web.start()
    web.extra['/harvest'] = { body: '<!doctype html><title>Harvest diary</title><h1>Harvest</h1>' }
    web.extra['/untitled'] = { body: '<!doctype html><h1>No title</h1>' }
    web.extra['/moved'] = { location: '/harvest' }
    guarded = createServer((req, res) => {
      const known = !!req.headers.authorization
      res.writeHead(known ? 200 : 401, { 'content-type': 'text/html', ...(known ? {} : { 'www-authenticate': 'Basic realm="shed"' }) })
      res.end(`<!doctype html><title>${known ? 'Shed' : 'Locked'}</title>`)
    })
    await new Promise<void>((done) => guarded.listen(0, 'localhost', done))
    guardedHost = `localhost:${(guarded.address() as AddressInfo).port}`
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    beta = fixture.projects.beta
    await fs.writeFile(report(), '<!doctype html><h1 id="costs">Yield</h1>')
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    tab = await newBrowserTab(page, alpha)
  })

  test.afterAll(async () => {
    await app?.close()
    await web.stop()
    await new Promise<void>((done) => {
      guarded.close(() => done())
      guarded.closeAllConnections()
    })
    await fixture?.cleanup()
  })

  test('typing part of an address or a title suggests the page; choosing it opens it', async () => {
    await visit(web.url('/garden'), 'Garden Almanac')
    await visit(web.url('/harvest'), 'Harvest diary')
    await visit(web.url('/beds'), 'Beds')
    await visit(`file://${report()}#costs`, '')

    await type('alman')
    await expect(rows()).toHaveCount(1)
    await expect(rows()).toHaveText(`Garden Almanac${web.url('/garden')}`)
    await type('localhost')
    await expect(rows()).toHaveCount(3)
    await saveShot(SHOTS, page, '01-suggestions')
    // It keeps to the field when the bar changes under it: the file's Rendered button goes.
    await inPage(`setTimeout(() => (location.href = ${JSON.stringify(web.url('/harvest?from=file'))}), 50)`)
    await expect.poll(() => url()).toBe(web.url('/harvest?from=file'))
    const width = async (): Promise<number> => Math.round((await list().boundingBox())!.width)
    const field = async (): Promise<number> =>
      Math.round((await page.locator('label', { has: addressField(page) }).boundingBox())!.width)
    await expect.poll(async () => (await width()) - (await field())).toBe(0)
    await rows().filter({ hasText: 'Garden Almanac' }).click()
    await expect.poll(() => url()).toBe(web.url('/garden'))
    await expect(list()).toHaveCount(0)
    await expect(addressField(page)).toHaveValue(web.url('/garden'))

    // A local file by its path, with a space as it is typed.
    await type('spring yi')
    await expect(rows()).toHaveText(`file://${report()}`)
    await rows().click()
    await expect(addressField(page)).toHaveValue(`file://${report().replace(' ', '%20')}`)
    await expect.poll(async () => (await browserTab(page, alpha, tab))?.kind).toBe('doc')
    await expect.poll(() => inPage('document.readyState')).toBe('complete')
  })

  test('the arrow keys pick, Enter opens the pick or else what was typed, Escape closes the list', async () => {
    await type('localhost')
    await expect(rows()).toHaveCount(4)
    await expect(page.locator('[role=option][aria-selected=true]')).toHaveCount(0)
    const first = (await rows().first().textContent())!
    await key('ArrowUp')
    await expect(rows().last()).toHaveAttribute('aria-selected', 'true')
    await key('ArrowDown')
    await expect(page.locator('[role=option][aria-selected=true]')).toHaveCount(0)
    await key('ArrowDown')
    await expect(rows().first()).toHaveAttribute('aria-selected', 'true')
    await expect(addressField(page)).toHaveValue('localhost')
    await saveShot(SHOTS, page, '02-picked')
    await key('Enter')
    // The tab was on a file, which has no `url`.
    await expect.poll(async () => first.endsWith((await url()) ?? 'nowhere')).toBe(true)
    const at = (await url())!
    await expect(list()).toHaveCount(0)

    // Escape: the list, then the typed text.
    await type('beds')
    await expect(rows()).toHaveCount(1)
    await key('Escape')
    await expect(list()).toHaveCount(0)
    await expect(addressField(page)).toHaveValue('beds')
    await key('Escape')
    await expect(addressField(page)).toHaveValue(at)

    // Nothing picked: the typed address itself, though a longer one is suggested.
    await type(`${web.host}/garden?plot=2`)
    await key('Enter')
    await expect.poll(() => url()).toBe(web.url('/garden?plot=2'))
    await type(`${web.host}/`)
    await expect(rows()).toHaveCount(5)
    await key('Enter')
    await expect.poll(() => url()).toBe(web.url('/'))
    // The list closes with the keyboard gone elsewhere.
    await type('localhost')
    await expect(list()).toBeVisible()
    await page.getByTestId(`project-${beta}`).click()
    await expect(list()).toHaveCount(0)
    await page.getByTestId(`project-${alpha}`).click()
  })

  test('the list stays in the window, a short one too', async () => {
    const inWindow = async (): Promise<void> => {
      const box = (await list().boundingBox())!
      const size = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
      expect(box.x).toBeGreaterThanOrEqual(8)
      expect(box.x + box.width).toBeLessThanOrEqual(size.w - 8 + 0.5)
      expect(box.y + box.height).toBeLessThanOrEqual(size.h - 8 + 0.5)
    }
    for (let i = 0; i < 10; i++) {
      await visit(web.url(`/harvest?week=${i}&note=${'long-'.repeat(40)}`), 'Harvest diary')
    }
    await type('harvest')
    await expect(rows()).toHaveCount(8)
    await inWindow()
    await saveShot(SHOTS, page, '03-long-addresses')
    const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.setMinimumSize(900, 200)
      win.setSize(900, 300)
    })
    await expect.poll(() => page.evaluate(() => innerHeight)).toBeLessThanOrEqual(300)
    await expect(list()).toHaveCount(0)
    // Down opens it again for the typed text.
    await key('ArrowDown')
    await expect(rows()).toHaveCount(8)
    await inWindow()
    await key('ArrowUp')
    await expect(rows().last()).toBeInViewport()
    await saveShot(SHOTS, page, '04-small-window')
    await key('Escape')
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), size)
  })

  test('failed pages, sources, passwords and the address a local page is loaded from are not kept', async () => {
    await goTo(page, web.url('/no-such-page'))
    await expect.poll(() => url()).toBe(web.url('/no-such-page'))
    await goTo(page, 'http://localhost:1/nothing-runs')
    await expect(page.getByTestId('browser-failure').locator('visible=true')).toBeVisible()
    await goTo(page, `view-source:${web.url('/seeds')}`)
    await expect.poll(() => url()).toBe(`view-source:${web.url('/seeds')}`)
    await goTo(page, `file://${fixture.workspaceRoot}/missing.html`)
    await expect(page.getByTestId('browser-failure').locator('visible=true')).toBeVisible()
    await visit(web.url('/untitled'), '')
    await visit(web.url('/moved'), 'Harvest diary')
    await visit(`http://nora:plum-tree@${guardedHost}/shed`, 'Shed')
    await expect.poll(storedUrls).toContain(`http://${guardedHost}/shed`)
    const text = await stored()
    for (const secret of ['no-such-page', 'nothing-runs', 'seeds', 'missing.html', '/moved', 'plum-tree', 'nora', 'local-page', '#costs']) {
      expect(text).not.toContain(secret)
    }
    expect(await suggested('untitled')).toEqual([{ url: web.url('/untitled'), title: '' }])
  })

  test('visits are shared by the projects and survive a restart', async () => {
    await page.getByTestId(`project-${beta}`).click()
    await newBrowserTab(page, beta)
    await type('almanac')
    await expect(rows().first()).toContainText('Garden Almanac')
    await key('Escape')
    ;({ app, page } = await relaunchApp(app, fixture))
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    await expect(addressField(page)).toBeVisible()
    await type('almanac')
    await expect(rows().first()).toContainText('Garden Almanac')
    await key('Escape')
    await key('Escape')
  })

  test('Clear browser data asks first; then the open page is signed out and nothing is suggested', async () => {
    await visit(`http://nora:plum-tree@${guardedHost}/shed`, 'Shed')
    await visit(web.url('/signed-in'), 'Signed in')
    await inPage(`(async () => {
      localStorage.setItem('token', 'nora'); sessionStorage.setItem('token', 'nora')
      await caches.open('beds'); await new Promise((done) => { indexedDB.open('beds').onsuccess = done })
    })()`)
    const kept = (): Promise<unknown> =>
      inPage(`(async () => [document.cookie, localStorage.length, sessionStorage.length, (await caches.keys()).length,
        (await indexedDB.databases()).length])()`)
    expect(await kept()).toEqual(['account=nora', 1, 1, 1, 1])
    await inPage('location.reload()')
    await expect.poll(() => web.cookies['/signed-in']).toBe('account=nora')
    await fs.writeFile(join(fixture.userDataDir, 'browser-permissions.json'), '{}')
    const site = `http://${web.host}`
    await page.evaluate((s) => window.pomade.browser.setSitePermission(s, 'camera', 'allow'), site)

    const open = async (): Promise<void> => {
      await page.getByTestId('browser-more').locator('visible=true').click()
      await saveShot(SHOTS, page, '08-menu')
      await page.getByTestId('browser-clear-data').click()
      await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    }
    await open()
    await expect(page.getByTestId('confirm-dialog')).toBeFocused()
    await saveShot(SHOTS, page, '05-clear')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
    expect(await suggested('almanac')).not.toEqual([])

    await open()
    await page.getByTestId('confirm-ok').click()
    await expect(page.getByText('Browser data cleared')).toBeVisible()
    expect(await suggested('localhost')).toEqual([])
    expect(await stored()).toBe('')
    expect(await page.evaluate((s) => window.pomade.browser.setSitePermission(s, 'location', null), site)).toEqual({})
    expect(await kept()).toEqual(['', 0, 0, 0, 0])

    // The open page still has its title to tell, and loads again: neither is a new visit.
    await inPage(`document.title = 'Signed in again'`)
    const loads = web.loads['/signed-in']
    await page.getByTestId('browser-reload').locator('visible=true').click()
    await expect.poll(() => web.loads['/signed-in']).toBe(loads + 1)
    expect(web.cookies['/signed-in']).toBe('')
    await expectQuiet(async () => {
      expect(await suggested('localhost')).toEqual([])
      expect(await stored()).toBe('')
    }, 1500)
    // The password is asked for again.
    await goTo(page, `http://${guardedHost}/shed`)
    await expect.poll(() => inPage('document.title')).toBe('Locked')
  })

  test('Settings has the same command', async () => {
    await visit(web.url('/garden'), 'Garden Almanac')
    expect(await suggested('almanac')).toHaveLength(1)
    await page.getByTestId('projects-panel-settings').click()
    const button = page.getByTestId('setting-clear-browser-data')
    await button.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await saveShot(SHOTS, page, '06-settings')
    await button.click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await saveShot(SHOTS, page, '07-settings-clear')
    await page.getByTestId('confirm-ok').click()
    await expect.poll(() => suggested('almanac')).toEqual([])
    expect(await stored()).toBe('')
    // Settings stays open under the confirmation.
    await expect(button).toBeVisible()
  })
})
