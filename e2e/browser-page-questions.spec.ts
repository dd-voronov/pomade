// modules: browser, tabs, core
// T-372 e2e — what a page asks: the camera, microphone and notifications once per site, remembered over
// a restart and taken back in Site permissions; a page's messages (alert, confirm, prompt) in its own
// tab, also from a tab out of sight and in a loop; the leave question on a link, a reload, Back, a form
// and a closing tab, and a quit that no question holds up.
// Devices are Chromium's made-up ones (POMADE_TEST_FAKE_MEDIA). The pages come from local websites
// (fixtures/web-server.ts). Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp, relaunchApp } from './fixtures/app'
import { addressField, browserTab, clickInPage, goTo, newBrowserTab, runInPage, startInPage } from './fixtures/browser-pages'
import { saveShot, shotsDir } from './fixtures/shots'
import { activeIdOf, tabsOf } from './fixtures/stores'
import { expectQuiet } from './fixtures/timing'
import { WebServer } from './fixtures/web-server'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const ENV = { POMADE_TEST_FAKE_MEDIA: '1' }

const media = (what: string): string => `navigator.mediaDevices.getUserMedia(${what}).then((s) => s.getTracks().map((t) => t.kind).sort().join())`

test.describe('T-372 pages that ask', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let alpha: string
  const web = new WebServer()
  const other = new WebServer()
  let tab: string

  const boot = async (): Promise<void> => {
    // Playwright answers the dialogs of every page it sees by itself, unless somebody listens.
    app.context().on('dialog', () => undefined)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
  }

  test.beforeAll(async () => {
    for (const site of [web, other]) {
      site.extra['/call'] = { body: '<!doctype html><title>Call</title><h1>Garden call</h1><button id="b">Join</button>' }
      site.extra['/form'] = {
        body: `<!doctype html><title>Order</title><h1>Seed order</h1><input id="note">
          <p><a id="next" href="/beds">Beds</a></p><form id="f" method="post" action="/beds"><button id="send">Send</button></form>
          <script>addEventListener('beforeunload', (e) => e.preventDefault())</script>`
      }
      site.extra['/early'] = { body: `<!doctype html><title>Early</title><script>window.name1 = prompt('Your name?', 'Nora')</script>` }
      await site.start()
    }
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    app = await launchApp(fixture, ENV)
    page = await firstAppWindow(app)
    await boot()
  })

  test.afterAll(async () => {
    await app?.close()
    await web.stop()
    await other.stop()
    await fixture?.cleanup()
  })

  const start = (script: string, tabId = tab): Promise<void> => startInPage(app, page, tabId, script)
  const inPage = <T,>(script: string, tabId = tab): Promise<T> => runInPage<T>(app, page, tabId, script)
  const result = (tabId = tab): Promise<unknown> => inPage('window.result', tabId)
  const url = async (tabId = tab): Promise<string | undefined> => (await browserTab(page, alpha, tabId))?.url
  const shown = (testId: string) => page.getByTestId(testId).locator('visible=true')
  const bar = () => shown('page-permission')
  const dialog = () => shown('page-dialog')
  const openTab = async (address: string): Promise<string> => {
    const id = await newBrowserTab(page, alpha)
    await goTo(page, address)
    await expect.poll(() => url(id)).toBe(address)
    await expect.poll(() => inPage('document.readyState', id)).toBe('complete')
    return id
  }
  const saved = async (): Promise<unknown> =>
    JSON.parse(await fs.readFile(join(fixture.userDataDir, 'browser-permissions.json'), 'utf8').catch(() => 'null'))

  test('a local page asks as its file, and another file asks for itself', async () => {
    for (const name of ['report', 'notes']) {
      await fs.writeFile(join(fixture.workspaceRoot, `${name}.html`), `<!doctype html><title>${name}</title><h1>${name}</h1>`)
    }
    const file = (name: string): string => `file://${join(fixture.workspaceRoot, `${name}.html`)}`
    const id = await newBrowserTab(page, alpha)
    const arrive = async (name: string): Promise<void> => {
      await goTo(page, file(name))
      await expect.poll(() => inPage('document.title + document.readyState', id)).toBe(`${name}complete`)
    }
    await arrive('report')
    await start('Notification.requestPermission()', id)
    await expect(bar()).toContainText('report.html wants to show notifications.')
    await shown('page-permission-allow').click()
    await expect.poll(() => result(id)).toBe('granted')
    await expect.poll(saved).toEqual({ sites: { [file('report')]: { notifications: 'allow' } } })
    await arrive('notes')
    expect(await inPage('Notification.permission', id)).toBe('default')
    await arrive('report')
    await shown('browser-more').click()
    await page.getByTestId('browser-site-permissions').click()
    await page.getByTestId('site-permission-notifications').selectOption('ask')
    await page.getByTestId('site-permissions-done').click()
    await expect.poll(saved).toEqual({ sites: {} })
    await shown('browser-close').click()
  })

  test('a site asks for the camera and microphone in its own tab; Allow is remembered', async () => {
    tab = await openTab(web.url('/call'))
    // Not asked yet is not refused: sites that look first still ask.
    expect(await inPage(`navigator.permissions.query({ name: 'camera' }).then((s) => s.state)`)).toBe('prompt')
    await start(media('{ audio: true, video: true }'))
    await expect(bar()).toHaveText(new RegExp(`^${web.host} wants to use your camera and microphone\\.`))
    expect(await result()).toBe('waiting')
    await saveShot(SHOTS, page, '01-permission')

    // It stays with its tab, and Pomade goes on.
    const beside = await openTab(web.url('/garden'))
    await expect(bar()).toHaveCount(0)
    await page.getByTestId(`tab-${tab}`).click()
    await page.getByTestId('page-permission-allow').locator('visible=true').click()
    await expect.poll(() => result()).toBe('audio,video')
    await expect(bar()).toHaveCount(0)

    await start(media('{ video: true }'))
    await expect.poll(() => result()).toBe('video')
    expect(await inPage(`navigator.permissions.query({ name: 'camera' }).then((s) => s.state)`)).toBe('granted')
    await expect.poll(saved).toEqual({ sites: { [`http://${web.host}`]: { camera: 'allow', microphone: 'allow' } } })
    await page.getByTestId(`tab-${beside}`).click()
    await shown('browser-close').click()
    await page.getByTestId(`tab-${tab}`).click()
  })

  test('another site asks for itself, and a refusal holds', async () => {
    const id = await openTab(other.url('/call'))
    await start(media('{ audio: true }'), id)
    await expect(bar()).toContainText('wants to use your microphone.')
    await shown('page-permission-block').click()
    await expect.poll(() => result(id)).toMatch(/NotAllowedError/)
    await start(media('{ audio: true }'), id)
    await expect.poll(() => result(id)).toMatch(/NotAllowedError/)
    await expect(bar()).toHaveCount(0)
    await shown('browser-close').click()
  })

  test('a question goes when its page does, and the site asks again', async () => {
    const id = await openTab(web.url('/call'))
    expect(await inPage('Notification.permission', id)).toBe('default')
    await start('Notification.requestPermission()', id)
    await expect(bar()).toContainText('wants to show notifications.')
    await goTo(page, web.url('/garden'))
    await expect(bar()).toHaveCount(0)
    await start('Notification.requestPermission()', id)
    await expect(bar()).toBeVisible()
    await shown('page-permission-allow').click()
    await expect.poll(() => result(id)).toBe('granted')
    expect(await inPage('Notification.permission', id)).toBe('granted')
    await shown('browser-close').click()
  })

  test('nothing else is asked about: it is refused', async () => {
    await page.getByTestId(`tab-${tab}`).click()
    for (const script of [
      `navigator.requestMIDIAccess({ sysex: true }).then(() => 'allowed', () => 'refused')`,
      `IdleDetector.requestPermission().then((p) => (p === 'granted' ? 'allowed' : 'refused'), () => 'refused')`,
      `queryLocalFonts().then((f) => (f.length ? 'allowed' : 'refused'), () => 'refused')`,
      `navigator.mediaDevices.getDisplayMedia().then(() => 'allowed', () => 'refused')`
    ]) {
      expect(await inPage(script)).toBe('refused')
    }
    await expect(bar()).toHaveCount(0)
  })

  test('the answers survive a restart; Site permissions takes one back', async () => {
    ;({ app, page } = await relaunchApp(app, fixture, ENV))
    await boot()
    tab = await openTab(web.url('/call'))
    await start(media('{ video: true }'))
    await expect.poll(() => result()).toBe('video')

    await shown('browser-more').click()
    await page.getByTestId('browser-site-permissions').click()
    await expect(shown('site-permissions')).toContainText(`Permissions of ${web.host}`)
    await expect(page.getByTestId('site-permission-camera')).toHaveValue('allow')
    await expect(page.getByTestId('site-permission-location')).toHaveValue('ask')
    await saveShot(SHOTS, page, '02-site-permissions')
    await page.getByTestId('site-permission-camera').selectOption('ask')
    await page.getByTestId('site-permission-microphone').selectOption('block')
    await expect(page.getByTestId('site-permission-microphone')).toHaveValue('block')
    await page.getByTestId('site-permissions-done').click()

    await start(media('{ audio: true }'))
    await expect.poll(() => result()).toMatch(/NotAllowedError/)
    await start(media('{ video: true }'))
    await expect(bar()).toContainText('wants to use your camera.')
    await shown('page-permission-block').click()
    await expect.poll(() => result()).toMatch(/NotAllowedError/)
  })

  test('alert, confirm and prompt show in the page’s tab, name the site and give the answer', async () => {
    await goTo(page, web.url('/beds'))
    await expect.poll(() => url()).toBe(web.url('/beds'))
    await start(`(alert('Seeds are in'), 'done')`)
    await expect(dialog()).toContainText(`${web.host} says`)
    await expect(dialog()).toContainText('Seeds are in')
    await expect(page.getByTestId('page-dialog-ok')).toBeFocused()
    await expect(page.getByTestId('page-dialog-mute')).toHaveCount(0)
    await saveShot(SHOTS, page, '03-alert')
    await page.keyboard.press('Enter')
    await expect(dialog()).toHaveCount(0)
    await expect.poll(() => result()).toBe('done')

    await start(`confirm('Water the beds?')`)
    await page.getByTestId('page-dialog-cancel').click()
    await expect.poll(() => result()).toBe(false)
    await start(`confirm('Water the beds?')`)
    await page.getByTestId('page-dialog-ok').click()
    await expect.poll(() => result()).toBe(true)

    await start(`prompt('Which bed?', 'North')`)
    await expect(page.getByTestId('page-dialog-input')).toHaveValue('North')
    await saveShot(SHOTS, page, '04-prompt')
    await page.getByTestId('page-dialog-input').fill('South')
    await page.keyboard.press('Enter')
    await expect.poll(() => result()).toBe('South')
    await start(`prompt('Which bed?', 'North')`)
    await expect(page.getByTestId('page-dialog-input')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect.poll(() => result()).toBeNull()
  })

  test('a page can prompt from its first script', async () => {
    await goTo(page, web.url('/early'))
    await expect(page.getByTestId('page-dialog-input')).toHaveValue('Nora')
    await page.getByTestId('page-dialog-ok').click()
    await expect.poll(() => inPage('window.name1')).toBe('Nora')
  })

  test('messages in a loop from a tab out of sight hold up nothing, and can be stopped', async () => {
    await goTo(page, web.url('/garden'))
    await expect.poll(() => url()).toBe(web.url('/garden'))
    const beside = await openTab(web.url('/beds'))
    await start(`(() => { let n = 0; while (n < 200) { alert('Again ' + ++n) } return n })()`)
    await expectQuiet(async () => expect(await dialog().all()).toEqual([]), 400)
    expect(await activeIdOf(page, alpha)).toBe(beside)
    await goTo(page, web.url('/seeds'))
    await expect.poll(() => url(beside)).toBe(web.url('/seeds'))
    await shown('browser-close').click()

    await page.getByTestId(`tab-${tab}`).click()
    await expect(dialog()).toContainText('Again 1')
    await page.getByTestId('page-dialog-ok').click()
    await expect(dialog()).toContainText('Again 2')
    await page.getByTestId('page-dialog-mute').check()
    await saveShot(SHOTS, page, '05-messages-again')
    await page.getByTestId('page-dialog-ok').click()
    await expect.poll(() => result()).toBe(200)
  })

  test('a waiting message holds up neither the bar nor closing the tab', async () => {
    const id = await openTab(web.url('/garden'))
    await start(`alert('Wait')`, id)
    await expect(dialog()).toBeVisible()
    await goTo(page, web.url('/beds'))
    await expect.poll(() => url(id)).toBe(web.url('/beds'))
    await expect(dialog()).toHaveCount(0)
    await start(`(() => { for (;;) alert('Wait') })()`, id)
    await expect(dialog()).toBeVisible()
    await shown('browser-close').click()
    await expect.poll(async () => (await tabsOf(page, alpha)).some((t) => t.id === id)).toBe(false)
  })

  test('a page with unsaved changes asks before a link, a reload, Back and a form leave it', async () => {
    await goTo(page, web.url('/beds'))
    await expect.poll(() => url()).toBe(web.url('/beds'))
    await clickInPage(app, page, tab, 'h1')
    const arrive = async (): Promise<void> => {
      await goTo(page, web.url('/form'))
      await expect.poll(() => url()).toBe(web.url('/form'))
      await expect.poll(() => inPage('document.readyState')).toBe('complete')
      await clickInPage(app, page, tab, '#note')
    }
    await arrive()
    await inPage(`document.querySelector('#note').value = 'kept'; 1`)
    await clickInPage(app, page, tab, '#next')
    await expect(dialog()).toContainText(`Leave ${web.host}?`)
    await saveShot(SHOTS, page, '06-leave')
    await page.getByTestId('page-dialog-cancel').click()
    await expect(dialog()).toHaveCount(0)
    expect(await inPage(`document.querySelector('#note').value`)).toBe('kept')
    await clickInPage(app, page, tab, '#next')
    await page.getByTestId('page-dialog-ok').click()
    await expect.poll(() => url()).toBe(web.url('/beds'))

    await arrive()
    await inPage(`document.querySelector('#note').value = 'gone'; 1`)
    await shown('browser-reload').click()
    await page.getByTestId('page-dialog-ok').click()
    await expect.poll(() => inPage(`document.querySelector('#note').value`)).toBe('')

    await clickInPage(app, page, tab, '#note')
    await shown('browser-back').click()
    await page.getByTestId('page-dialog-ok').click()
    await expect.poll(() => url()).toBe(web.url('/beds'))
    await expect(shown('browser-forward')).toBeEnabled()

    await arrive()
    await goTo(page, web.url('/seeds'))
    await expect(dialog()).toBeVisible()
    await page.getByTestId('page-dialog-ok').click()
    await expect.poll(() => url()).toBe(web.url('/seeds'))

    await arrive()
    await clickInPage(app, page, tab, '#send')
    await expect(dialog()).toContainText('press its button again')
    await page.getByTestId('page-dialog-ok').click()
    await expect(dialog()).toHaveCount(0)
    expect(await url()).toBe(web.url('/form'))
    await clickInPage(app, page, tab, '#send')
    await expect.poll(() => url()).toBe(web.url('/beds'))
  })

  test('closing its tab asks too: Stay keeps the page, Close tab closes it', async () => {
    const id = await openTab(web.url('/form'))
    await clickInPage(app, page, id, '#note')
    await inPage(`document.querySelector('#note').value = 'kept'; 1`, id)
    await page.getByTestId(`tab-${tab}`).click()
    await page.getByTestId(`tab-${id}`).hover()
    await page.getByTestId(`close-${id}`).click()
    // The tab comes forward with its question.
    await expect(dialog()).toContainText(`Leave ${web.host}?`)
    await saveShot(SHOTS, page, '07-close-tab')
    await page.getByTestId('page-dialog-cancel').click()
    await expect(dialog()).toHaveCount(0)
    expect(await inPage(`document.querySelector('#note').value`, id)).toBe('kept')
    expect(await url(id)).toBe(web.url('/form'))
    await shown('browser-close').click()
    await page.getByTestId('page-dialog-ok').click()
    await expect.poll(async () => (await tabsOf(page, alpha)).some((t) => t.id === id)).toBe(false)
  })

  test('a page that does not answer closes all the same', async () => {
    const id = await openTab(web.url('/form'))
    await clickInPage(app, page, id, '#note')
    await start('(() => { for (;;); })()', id)
    await shown('browser-close').click()
    await expect.poll(async () => (await tabsOf(page, alpha)).some((t) => t.id === id)).toBe(false)
  })

  test('the address field and a quit work with questions open', async () => {
    await goTo(page, web.url('/form'))
    await expect.poll(() => url()).toBe(web.url('/form'))
    await clickInPage(app, page, tab, '#note')
    await shown('browser-reload').click()
    // The dialog takes the keyboard a moment after it shows; typed after that, the text stays in the field.
    await expect(dialog().locator('[data-first]')).toBeFocused()
    await addressField(page).fill('still typing')
    await expect(addressField(page)).toHaveValue('still typing')
    const beside = await openTab(web.url('/garden'))
    await start(`(() => { for (;;) alert('Wait') })()`, beside)
    await expect(dialog()).toContainText('Wait')
    ;({ app, page } = await relaunchApp(app, fixture, ENV))
    await expect(page.getByTestId('app-shell')).toBeVisible()
  })
})
