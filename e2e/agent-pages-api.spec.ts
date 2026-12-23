// modules: browser, core
// T-420 e2e — an app's agents on web pages, over the Host API (docs/HOST-API.md §4 `browsers`): a stand-in
// app's backend opens an https page and a local server's page and is refused another private address and a
// browser over the limit; it hears once that a place is free; a card's Take control in its screen gives the
// page to the user, whose words reach no fact, event or answer; the backend is killed and finds its page
// again; a sign-in the user does not keep serves that page alone, one they never answered for goes as the page stops, both also over a quit; Pomade quits with no process left, and the next start knows the page as stopped. An app without
// the permission, a socket for a frame-only call and another app's browser are refused.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Frame, type Page } from '@playwright/test'
import type { BrowserAnswer, BrowserFact, BrowsersListResult } from 'pomade-kit/protocol'

import { buildAgentPagesApp, SECURE_HOST, SecureSite } from './fixtures/agent-pages-app'
import { AgentPagesSite } from './fixtures/agent-pages-site'
import { launchAppPage } from './fixtures/app'
import { callIn, connectedFrame, openHelloFromMenu } from './fixtures/hello-app'
import { alive } from './fixtures/keeper'
import { LifeBackend } from './fixtures/life-app'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const APP = 'pager'
const PLAIN = 'plain-pager'
const SCREEN = `${APP}/crew/alpha`
const SECRET = 'hunter2'

test.describe('T-420 the Host API for agents’ pages', () => {
  test.describe.configure({ mode: 'serial' })
  const local = new AgentPagesSite()
  const secure = new SecureSite()
  let folder: string
  let fixture: Fixture
  let app: ElectronApplication | null = null
  let page: Page
  let screen: Frame
  let backend: LifeBackend
  let plain: LifeBackend

  type Platform = Awaited<ReturnType<typeof clientAs>>
  let platform: Platform

  async function launch(): Promise<void> {
    ;({ app, page } = await launchAppPage(fixture, {
      POMADE_DEV_APPS: `${join(folder, APP)};${join(folder, PLAIN)}`,
      POMADE_TEST_AGENT_PAGES: JSON.stringify({ max: 2, sites: { [SECURE_HOST]: secure.port } })
    }))
    // The certificate was made here; the page's own check of it is the engine specs'.
    await app.evaluate(({ app: electron }, host) => {
      electron.on('session-created', (s) => s.setCertificateVerifyProc((req, answer) => answer(req.hostname === host ? 0 : -3)))
    }, SECURE_HOST)
    app.context().on('dialog', () => undefined)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await waitForSocket(fixture.userDataDir, APP)
    platform = await clientAs(fixture.userDataDir, 'pomade')
  }

  test.beforeAll(async () => {
    folder = await tempDir('pomade-agent-pages-')
    await Promise.all([local.start(), secure.start(folder)])
    await buildAgentPagesApp(join(folder, APP), APP, 'pager-browser')
    await buildAgentPagesApp(join(folder, PLAIN), PLAIN, null)
    fixture = await createFixtureWorkspace()
    backend = new LifeBackend(fixture.userDataDir, APP)
    plain = new LifeBackend(fixture.userDataDir, PLAIN)
    await launch()
    await backend.connected()
    await plain.connected()
  })

  test.afterAll(async () => {
    await app?.close().catch(() => undefined)
    await backend?.kill()
    await plain?.kill()
    await Promise.all([local.stop(), secure.stop()])
    await fixture?.cleanup()
    await fs.rm(folder, { recursive: true, force: true })
  })

  const saveTo = () => join(fixture.workspaceRoot, 'Apps', APP, 'engine', '.pomade', 'data', 't1', 'evidence')
  const step = async (key: string, op: string, input: object, more: object = {}): Promise<BrowserAnswer> =>
    (await backend.run(platform, 'browsers.run', { key, op, input, title: `Seeds ${key}`, projectId: fixture.projects.alpha, saveTo: saveTo(), ...more })) as BrowserAnswer
  const list = async (): Promise<BrowsersListResult> => (await backend.run(platform, 'browsers.list')) as BrowsersListResult
  const fact = async (key: string): Promise<BrowserFact> => (await list()).browsers.find((b) => b.key === key)!
  const heardOf = async (name: string, key: string): Promise<Record<string, unknown>[]> =>
    (await backend.lines('event')).filter((l) => l.name === name).map((l) => l.payload as Record<string, unknown>).filter((p) => p.key === key)

  test('an https page and a local server’s page open; another private address does not', async () => {
    expect((await list()).browsers).toEqual([])
    const shop = await step('t1', 'navigate', { url: `https://${SECURE_HOST}/` })
    expect(shop.refused, shop.text).toBeUndefined()
    expect(shop.text).toContain('Secure shop')
    expect(await fact('t1')).toMatchObject({ state: 'open', site: SECURE_HOST, title: 'Secure shop', watched: false })
    expect((await heardOf('browsers.changed', 't1')).at(-1)).toEqual({ key: 't1', browser: await fact('t1') })

    const seeds = await step('t2', 'navigate', { url: local.url() })
    expect(seeds.text).toContain('Seed shop')
    const picture = (await step('t2', 'capture', { name: 'shop' })).picture!
    expect(picture.path).toBe(join(await fs.realpath(saveTo()), picture.path.split('/').at(-1)!))
    expect((await fs.readFile(picture.path)).subarray(1, 4).toString()).toBe('PNG')

    const requests = local.requests.length
    const router = await step('t2', 'navigate', { url: 'http://192.168.1.1/' })
    expect(router).toMatchObject({ refused: 'refused', reason: 'address' })
    expect(local.requests).toHaveLength(requests)
    expect(await fact('t2')).toMatchObject({ site: `127.0.0.1:${local.port}` })
  })

  test('the app may name only its own folders, and only an app with the permission may ask', async () => {
    const codeOf = (p: Promise<unknown>): Promise<string> => p.then(() => 'none', (e: Error) => e.message)
    expect(await codeOf(step('t1', 'pages', {}, { saveTo: join(fixture.workspaceRoot, 'Projects', 'alpha') }))).toBe('capability-denied')
    expect(await codeOf(step('t1', 'pages', {}, { uploadFrom: folder }))).toBe('outside-workspace')
    expect(await codeOf(step('t1', 'pages', {}, { uploadFrom: join(fixture.workspaceRoot, '.pomade') }))).toBe('capability-denied')
    expect(await codeOf(step('t1', 'pages', {}, { projectId: 'nobody' }))).toBe('not-found')
    expect(await codeOf(step('', 'pages', {}))).toBe('invalid-params')
    expect(await codeOf(plain.run(platform, 'browsers.list'))).toBe('capability-denied')
    // A frame-only call from the backend and from a command, a backend's call from a command.
    const { handle } = await fact('t1')
    expect(await codeOf(backend.run(platform, 'browsers.take', 't1', handle))).toBe('capability-denied')
    const command = await clientAs(fixture.userDataDir, APP)
    await expect(command.browsers.take('t1', handle)).rejects.toMatchObject({ code: 'capability-denied' })
    await expect(command.browsers.stop('t1')).rejects.toMatchObject({ code: 'capability-denied' })
    expect((await command.browsers.list()).browsers).toHaveLength(2)
    expect(await fact('t1')).not.toHaveProperty('control')
  })

  test('over the limit a page is refused, and told once when a place is free', async () => {
    const refused = await step('t3', 'navigate', { url: local.url() })
    expect(refused).toMatchObject({ refused: 'refused', reason: 'full' })
    await backend.run(platform, 'browsers.close', 't2')
    await expect.poll(() => heardOf('browsers.slotFree', 't3')).toHaveLength(1)
    const { wakes } = await list()
    expect(wakes).toMatchObject([{ event: 'slotFree', key: 't3' }])
    expect((await heardOf('browsers.changed', 't2')).at(-1)).toEqual({ key: 't2', browser: null })
    await backend.run(platform, 'browsers.heard', wakes.map((w) => w.id))
    expect((await list()).wakes).toEqual([])
    expect((await step('t3', 'navigate', { url: local.url('/next') })).refused).toBeUndefined()
    expect(await heardOf('browsers.slotFree', 't3')).toHaveLength(1)
  })

  test('the page is a tab of its project and a popup of the app’s screen', async () => {
    await page.getByTestId(`project-${fixture.projects.beta}`).click()
    await backend.run(platform, 'tabs.openBrowser', { key: 't1', background: true })
    const tabs = (projectId: string) =>
      page.evaluate((id) => window.__pomadeStores.useTabsStore.getState().tabsFor(id).map((t) => ({ kind: t.kind, title: t.title })), projectId)
    expect(await tabs(fixture.projects.alpha)).toContainEqual({ kind: 'agent-page', title: 'Seeds t1' })
    expect(await page.evaluate(() => window.__pomadeStores.useWorkspaceStore.getState().activeProjectId)).toBe(fixture.projects.beta)
    const viewOf = (key: string) => page.locator(`[data-testid="agent-page"][data-page-key="${key}"]`)
    await expect(viewOf('t1')).toBeHidden()
    await expect(backend.run(platform, 'tabs.openBrowser', { key: 'nobody' })).rejects.toThrow('not-found')
    await backend.run(platform, 'tabs.openBrowser', { key: 't1' })
    await expect(viewOf('t1')).toBeVisible()

    await openHelloFromMenu(page, APP)
    const tab = await connectedFrame(page.getByTestId(`app-frame-${APP}`))
    expect(await callIn(tab, 'screen.open', { screen: 'crew', key: 'alpha' })).toMatchObject({ ok: true })
    screen = await connectedFrame(page.locator(`[data-testid="screen-slot"][data-screen-id="${SCREEN}"]`).getByTestId(`screen-frame-${APP}`))
    // The tab's frame is behind the screen now.
    const { handle } = await fact('t1')
    expect(await callIn(tab, 'browsers.take', { key: 't1', handle })).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    expect(await callIn(screen, 'browsers.stop', { key: 't1' })).toMatchObject({ ok: false, error: { code: 'capability-denied' } })
    expect(await callIn(screen, 'popups.open', { main: { kind: 'card', key: 'help' }, beside: { kind: 'browser', key: 't3' } })).toMatchObject({ ok: true })
    const popup = page.locator('[data-testid="popup"][data-kind="browser"]')
    await expect(popup.getByTestId('popup-kind')).toHaveText('Agent’s page')
    await expect(popup.locator(viewOf('t3'))).toBeVisible()
  })

  test('Take control gives the page to the user, whose words the app never sees', async () => {
    const asked = (await backend.run(platform, 'browsers.request', {
      key: 't1',
      site: SECURE_HOST,
      reason: 'A code is needed',
      after: 'Then I go on'
    })) as { paused: boolean; handle: BrowserFact['handle'] }
    expect(asked).toMatchObject({ paused: true })
    const before = await fact('t1')
    const { handle } = asked
    expect(await callIn(screen, 'browsers.take', { key: 't1', handle: { session: 'earlier', generation: 1 } })).toEqual({
      ok: true,
      value: { taken: false, reason: 'quit' }
    })
    await expect(page.getByTestId('popup-rolled')).toHaveCount(0)
    expect(await callIn(screen, 'browsers.take', { key: 't1', handle })).toEqual({ ok: true, value: { taken: true } })
    await expect(page.getByTestId('popup-rolled')).toHaveCount(1)
    // The popup shows the page now, so somebody watches it.
    await expect.poll(() => fact('t1')).toEqual({ ...before, control: 'user', watched: true })

    const ref = { appId: APP, key: 't1' }
    const input = (value: object) =>
      page.evaluate(([r, v]) => window.pomade.agentPages.input(r, v as Parameters<typeof window.pomade.agentPages.input>[1]), [ref, value] as const)
    // The page's pictures come to this window while it watches.
    const pictures = await page.evaluate(async (r) => {
      const seen: { bytes: number; width: number }[] = []
      const off = window.pomade.agentPages.onFrame('view-1', (f) => {
        seen.push({ bytes: f.data.length, width: f.width })
        void window.pomade.agentPages.drawn('view-1')
      })
      await window.pomade.agentPages.watch('view-1', r)
      const until = Date.now() + 10_000
      while (seen.length === 0 && Date.now() < until) await new Promise((done) => setTimeout(done, 50))
      off()
      return seen
    }, ref)
    expect(pictures[0]).toMatchObject({ width: 1280 })
    expect(pictures[0].bytes).toBeGreaterThan(1_000)
    expect(await fact('t1')).toMatchObject({ watched: true })
    for (const char of SECRET) {
      const key = { kind: 'key', key: char, code: '', keyCode: char.toUpperCase().charCodeAt(0), modifiers: 0 }
      expect(await input({ ...key, type: 'down', text: char })).toMatchObject({ ok: true })
      expect(await input({ ...key, type: 'up' })).toMatchObject({ ok: true })
    }
    expect(await input({ kind: 'nonsense' })).toMatchObject({ ok: false })
    const enter = { kind: 'key', key: 'Enter', code: 'Enter', keyCode: 13, modifiers: 0 }
    await input({ ...enter, type: 'down', text: '\r' })
    await input({ ...enter, type: 'up' })
    const seen = () => page.evaluate((r) => window.pomade.agentPages.get(r), ref)
    await expect.poll(async () => JSON.stringify(await seen())).toContain(`Found ${SECRET}`)
    const held = await step('t1', 'inspect', {})
    expect(held).toMatchObject({ refused: 'refused', reason: 'held', held: 'user' })
    expect(await fact('t1')).toEqual({ ...before, control: 'user', watched: true })
    await page.evaluate(() => window.pomade.agentPages.unwatch('view-1'))

    // Back at the shop, the user returns it.
    await input({ kind: 'open', url: `https://${SECURE_HOST}/` })
    await expect.poll(async () => JSON.stringify(await seen())).not.toContain(SECRET)
    expect(await page.evaluate(([r, h]) => window.pomade.agentPages.giveBack(r, h, {}), [ref, handle] as const)).toMatchObject({ ok: true })
    await expect.poll(() => heardOf('browsers.returned', 't1')).toHaveLength(1)
    expect((await heardOf('browsers.returned', 't1'))[0]).toMatchObject({ handle, site: SECURE_HOST, after: 'Then I go on' })
    const after = await step('t1', 'inspect', {})
    expect(after.refused).toBeUndefined()
    expect(JSON.stringify([held, after, await list(), await backend.lines()])).not.toContain(SECRET)
  })

  test('a backend that is killed finds its page and what it did not hear', async () => {
    const before = await fact('t1')
    const { wakes } = await list()
    expect(wakes).toMatchObject([{ event: 'returned', key: 't1' }])
    const pid = await backend.connected()
    process.kill(pid, 'SIGKILL')
    await backend.connected(pid)
    expect(await fact('t1')).toEqual(before)
    expect((await list()).wakes).toEqual(wakes)
    expect((await step('t1', 'inspect', {})).text).toContain('Secure shop')
  })

  const ref = (key: string) => ({ appId: APP, key })
  const ACCOUNT = `https://${SECURE_HOST}/account`
  /** The agent asks for a sign-in, and the user takes the page. */
  const takeToSignIn = async (key: string): Promise<BrowserFact['handle']> => {
    await backend.run(platform, 'browsers.request', { key, site: SECURE_HOST, reason: 'Sign in', after: 'Go on', signIn: true })
    const { handle } = await fact(key)
    expect(await page.evaluate(([r, h]) => window.pomade.agentPages.take(r, h), [ref(key), handle] as const)).toEqual({ taken: true })
    return handle
  }
  const title = async (key: string) => {
    const seen = (await page.evaluate((r) => window.pomade.agentPages.get(r), ref(key)))?.browser
    return seen?.state === 'open' ? seen.title : undefined
  }
  /** The profile where sign-ins stay holds none of an earlier one. */
  const signInAsAnn = async (key: string): Promise<void> => {
    await expect.poll(() => title(key)).toBe('Signed out')
    await page.evaluate(([r, url]) => window.pomade.agentPages.input(r, { kind: 'open', url }), [ref(key), `https://${SECURE_HOST}/sign-in`] as const)
    await expect.poll(() => title(key)).toBe('Signed in as Ann')
  }
  const signInUnkept = async (key: string): Promise<void> => {
    const handle = await takeToSignIn(key)
    await signInAsAnn(key)
    expect(
      await page.evaluate(([r, h, site]) => window.pomade.agentPages.giveBack(r, h, { site, keep: false }), [ref(key), handle, SECURE_HOST] as const)
    ).toEqual({ ok: true })
  }

  test('a sign-in the user does not keep serves that page alone', async () => {
    expect((await step('t1', 'navigate', { url: ACCOUNT })).text).toContain('Signed out')
    await signInUnkept('t1')
    expect(await page.evaluate(() => window.pomade.agentPages.signIns())).toEqual([])
    expect((await step('t1', 'navigate', { url: `${ACCOUNT}?again` })).text).toContain('Signed in as Ann')
    await step('t1', 'close', {})
    expect((await step('t1', 'navigate', { url: ACCOUNT })).text).toContain('Signed out')
    expect(await fact('t1')).not.toHaveProperty('offer')
    // Nor is it left in the profile where sign-ins stay, whether they answered for it or the page stopped first.
    const { handle } = await fact('t1')
    await takeToSignIn('t1')
    await signInAsAnn('t1')
    expect(await signOutsFile()).toBe(true)
    expect(await page.evaluate(([r, h]) => window.pomade.agentPages.stop(r, h), [ref('t1'), handle] as const)).toEqual({ ok: true })
    await expect.poll(signOutsFile).toBe(false)
    expect((await step('t1', 'navigate', { url: ACCOUNT })).text).toContain('Signed out')
    await signInUnkept('t1')
    expect(await page.evaluate(() => window.pomade.agentPages.signIns())).toEqual([])
    expect(await signOutsFile()).toBe(true)
  })

  const signOutsFile = () => fs.access(join(fixture.userDataDir, 'agent-pages', 'sign-outs.json')).then(() => true, () => false)

  test('quitting leaves no process, and the next start knows the pages as stopped', async () => {
    const before = await fact('t1')
    const { wakes } = await list()
    const pids = await app!.evaluate(({ app: electron }) => electron.getAppMetrics().map((m) => m.pid))
    expect(pids.length).toBeGreaterThan(3)
    await app!.close()
    app = null
    await expect.poll(() => pids.filter((pid) => alive(pid))).toEqual([])
    const pid = (await backend.lines('connected')).at(-1)!.pid
    await launch()
    await backend.connected(pid)
    expect(await fact('t1')).toMatchObject({ state: 'stopped', stopped: 'gone', quit: true, handle: before.handle, site: SECURE_HOST })
    expect((await list()).wakes).toEqual(wakes)
    expect(await step('t1', 'inspect', {})).toMatchObject({ reason: 'no-browser' })
    // The user opens it again.
    expect(await page.evaluate((r) => window.pomade.agentPages.reopen(r), { appId: APP, key: 't1' })).toMatchObject({ ok: true })
    expect(await fact('t1')).toMatchObject({ state: 'open', site: SECURE_HOST })
    // The sign-in they did not keep before the quit is gone, from the profile where sign-ins stay as well.
    await expect.poll(signOutsFile).toBe(false)
    expect((await step('t1', 'navigate', { url: ACCOUNT })).text).toContain('Signed out')
    await takeToSignIn('t1')
    await expect.poll(async () => (await page.evaluate((r) => window.pomade.agentPages.get(r), ref('t1')))?.browser).toMatchObject({ kept: true, title: 'Signed out' })
    await backend.run(platform, 'browsers.close', 't1')
    expect((await list()).browsers.map((b) => b.key)).toEqual(['t3'])
  })
})
