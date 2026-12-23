// modules: browser, core
// T-420 e2e — the rules for agents' pages over the real engine and the real connection guard: an agent
// opens a page, reads its outline, clicks by reference and saves a picture; an old reference and a
// private address are refused; while the user holds the page the agent's commands refuse, and it is told
// when the page comes back. The engine's user agent does not reach the Owner's browser tabs.
// No feature of Pomade uses the rules here: the spec loads them into the main process itself
// (fixtures/agent-pages-rules.ts). Set POMADE_TEST_SHOTS=<dir> for the saved picture.

import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { launchAppPage } from './fixtures/app'
import { bundleForMain } from './fixtures/agent-pages-bundle'
import type { RulesUnderTest } from './fixtures/agent-pages-rules'
import { AgentPagesSite } from './fixtures/agent-pages-site'
import { goTo, newBrowserTab, runInPage } from './fixtures/browser-pages'
import { shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const TASK = 't1'

async function keepShot(name: string, png: Buffer): Promise<void> {
  if (SHOTS) await fs.writeFile(join(SHOTS, name), png)
}

declare global {
  var __agentRules: RulesUnderTest | undefined
}

test.describe('T-420 the rules for agents’ pages', () => {
  const site = new AgentPagesSite()
  let folder: string
  let bundle: string
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async () => {
    await site.start()
    folder = await tempDir('pomade-agent-rules-')
    bundle = await bundleForMain('agent-pages-rules', folder)
    fixture = await createFixtureWorkspace()
    ;({ app, page } = await launchAppPage(fixture))
    // Playwright answers every dialog itself unless somebody listens; these are the rules' to answer.
    app.context().on('dialog', () => undefined)
  })

  test.afterAll(async () => {
    await app?.evaluate(() => globalThis.__agentRules?.browsers.closeAll())
    await app?.close()
    await site.stop()
    await fixture?.cleanup()
    await fs.rm(folder, { recursive: true, force: true })
  })

  type Agent = ReturnType<RulesUnderTest['browsers']['forTask']>
  type Answer = Awaited<ReturnType<Agent['inspect']>>
  /** One command of the agent's. */
  const agent = <K extends 'navigate' | 'inspect' | 'act' | 'capture'>(name: K, input: Parameters<Agent[K]>[0]): Promise<Answer> =>
    app.evaluate(
      (_electron, call) => {
        const own = globalThis.__agentRules!.browsers.forTask(call.task) as unknown as Record<string, (input: unknown) => Promise<Answer>>
        return own[call.name](call.input)
      },
      { task: TASK, name: name as string, input: input as unknown }
    )
  const refOf = (answer: Answer, element: string): string => {
    const at = answer.text.indexOf(`${element} [`)
    expect(at, answer.text).toBeGreaterThan(-1)
    return answer.text.slice(at).match(/\[(g\d+:e\d+)\]/)![1]
  }
  const fact = () => app.evaluate((_electron, task) => globalThis.__agentRules!.browsers.fact(task), TASK)

  test('the engine’s user agent stays away from the Owner’s browser tabs', async () => {
    const alpha = fixture.projects.alpha
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
    const userAgents = () =>
      app.evaluate(({ app: a, session }) => ({
        fallback: a.userAgentFallback,
        tabs: session.fromPartition('persist:browser').getUserAgent()
      }))
    const visit = async (path: string): Promise<{ sent: string; read: string }> => {
      const tab = await newBrowserTab(page, alpha)
      await goTo(page, site.url(path))
      await expect.poll(() => runInPage(app, page, tab, 'location.pathname + document.readyState')).toBe(`${path}complete`)
      const read = await runInPage<string>(app, page, tab, 'navigator.userAgent')
      return { sent: site.requests.filter((r) => r.path === path).at(-1)!.userAgent, read }
    }
    const before = await userAgents()
    const early = await visit('/next')
    expect(early).toEqual({ sent: before.tabs, read: before.tabs })

    await app.evaluate(
      async (_electron, { file, folder: to }) => {
        const load = process.getBuiltinModule('node:module').createRequire(file)
        const { startRules } = load(file) as { startRules: (folder: string) => Promise<RulesUnderTest> }
        globalThis.__agentRules = await startRules(to)
      },
      { file: bundle, folder }
    )
    const after = await userAgents()
    expect(before.fallback).toContain('Electron/')
    expect(after.fallback).not.toContain('Electron/')
    expect(after.tabs).toBe(before.tabs)
    expect(await visit('/more')).toEqual(early)
  })

  test('an agent opens, reads and clicks a page, and what the rules forbid is refused', async () => {
    const opened = await agent('navigate', { url: site.url() })
    expect(opened.refused).toBeUndefined()
    expect(opened.text).toContain('Seed shop')
    const look = await agent('inspect', {})
    const name = refOf(look, 'textbox "Your name"')
    // The guard looked the picture's site up, so the page is signed in to it.
    await expect
      .poll(async () => opened.text + look.text + (await agent('inspect', {})).text)
      .toContain('Could not find what the page asked for: pictures.invalid')

    expect((await agent('act', { action: 'type', ref: name, text: 'Nora' })).refused).toBeUndefined()
    await agent('act', { action: 'click', ref: refOf(look, 'button "Keep name"') })
    expect((await agent('inspect', {})).text).toContain('Kept Nora')

    const shot = await agent('capture', { name: 'shop' })
    expect(shot.picture).toMatchObject({ width: 1280, height: 800 })
    expect(shot.picture!.path.startsWith(join(folder, TASK))).toBe(true)
    const png = await fs.readFile(shot.picture!.path)
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    await keepShot('shop.png', png)

    const requests = site.requests.length
    const refusedAddress = await agent('navigate', { url: 'https://192.168.1.1/' })
    expect(refusedAddress).toMatchObject({ refused: 'refused' })
    expect(refusedAddress.text).toContain('an address on a private network')
    expect(site.requests).toHaveLength(requests)

    await agent('navigate', { url: site.url('/next') })
    const stale = await agent('act', { action: 'click', ref: name })
    expect(stale).toMatchObject({ refused: 'refused' })
    expect(stale.text).toContain(`${name} is from`)
  })

  test('while the user holds the page the agent’s commands refuse, until it comes back', async () => {
    await agent('navigate', { url: site.url() })
    const old = refOf(await agent('inspect', {}), 'button "Keep name"')
    /** Run in the page by Electron, apart from the engine. */
    const inShop = (script: string): Promise<unknown> =>
      app.evaluate(
        ({ webContents }, { url, code }) => {
          const shop = webContents.getAllWebContents().find((each) => each.getURL() === url)
          return shop?.executeJavaScript(code)
        },
        { url: site.url(), code: script }
      )
    const press = async (x: number, y: number): Promise<void> => {
      for (const type of ['down', 'up'] as const) {
        const result = await app.evaluate(
          (_electron, { task, input }) => globalThis.__agentRules!.browsers.captainInput(task, input),
          { task: TASK, input: { kind: 'pointer', type, x, y, button: 'left', clickCount: 1, modifiers: 0 } as const }
        )
        expect(result).toEqual({ ok: true })
      }
    }
    const taken = await app.evaluate((_electron, task) => globalThis.__agentRules!.browsers.takeControl(task), TASK)
    expect(taken).toEqual({ ok: true })
    for (const refused of [
      await agent('inspect', {}),
      await agent('act', { action: 'click', ref: old }),
      await agent('navigate', { url: site.url('/next') }),
      await agent('capture', {})
    ]) {
      expect(refused).toMatchObject({ refused: 'refused', held: 'captain' })
      expect(refused.text).toContain("The user has control of this task's browser")
    }
    expect(await fact()).toMatchObject({ state: 'open', control: 'captain', url: site.url() })

    await inShop(`addEventListener('click', (e) => { window.pressed = [e.isTrusted, e.clientX, e.clientY] }); 0`)
    await press(20, 30)
    await expect.poll(() => inShop('window.pressed')).toEqual([true, 20, 30])
    const back = await app.evaluate((_electron, task) => {
      const { browsers } = globalThis.__agentRules!
      const open = browsers.fact(task)
      if (open?.state !== 'open') throw new Error('no page is open')
      return browsers.returnControl(task, { session: browsers.session, generation: open.generation! })
    }, TASK)
    expect(back).toEqual({ ok: true })
    expect(await app.evaluate(() => globalThis.__agentRules!.returned)).toEqual([TASK])
    const look = await agent('inspect', {})
    expect(look.text).toContain('The user returned control of this browser')
    expect(await agent('act', { action: 'click', ref: old })).toMatchObject({ refused: 'refused' })
    expect((await agent('act', { action: 'click', ref: refOf(look, 'button "Keep name"') })).refused).toBeUndefined()
  })

  test('a page the user signs in on opens in the lasting profile, and reaches its guard too', async () => {
    await agent('navigate', { url: site.url() })
    const taken = await app.evaluate(
      async (_electron, { task, host }) => {
        const { browsers } = globalThis.__agentRules!
        const asked = await browsers.requestHelp(task, { site: host, reason: 'The shop needs your account', after: 'read the order', signIn: true })
        return asked.ok ? { ...(await browsers.takeControl(task, asked.handle)), handle: asked.handle } : asked
      },
      { task: TASK, host: new URL(site.url()).host }
    )
    expect(taken).toMatchObject({ ok: true })
    expect(await fact()).toMatchObject({ control: 'captain', kept: true, url: site.url() })
    const back = await app.evaluate(
      (_electron, { task, handle }) => globalThis.__agentRules!.browsers.returnControl(task, handle),
      { task: TASK, handle: (taken as { handle: { session: string; generation: number } }).handle }
    )
    expect(back).toEqual({ ok: true })
    // What the page asked for while the user held it is not told; loaded again, its picture is.
    const again = await agent('navigate', { go: 'reload' })
    expect(await fact()).toMatchObject({ kept: true })
    await expect
      .poll(async () => again.text + (await agent('inspect', {})).text)
      .toContain('Could not find what the page asked for: pictures.invalid')
    expect(await app.evaluate(() => globalThis.__agentRules!.shown)).toEqual([])
  })
})
