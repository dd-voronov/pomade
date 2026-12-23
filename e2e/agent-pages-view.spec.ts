// modules: browser, core, tabs
// T-421 e2e — the user watches a page an app's agent works on and takes it: a stand-in app's agent opens a
// local shop; its tab shows the page live and only while it is on the screen; with Take control, pressed in
// the view or called by the app's card, the mouse and the keyboard are the user's on the page itself —
// typing, a dead key's text, copy and paste, a dialog, a permission, a file — and with Return control the
// agent's again. A tab whose agent asks for help has the red dot. Also: a sign-in kept and one not kept, a
// page stopped and opened again, two pages, the popup and its Esc, and the settings. Nothing typed reaches the app.
//
// The Mac's clipboard is never touched: the page's copy and paste commands are answered in main.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Locator, type Page } from '@playwright/test'
import type { BrowserAnswer, BrowserFact, BrowsersListResult } from 'pomade-kit/protocol'

import { buildAgentPagesApp, SECURE_HOST, SecureSite } from './fixtures/agent-pages-app'
import { AgentPagesSite } from './fixtures/agent-pages-site'
import { launchAppPage } from './fixtures/app'
import { callIn, connectedFrame, openHelloFromMenu, setActiveProject } from './fixtures/hello-app'
import { LifeBackend } from './fixtures/life-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const APP = 'pager'
const SCREEN = `${APP}/crew/alpha`
const SECRET = 'hunter2'
const SHOTS = shotsDir(__filename)

test.describe('T-421 the view of an agent’s page', () => {
  test.describe.configure({ mode: 'serial' })
  const shop = new AgentPagesSite()
  const secure = new SecureSite()
  let folder: string
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let backend: LifeBackend
  let platform: Awaited<ReturnType<typeof clientAs>>
  let screen: Frame

  test.beforeAll(async () => {
    folder = await tempDir('pomade-agent-view-')
    await Promise.all([shop.start(), secure.start(folder)])
    await buildAgentPagesApp(join(folder, APP), APP, 'pager-browser')
    fixture = await createFixtureWorkspace()
    backend = new LifeBackend(fixture.userDataDir, APP)
    ;({ app, page } = await launchAppPage(fixture, {
      POMADE_DEV_APPS: join(folder, APP),
      POMADE_TEST_AGENT_PAGES: JSON.stringify({ max: 3, sites: { [SECURE_HOST]: secure.port } })
    }))
    await app.evaluate(({ app: electron, BrowserWindow, clipboard }, host) => {
      const main = BrowserWindow.getAllWindows()[0]!
      main.setContentSize(1440, 900)
      const seen = { frames: 0, copied: '' }
      Object.assign(globalThis, { __agentView: seen })
      // Every picture that goes to Pomade's window is counted.
      const send = main.webContents.send.bind(main.webContents)
      main.webContents.send = (channel: string, ...args: unknown[]) => {
        if (channel === 'agent-pages:frame') seen.frames++
        send(channel, ...args)
      }
      electron.on('session-created', (s) => s.setCertificateVerifyProc((req, answer) => answer(req.hostname === host ? 0 : -3)))
      // Copy takes the page's selection and paste types it, in place of the Mac's clipboard.
      clipboard.readText = () => Promise.resolve(seen.copied)
      electron.on('web-contents-created', (_e, contents) => {
        const { debugger: protocol } = contents
        const run = protocol.sendCommand.bind(protocol)
        protocol.sendCommand = async (method: string, params?: Record<string, unknown>, sessionId?: string) => {
          const { commands, ...rest } = (params ?? {}) as { commands?: string[] }
          if (method !== 'Input.dispatchKeyEvent' || !commands) return run(method, params, sessionId)
          if (commands.includes('copy')) {
            const expression = 'document.activeElement.value.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd)'
            const { result } = (await run('Runtime.evaluate', { expression }, sessionId)) as { result: { value: string } }
            seen.copied = result.value
          }
          if (commands.includes('paste')) return run('Input.insertText', { text: seen.copied }, sessionId)
          return run(method, commands.includes('copy') ? rest : params, sessionId)
        }
      })
    }, SECURE_HOST)
    app.context().on('dialog', () => undefined)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, APP)
    platform = await clientAs(fixture.userDataDir, 'pomade')
    await backend.connected()
  })

  test.afterAll(async () => {
    await app?.close().catch(() => undefined)
    await backend?.kill()
    await Promise.all([shop.stop(), secure.stop()])
    await fixture?.cleanup()
    await fs.rm(folder, { recursive: true, force: true })
  })

  /** One step of the agent `key`, as a turn of its own. */
  const step = async (key: string, op: string, input: object): Promise<BrowserAnswer> => {
    const answer = await backend.run(platform, 'browsers.run', {
      key,
      op,
      input,
      title: `Seeds ${key}`,
      projectId: fixture.projects.alpha,
      saveTo: join(fixture.workspaceRoot, 'Apps', APP, 'engine', '.pomade', 'data', key)
    })
    await turn(key, false)
    return answer as BrowserAnswer
  }
  const list = async (): Promise<BrowsersListResult> => (await backend.run(platform, 'browsers.list')) as BrowsersListResult
  const fact = async (key: string): Promise<BrowserFact> => (await list()).browsers.find((b) => b.key === key)!
  const turn = (key: string, running: boolean) => backend.run(platform, 'browsers.turn', key, running)
  const askForHelp = (key: string, site: string, more: object = {}) =>
    backend.run(platform, 'browsers.request', { key, site, reason: 'The shop asks for a sign-in.', after: 'The agent checks the order.', ...more })
  const openTab = (key: string, background = false) => backend.run(platform, 'tabs.openBrowser', { key, background })

  /** The view of `key` in its tab, or in the popup. */
  const view = (key: string): Locator => page.locator(`[data-testid="agent-page"][data-page-key="${key}"]:visible`)
  const holds = (key: string, holder: string) => expect(view(key).getByTestId('agent-page-who')).toHaveAttribute('data-holder', holder)
  /** Run `js` in the agent's page at `url`. */
  const inPage = <T>(url: string, js: string): Promise<T> =>
    app.evaluate(({ webContents }, [at, code]) => webContents.getAllWebContents().find((w) => w.getURL().startsWith(at))!.executeJavaScript(code), [url, js] as const)
  /** Where an element of the agent's page lies in Pomade's window. */
  const spot = async (key: string, url: string, selector: string): Promise<{ x: number; y: number }> => {
    const at = await inPage<{ x: number; y: number }>(
      url,
      `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`
    )
    const sheet = view(key).getByTestId('agent-page-sheet')
    const box = (await sheet.boundingBox())!
    const [width] = (await sheet.getAttribute('data-page-size'))!.split('x').map(Number)
    const scale = box.width / width
    return { x: box.x + at.x * scale, y: box.y + at.y * scale }
  }
  const clickOn = async (key: string, url: string, selector: string, options: { button?: 'right' } = {}): Promise<void> => {
    const { x, y } = await spot(key, url, selector)
    await page.mouse.click(x, y, options)
  }
  /** Pomade's own window: an agent's page is a window too. */
  const resize = async (width: number, height: number): Promise<void> => {
    await (await app.browserWindow(page)).evaluate((w, size) => w.setContentSize(size.width, size.height), { width, height })
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
  }
  /** The color the picture has where the shop's swatch lies, at the page's top left. */
  const swatchOf = (key: string): Promise<number[]> =>
    view(key)
      .getByTestId('agent-page-picture')
      .evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(c.width / 20, c.height / 20, 1, 1).data.slice(0, 3)])
  /** The width of the picture on the view's canvas over its height; the blank canvas is 2 to 1. */
  const pictureRatio = (key: string): Promise<number> =>
    view(key)
      .getByTestId('agent-page-picture')
      .evaluate((c: HTMLCanvasElement) => c.width / c.height)
  const pictures = () => app.evaluate(() => (globalThis as unknown as { __agentView: { frames: number } }).__agentView.frames)
  const picked = (name: string) => saveShot(SHOTS, page, name)

  test('the tab shows the page live, and only while it is on the screen', async () => {
    expect((await step('t1', 'navigate', { url: shop.url() })).refused).toBeUndefined()
    await turn('t1', true)
    await openTab('t1')
    await holds('t1', 'agent')
    const own = view('t1')
    await expect(own.getByTestId('agent-page-who')).toContainText('The agent is using this page')
    await expect.poll(async () => (await fact('t1')) as { watched?: boolean }).toMatchObject({ watched: true })
    const strip = page.locator('[data-testid^="tab-title-"]', { hasText: 'Seed shop' })
    await expect(strip).toHaveText('Seed shop · Agent')
    // Locked: nothing on the bar acts, and the address is only read.
    await expect(own.getByTestId('agent-page-back')).toBeDisabled()
    await expect(own.getByTestId('agent-page-reload')).toBeDisabled()
    await expect(own.getByTestId('agent-page-address')).toHaveAttribute('readonly', '')
    await expect(own.getByTestId('agent-page-address')).toHaveValue(`127.0.0.1:${shop.port}`)
    // The swatch's red is on the canvas, which shows the page at its own size, shrunk.
    await expect.poll(async () => (await swatchOf('t1'))[0]).toBeGreaterThan(180)
    await expect.poll(async () => (await swatchOf('t1'))[1]).toBeLessThan(60)
    await expect(own.getByTestId('agent-page-sheet')).toHaveAttribute('data-page-size', '1280x800')
    await picked('1-watching')

    // The page moves all the time, so pictures come; behind another tab there are none.
    const before = await pictures()
    await expect.poll(pictures).toBeGreaterThan(before + 3)
    await setActiveProject(page, fixture.projects.beta)
    await expect.poll(async () => (await fact('t1')) as { watched?: boolean }).toMatchObject({ watched: false })
    const hidden = await pictures()
    await new Promise((done) => setTimeout(done, 1_000))
    expect(await pictures()).toBe(hidden)
    await setActiveProject(page, fixture.projects.alpha)
    await expect.poll(pictures).toBeGreaterThan(hidden)

    await turn('t1', false)
    await holds('t1', 'rest')
    await picked('1-at-rest')
  })

  test('a tab whose agent asks for help has the red dot until the user takes the page', async () => {
    const dot = page.locator('[data-testid^="tab-attention-"]')
    await setActiveProject(page, fixture.projects.beta)
    await askForHelp('t1', `127.0.0.1:${shop.port}`)
    const marked = () =>
      page.evaluate((id) => window.__pomadeStores.useTabsStore.getState().tabsFor(id).filter((t) => t.kind === 'agent-page').map((t) => !!t.attention), fixture.projects.alpha)
    await expect.poll(marked).toEqual([true])
    // Withdrawn, the dot goes.
    await step('t1', 'close', { withdraw: true })
    await expect.poll(marked).toEqual([false])
    await askForHelp('t1', `127.0.0.1:${shop.port}`)
    await expect.poll(marked).toEqual([true])

    await setActiveProject(page, fixture.projects.alpha)
    await holds('t1', 'help')
    await expect(dot).toHaveCount(0)
    await expect(view('t1').getByTestId('agent-page-who')).toContainText(`The agent needs your help on 127.0.0.1:${shop.port}`)
    await expect(view('t1').getByTestId('agent-page-who')).toContainText('The shop asks for a sign-in.')
    await picked('4-help')
    // Left while the agent still waits, the tab is marked again.
    await setActiveProject(page, fixture.projects.beta)
    await expect.poll(marked).toEqual([true])
    await setActiveProject(page, fixture.projects.alpha)
    await view('t1').getByTestId('agent-page-take').click()
    await holds('t1', 'user')
    await setActiveProject(page, fixture.projects.beta)
    await expect.poll(marked).toEqual([false])
    await setActiveProject(page, fixture.projects.alpha)
  })

  test('the user clicks, types, copies and pastes on the page itself', async () => {
    const at = shop.url()
    await expect(view('t1').getByTestId('agent-page-keys')).toBeFocused()
    await clickOn('t1', at, '#name')
    await page.keyboard.type(SECRET)
    const name = () => inPage<string>(at, `document.querySelector('#name').value`)
    await expect.poll(name).toBe(SECRET)
    await picked('3-you-have-control')

    await page.keyboard.press('Meta+a')
    await page.keyboard.press('Meta+c')
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { __agentView: { copied: string } }).__agentView.copied)).toBe(SECRET)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Meta+v')
    await expect.poll(name).toBe(SECRET + SECRET)
    await page.keyboard.press('Meta+a')
    await page.keyboard.press('Backspace')
    await expect.poll(name).toBe('')

    // What an input method or a dead key makes arrives as text, whole; nothing stays in Pomade's own field.
    const keys = view('t1').getByTestId('agent-page-keys')
    const ime = await page.context().newCDPSession(page)
    await ime.send('Input.imeSetComposition', { text: 'こん', selectionStart: 2, selectionEnd: 2 })
    expect(await name()).toBe('')
    await ime.send('Input.insertText', { text: 'こんにちは é' })
    await expect.poll(name).toBe('こんにちは é')
    await expect(keys).toHaveValue('')

    await clickOn('t1', at, '#keep')
    await expect.poll(() => inPage(at, `document.querySelector('#kept').textContent`)).toBe('Kept こんにちは é')
    // The wheel scrolls the page; the menu of a right click is Pomade's.
    await clickOn('t1', at, '#swatch', { button: 'right' })
    await expect(page.getByTestId('agent-page-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('agent-page-menu')).toBeHidden()
    await page.mouse.wheel(0, 500)
    await expect.poll(() => inPage<number>(at, 'scrollY')).toBeGreaterThan(300)
    await page.mouse.wheel(0, -2_000)
    await expect.poll(() => inPage<number>(at, 'scrollY')).toBe(0)
  })

  test('a dialog, a permission and a file are the user’s to answer', async () => {
    const at = shop.url()
    const own = view('t1')
    const answer = () => inPage<string>(at, `document.querySelector('#answer').textContent`)
    await clickOn('t1', at, '#ask')
    await expect(own.getByTestId('agent-page-dialog')).toContainText(`127.0.0.1:${shop.port} says`)
    await expect(own.getByTestId('agent-page-dialog-input')).toHaveValue('Bean')
    await expect(own.getByTestId('agent-page-dialog-input')).toBeFocused()
    await picked('6-dialog')
    await own.getByTestId('agent-page-dialog-input').fill('Pea')
    await page.keyboard.press('Enter')
    await expect.poll(answer).toBe('Answer: Pea')
    await expect(own.getByTestId('agent-page-dialog')).toBeHidden()
    // The keyboard is the page's again.
    await expect(own.getByTestId('agent-page-keys')).toBeFocused()

    await clickOn('t1', at, '#camera')
    await expect(own.getByTestId('agent-page-ask')).toContainText('wants to use your camera until you return control.')
    await picked('6-permission')
    await own.getByTestId('agent-page-ask-deny').click()
    await expect(own.getByTestId('agent-page-ask')).toBeHidden()
    await expect.poll(() => inPage(at, `document.querySelector('#camera-answer').textContent`)).toBe('NotAllowedError')

    const file = join(folder, 'beans.txt')
    await fs.writeFile(file, 'two rows of beans')
    await app.evaluate((_electron, path) => {
      globalThis.__pomadePick = { answers: [path], requests: [] }
    }, file)
    await clickOn('t1', at, '#file-button')
    await expect.poll(answer).toBe('beans.txt: two rows of beans')
  })

  test('the bar is the user’s: address, Back, Forward, Reload', async () => {
    const own = view('t1')
    const address = own.getByTestId('agent-page-address')
    await page.keyboard.press('Meta+l')
    await expect(address).toBeFocused()
    await address.fill(shop.url('/next'))
    await page.keyboard.press('Enter')
    await expect(address).toHaveValue(`127.0.0.1:${shop.port}/next`)
    await own.getByTestId('agent-page-back').click()
    await expect(address).toHaveValue(`127.0.0.1:${shop.port}`)
    await own.getByTestId('agent-page-forward').click()
    await expect(address).toHaveValue(`127.0.0.1:${shop.port}/next`)
    const loads = () => shop.requests.filter((r) => r.path === '/next').length
    const before = loads()
    await page.keyboard.press('Meta+r')
    await expect.poll(loads).toBeGreaterThan(before)
    // An address the page may not open says so.
    await address.fill('http://192.168.1.1/')
    await address.press('Enter')
    await expect(own.getByTestId('agent-page-notice')).toContainText('192.168.1.1')
    await picked('3-refused-address')
    await own.getByTestId('agent-page-return').click()
    await holds('t1', 'rest')
    await expect(own.getByTestId('agent-page-notice')).toBeHidden()
  })

  test('two pages: the agent picks while it works, the user while they have control', async () => {
    const own = view('t1')
    await own.getByTestId('agent-page-take').click()
    await holds('t1', 'user')
    await own.getByTestId('agent-page-address').fill(shop.url())
    await own.getByTestId('agent-page-address').press('Enter')
    await expect(own.getByTestId('agent-page-address')).toHaveValue(`127.0.0.1:${shop.port}`)
    await clickOn('t1', shop.url(), '#more')
    await expect(own.getByTestId('agent-page-page-2')).toHaveText('More seeds')
    await expect(own.getByTestId('agent-page-page-2')).toHaveAttribute('aria-selected', 'true')
    await own.getByTestId('agent-page-page-1').click()
    await expect(own.getByTestId('agent-page-page-1')).toHaveAttribute('aria-selected', 'true')
    // The picture is the chosen page's: the shop's red, not the white of the second page.
    await expect.poll(async () => (await swatchOf('t1'))[1]).toBeLessThan(60)
    await picked('8-two-pages')
    await own.getByTestId('agent-page-return').click()
    await holds('t1', 'rest')
    await expect(own.getByTestId('agent-page-page-2')).toHaveAttribute('aria-disabled', 'true')
    await own.getByTestId('agent-page-page-2').dispatchEvent('click')
    await expect(own.getByTestId('agent-page-page-1')).toHaveAttribute('aria-selected', 'true')
  })

  test('a page stops from its menu and opens again at its address', async () => {
    const own = view('t1')
    await own.getByTestId('agent-page-more').click()
    await expect(page.getByTestId('agent-page-more-menu')).toBeVisible()
    await picked('7-more-menu')
    await page.getByTestId('agent-page-stop').click()
    await holds('t1', 'stopped')
    await expect(own.getByTestId('agent-page-stopped')).toContainText('You stopped this page')
    await expect(page.locator('[data-testid^="tab-title-"]', { hasText: '· Agent' })).toHaveText('Seed shop · Agent')
    await picked('7-stopped')
    await own.getByTestId('agent-page-reopen').click()
    await holds('t1', 'rest')
    await expect(own.getByTestId('agent-page-address')).toHaveValue(`127.0.0.1:${shop.port}`)
  })

  const popup = () => page.locator('[data-testid="popup"][data-kind="browser"]')

  test('the popup: the app’s card takes the page, Esc is the page’s while the user has it', async () => {
    await resize(1024, 760)
    expect((await step('t2', 'navigate', { url: `https://${SECURE_HOST}/account` })).text).toContain('Signed out')
    await openHelloFromMenu(page, APP)
    const tab = await connectedFrame(page.getByTestId(`app-frame-${APP}`))
    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: 'alpha' })).toMatchObject({ ok: true })
    screen = await connectedFrame(page.locator(`[data-testid="screen-slot"][data-screen-id="${SCREEN}"]`).getByTestId(`screen-frame-${APP}`))
    // A key that has no page yet.
    expect(await callIn(screen, 'popups.open', { main: { kind: 'card', key: 'help' }, beside: { kind: 'browser', key: 'later' } })).toMatchObject({ ok: true })
    await expect(view('later').getByTestId('agent-page-none')).toContainText('No page yet')
    await picked('7-no-page-yet-popup')
    await popup().getByTestId('popup-close').click()
    await expect(popup()).toHaveCount(0)
    const open = () => callIn(screen, 'popups.open', { main: { kind: 'card', key: 'help' }, beside: { kind: 'browser', key: 't2' } })
    expect(await open()).toMatchObject({ ok: true })
    await expect(popup().getByTestId('popup-kind')).toHaveText('Agent’s page')
    await expect(popup().getByTestId('popup-title')).toHaveText('Alpha · Seeds t2')
    await expect.poll(async () => (await fact('t2')) as { watched?: boolean }).toMatchObject({ watched: true })
    await expect.poll(() => pictureRatio('t2')).toBeCloseTo(1.6, 1)
    await picked('2-popup')

    // The popup closes by Esc while the page is not the user's.
    await popup().getByTestId('popup-title').click()
    await page.keyboard.press('Escape')
    await expect(popup()).toHaveCount(0)
    expect(await open()).toMatchObject({ ok: true })

    await askForHelp('t2', SECURE_HOST, { signIn: true })
    await holds('t2', 'help')
    await picked('4-help-popup')
    const { handle } = await fact('t2')
    expect(await callIn(screen, 'browsers.take', { key: 't2', handle })).toEqual({ ok: true, value: { taken: true } })
    await holds('t2', 'user')
    await expect(view('t2').getByTestId('agent-page-keys')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(popup()).toBeVisible()

    // Rolled up, nobody watches.
    expect(await callIn(screen, 'popups.open', { beside: { kind: 'browser', key: 't1' } })).toMatchObject({ ok: true })
    await expect.poll(async () => (await fact('t2')) as { watched?: boolean }).toMatchObject({ watched: false })
    await page.getByTestId('popup-unroll').click()
    await expect.poll(async () => (await fact('t2')) as { watched?: boolean }).toMatchObject({ watched: true })

    // Expanded, the page has the popup's own size; back beside, its own.
    const sheet = view('t2').getByTestId('agent-page-sheet')
    await expect(sheet).toHaveAttribute('data-page-size', '1280x800')
    await popup().getByTestId('popup-expand').click()
    const room = async () => (await view('t2').getByTestId('agent-page-body').boundingBox())!
    await expect.poll(async () => sheet.getAttribute('data-page-size')).toBe(`${Math.floor((await room()).width)}x${Math.floor((await room()).height)}`)
    await expect.poll(async () => Math.abs((await pictureRatio('t2')) - (await room()).width / (await room()).height)).toBeLessThan(0.02)
    await picked('2-popup-expanded')
    await popup().getByTestId('popup-expand').click()
    await expect(sheet).toHaveAttribute('data-page-size', '1280x800')
  })

  const signIn = async (): Promise<void> => {
    const address = view('t2').getByTestId('agent-page-address')
    await address.fill(`${SECURE_HOST}/sign-in`)
    await address.press('Enter')
    await expect(address).toHaveValue(`${SECURE_HOST}/account`)
    await expect.poll(() => inPage(`https://${SECURE_HOST}`, 'document.title')).toBe('Signed in as Ann')
  }
  const account = async (key: string): Promise<string> => (await step(key, 'navigate', { url: `https://${SECURE_HOST}/account?${key}` })).text

  test('Return control asks whether to keep a sign-in; the agent goes on signed in either way', async () => {
    const own = view('t2')
    await signIn()
    await own.getByTestId('agent-page-return').click()
    const keep = own.getByTestId('agent-page-keep')
    await expect(keep).toContainText(`Keep your sign-in for ${SECURE_HOST}?`)
    await expect(keep.getByTestId('agent-page-keep-ask')).toBeChecked()
    await expect(keep.getByTestId('agent-page-keep-yes')).toBeFocused()
    await picked('5-keep-popup')
    // Cancel, by Esc too, leaves the page with the user and the popup open.
    await page.keyboard.press('Escape')
    await expect(keep).toBeHidden()
    await holds('t2', 'user')
    await own.getByTestId('agent-page-return').click()
    await keep.getByTestId('agent-page-keep-no').click()
    await holds('t2', 'rest')
    expect(await page.evaluate(() => window.pomade.agentPages.signIns())).toEqual([])
    expect(await account('t2')).toContain('Signed in as Ann')

    // Taken again, the question comes again; this time the sign-in stays.
    await own.getByTestId('agent-page-take').click()
    await holds('t2', 'user')
    await own.getByTestId('agent-page-return').click()
    await keep.getByTestId('agent-page-keep-yes').click()
    await holds('t2', 'rest')
    expect(await page.evaluate(() => window.pomade.agentPages.signIns())).toMatchObject([{ site: SECURE_HOST, automatic: false }])
    expect(await account('t2')).toContain('Signed in as Ann')
    await expect(popup()).toBeVisible()

    await popup().getByTestId('popup-open-in-project').click()
    await expect(popup()).toBeHidden()
    await holds('t2', 'rest')
    // The page's title gives way, not whose page it is.
    const tabTitle = page.locator('[data-testid^="tab-title-"]', { hasText: 'Signed in as Ann' })
    const owner = tabTitle.getByText('· Agent')
    await expect(owner).toBeInViewport({ ratio: 1 })
    expect(await owner.evaluate((el) => el.getBoundingClientRect().right <= el.parentElement!.getBoundingClientRect().right + 0.5)).toBe(true)
  })

  test('Settings hold the private addresses and the kept sign-ins', async () => {
    await resize(1440, 900)
    await page.getByTestId('projects-panel-settings').click()
    await page.getByTestId('settings-nav-agentpages').click()
    const section = page.getByTestId('agent-pages-settings')
    await expect(section.getByTestId('private-sites-empty')).toBeVisible()
    const input = section.getByTestId('private-site-input')
    await input.fill('192.168.1.1')
    await input.press('Enter')
    await expect(section.getByTestId('private-site-error')).toBeVisible()
    await picked('9-settings-refused')
    await input.fill('wiki.home.example')
    await input.press('Enter')
    await expect(section.getByTestId('private-site-wiki.home.example')).toBeVisible()
    await expect(input).toHaveValue('')
    await input.fill('.printers.example')
    await section.getByTestId('private-site-add').click()
    await expect(section.getByTestId('private-site-.printers.example')).toContainText('and every name that ends with it')

    await expect(section.getByTestId(`sign-in-${SECURE_HOST}`)).toContainText('signed in today')
    await picked('9-settings')
    await section.getByTestId(`sign-in-rule-${SECURE_HOST}`).selectOption('automatic')
    await expect.poll(() => page.evaluate(() => window.pomade.agentPages.signIns())).toMatchObject([{ automatic: true }])
    await section.getByTestId('private-site-remove-wiki.home.example').click()
    await expect(section.getByTestId('private-site-wiki.home.example')).toBeHidden()
    expect(await page.evaluate(() => window.pomade.agentPages.privateSites())).toEqual(['.printers.example'])

    // One goes at once; all of them only after a question.
    await section.getByTestId('sign-ins-remove-all').click()
    await expect(page.getByTestId('confirm-dialog')).toContainText('Remove all kept sign-ins?')
    await page.getByTestId('confirm-dialog').getByRole('button', { name: 'Cancel' }).click()
    await expect(section.getByTestId(`sign-in-${SECURE_HOST}`)).toBeVisible()
    await section.getByTestId('sign-ins-remove-all').click()
    await page.getByTestId('confirm-ok').click()
    await expect(section.getByTestId('sign-ins-empty')).toBeVisible()
    expect(await page.evaluate(() => window.pomade.agentPages.signIns())).toEqual([])
    await page.keyboard.press('Escape')
  })

  test('a page the app closed takes its tab along, and nothing typed reached the app', async () => {
    await openTab('t1')
    await holds('t1', 'rest')
    expect(JSON.stringify([await list(), await backend.lines()])).not.toContain(SECRET)
    await backend.run(platform, 'browsers.close', 't1')
    await expect(view('t1')).toHaveCount(0)
  })
})
