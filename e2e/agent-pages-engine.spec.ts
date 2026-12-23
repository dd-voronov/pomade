// modules: browser, core
// T-419 e2e — the page engine for agents: a page nobody sees paints, streams pictures, is read, takes
// real clicks and keys and is captured; each open has an empty profile of its own; closing a page and
// quitting Pomade end its processes. No feature of Pomade opens such a page here: the spec loads the
// engine into the main process itself (fixtures/agent-pages-probe.ts). The first test runs it in a bare
// Electron, without the switches that keep a Pomade under test awake.
// Set POMADE_TEST_SHOTS=<dir> for the captured pictures.

import { execFileSync, spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication } from '@playwright/test'

import type { HostBrowserPage } from '../src/main/agent-pages/ported/core/host'
import { launchAppPage } from './fixtures/app'
import { bundleForMain } from './fixtures/agent-pages-bundle'
import type { AgentPagesProbe, OpenOptions } from './fixtures/agent-pages-probe'
import { AgentPagesSite } from './fixtures/agent-pages-site'
import type { StandaloneResult } from './fixtures/agent-pages-standalone'
import { shotsDir } from './fixtures/shots'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const ELECTRON = resolve(__dirname, '../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
const RED = [200, 30, 30]
const GREEN = [20, 160, 60]

declare global {
  var __agentPages: AgentPagesProbe | undefined
}

/** The same colour, give or take what the stream changes: its pictures are JPEGs in the display's colours. */
const near = (colour: readonly number[] | undefined, wanted: readonly number[]): boolean =>
  !!colour && colour.every((c, i) => Math.abs(c - wanted[i]) <= 60)

async function keepShot(name: string, png: Buffer): Promise<void> {
  if (SHOTS) await fs.writeFile(join(SHOTS, name), png)
}

interface Process {
  pid: number
  parent: number
  started: string
}
function processes(): Process[] {
  return execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,lstart='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line))
    .filter((m) => m !== null)
    .map(([, pid, parent, started]) => ({ pid: Number(pid), parent: Number(parent), started }))
}
/** A process and everything below it. */
function family(root: number): Process[] {
  const all = processes()
  const found = all.filter((p) => p.pid === root)
  for (let i = 0; i < found.length; i++) found.push(...all.filter((p) => p.parent === found[i].pid))
  return found
}
const stillRunning = (then: Process[]): number[] => {
  const now = new Map(processes().map((p) => [p.pid, p.started]))
  return then.filter((p) => now.get(p.pid) === p.started).map((p) => p.pid)
}

test.describe('T-419 the page engine for agents', () => {
  const site = new AgentPagesSite()
  let bundles: string

  test.beforeAll(async () => {
    await site.start()
    bundles = await tempDir('pomade-agent-pages-')
  })

  test.afterAll(async () => {
    await site.stop()
    await fs.rm(bundles, { recursive: true, force: true })
  })

  test('a hidden page paints, streams, takes keys and is captured in a bare Electron', async () => {
    const main = await bundleForMain('agent-pages-standalone', bundles)
    const child = spawn(ELECTRON, [main, new URL(site.url()).origin, bundles], { stdio: 'ignore' })
    const code = await new Promise((done) => child.once('exit', done))
    expect(code).toBe(0)
    const result = JSON.parse(await fs.readFile(join(bundles, 'result.json'), 'utf8')) as StandaloneResult
    await keepShot('bare-electron.png', await fs.readFile(join(bundles, 'capture.png')))
    expect(result).toMatchObject({ visibility: 'visible', kept: 'Kept Nora', shown: [], dock: false })
    expect(result.drawn).toBeGreaterThan(20)
    expect(result.ticks).toBeGreaterThan(50)
    expect(result.streamed).toBeGreaterThan(5)
    expect(near(result.before, RED), `before: ${String(result.before)}`).toBe(true)
    expect(near(result.after, GREEN), `after: ${String(result.after)}`).toBe(true)
    expect(result.capture).toMatchObject({ width: 1280, height: 800 })
    expect(near(result.capture?.colour, GREEN)).toBe(true)
  })

  test.describe('in Pomade', () => {
    let fixture: Fixture
    let app: ElectronApplication

    test.beforeAll(async () => {
      const probe = await bundleForMain('agent-pages-probe', bundles)
      fixture = await createFixtureWorkspace()
      ;({ app } = await launchAppPage(fixture))
      // Playwright answers every dialog itself unless somebody listens; these are the engine's to answer.
      app.context().on('dialog', () => undefined)
      await app.evaluate((_electron, file) => {
        const load = process.getBuiltinModule('node:module').createRequire(file)
        const { AgentPagesProbe: Probe } = load(file) as { AgentPagesProbe: new () => AgentPagesProbe }
        globalThis.__agentPages = new Probe()
      }, probe)
    })

    test.afterAll(async () => {
      await app?.close()
      await fixture?.cleanup()
    })

    /** Call one of the probe's own functions. */
    const probe = <K extends keyof AgentPagesProbe>(
      name: K,
      ...args: AgentPagesProbe[K] extends (...a: infer A) => unknown ? A : never
    ): Promise<AgentPagesProbe[K] extends (...a: never[]) => infer R ? Awaited<R> : never> =>
      app.evaluate(
        (_electron, call) => {
          const probes = globalThis.__agentPages as unknown as Record<string, (...a: unknown[]) => unknown>
          return probes[call.name](...call.args)
        },
        { name: name as string, args: args as unknown[] }
      ) as never
    /** Call a function of the engine's page. */
    const drive = <K extends keyof HostBrowserPage>(
      id: number,
      name: K,
      ...args: NonNullable<HostBrowserPage[K]> extends (...a: infer A) => unknown ? A : never
    ): Promise<NonNullable<HostBrowserPage[K]> extends (...a: never[]) => infer R ? Awaited<R> : never> =>
      app.evaluate(
        (_electron, call) => {
          const page = globalThis.__agentPages!.engine(call.id) as unknown as Record<string, (...a: unknown[]) => unknown>
          return page[call.name](...call.args)
        },
        { id, name: name as string, args: args as unknown[] }
      ) as never
    const open = async (path = '/', options: Partial<OpenOptions> = {}): Promise<number> => {
      const id = await probe('open', { origins: [new URL(site.url()).origin, new URL(site.url('/', true)).origin], ...options })
      expect(await drive(id, 'load', site.url(path))).toEqual({ ok: true, status: 200 })
      return id
    }
    const text = (id: number, element: string): Promise<unknown> =>
      probe('read', id, `document.getElementById(${JSON.stringify(element)}).textContent`)
    const told = async (id: number, what: string): Promise<unknown[]> => (await probe('told', id, what)).map((t) => t.detail)
    const onScreen = (): Promise<string[]> => app.evaluate(() => globalThis.__agentPages!.shown)

    test('a page is read, clicked, typed into, watched and captured, and no window shows', async () => {
      const id = await open()
      await probe('watch', id)
      await expect.poll(async () => near((await probe('stream', id, 50, 50))?.colour, RED)).toBe(true)

      await drive(id, 'focus', await probe('find', id, 'textbox', 'Your name'))
      await drive(id, 'insertText', 'Nora')
      await probe('click', id, 'button', 'Keep name')
      await expect.poll(() => text(id, 'kept')).toBe('Kept Nora')
      expect(await drive(id, 'choose', await probe('find', id, 'combobox', 'Seed'), 'Pea')).toEqual({ kind: 'chosen' })
      expect(await probe('read', id, `document.getElementById('seed').value`)).toBe('Pea')
      const hint = await drive(id, 'box', await probe('find', id, 'button', 'Hover me'))
      await drive(id, 'hover', { x: hint!.x + 5, y: hint!.y + 5 })
      await expect.poll(() => probe('read', id, 'hovered')).toBe(1)

      await expect.poll(async () => near((await probe('stream', id, 50, 50))?.colour, GREEN)).toBe(true)
      expect(await probe('stream', id, 50, 50)).toMatchObject({ width: 1280, height: 800 })
      const seen = await probe('capture', id, { fullPage: false }, 50, 50)
      expect(seen).toMatchObject({ width: 1280, height: 800 })
      expect(near(seen?.colour, GREEN)).toBe(true)
      await keepShot('in-pomade.png', Buffer.from(seen!.png, 'base64'))
      const whole = await probe('capture', id, { fullPage: true }, 50, 50)
      expect(whole).toMatchObject({ width: 1280, height: 3000 })
      const button = await probe('capture', id, { fullPage: false, target: await probe('find', id, 'button', 'Keep name') }, 1, 1)
      expect(button!.width).toBeLessThan(200)
      expect(button!.height).toBeLessThan(60)

      expect(await drive(id, 'title')).toBe('Seed shop')
      expect(await told(id, 'console error')).toContain('the shop is out of beans')
      expect((await told(id, 'network')).length).toBeGreaterThan(0)
      expect(await probe('state', id)).toMatchObject({ visible: false, focused: false })
      expect(await onScreen()).toEqual([])
      expect(await app.evaluate(({ app: a }) => a.dock?.isVisible())).toBe(false)
      await probe('close', id)
    })

    test('a page scrolls, takes the Owner’s own input and another size', async () => {
      const id = await open()
      const top = (): Promise<unknown> => probe('read', id, 'Math.round(scrollY)')
      await drive(id, 'scroll', 'down')
      expect(await top()).toBeGreaterThan(300)
      await drive(id, 'scroll', 'bottom')
      await expect.poll(top).toBe(2200)
      await drive(id, 'scroll', 'top')
      await expect.poll(top).toBe(0)
      const far = await drive(id, 'box', await probe('find', id, 'StaticText', 'End of the shop'))
      expect(far!.y).toBeLessThan(800)
      expect(await top()).toBeGreaterThan(1800)
      await drive(id, 'scroll', 'top')

      const slider = (await drive(id, 'box', await probe('find', id, 'slider', 'Amount')))!
      const y = slider.y + slider.height / 2
      const mouse = { kind: 'pointer', y, button: 'left', clickCount: 1, modifiers: 0 } as const
      await drive(id, 'input', { ...mouse, type: 'down', x: slider.x + 10 })
      await drive(id, 'input', { ...mouse, type: 'move', x: slider.x + slider.width / 2 })
      await drive(id, 'input', { ...mouse, type: 'up', x: slider.x + slider.width / 2 })
      await expect.poll(async () => Number(await probe('read', id, `document.getElementById('bar').value`))).toBeGreaterThan(40)
      await drive(id, 'focus', await probe('find', id, 'textbox', 'Your name'))
      const key = { kind: 'key', key: 'n', code: 'KeyN', keyCode: 78, modifiers: 0 } as const
      await drive(id, 'input', { ...key, type: 'down', text: 'n' })
      await drive(id, 'input', { ...key, type: 'up' })
      await expect.poll(() => probe('read', id, `document.getElementById('name').value`)).toBe('n')
      // A paste that brings other words than this Mac's clipboard holds types them.
      await app.evaluate(({ clipboard }) => {
        clipboard.readText = () => Promise.resolve('held here')
      })
      await drive(id, 'input', { ...key, key: 'v', code: 'KeyV', keyCode: 86, modifiers: 4, type: 'down', command: 'paste', clipboard: 'ora' })
      await expect.poll(() => probe('read', id, `document.getElementById('name').value`)).toBe('nora')
      await drive(id, 'input', { kind: 'wheel', x: 600, y: 400, deltaX: 0, deltaY: 200, modifiers: 0 })
      await expect.poll(top).toBe(200)

      await probe('watch', id)
      await drive(id, 'resize', { width: 700, height: 500 })
      expect(await probe('read', id, '[innerWidth, innerHeight]')).toEqual([700, 500])
      await expect.poll(async () => (await probe('stream', id, 5, 5))?.width).toBe(700)
      await probe('close', id)
    })

    test('each open starts empty, apart from the browser tabs and from Pomade', async () => {
      const first = await open()
      await drive(first, 'focus', await probe('find', first, 'textbox', 'Your name'))
      await drive(first, 'insertText', 'Nora')
      await probe('click', first, 'button', 'Keep name')
      await expect.poll(() => text(first, 'kept')).toBe('Kept Nora')
      expect(await probe('read', first, 'document.cookie')).toBe('visitor=nora')

      const second = await probe('open', { origins: [new URL(site.url()).origin] })
      const from = site.requests.length
      await drive(second, 'load', site.url('/next'))
      expect(site.requests[from].cookie).toBe('')
      expect(await probe('read', second, 'localStorage.length')).toBe(0)
      for (const id of [first, second]) expect(await probe('state', id)).toMatchObject({ stored: null, apart: true })
      const kept = await app.evaluate(async ({ session }) =>
        (await Promise.all([session.defaultSession, session.fromPartition('persist:browser')].map((s) => s.cookies.get({})))).flat()
      )
      expect(kept.filter((c) => c.name === 'visitor')).toEqual([])

      expect(await text(first, 'bridge')).toBe('undefined undefined undefined')
      const agent = site.requests[from].userAgent
      expect(agent).toMatch(/^Mozilla\/5\.0 .*Chrome\/\S+ Safari\/\S+$/)
      expect(agent).not.toMatch(/electron|pomade/i)
      // Off this Mac only through the guard; what the rules refuse is never asked for.
      expect(await app.evaluate(() => globalThis.__agentPages!.guarded)).toContain('pictures.invalid:443')
      expect(await drive(second, 'load', 'https://elsewhere.invalid/')).toMatchObject({ ok: false })
      expect(await app.evaluate(() => globalThis.__agentPages!.guarded)).not.toContain('elsewhere.invalid:443')
      await probe('close', first)
      await probe('close', second)
    })

    test('a frame of another site is read and used in its own process', async () => {
      const id = await open('/frames')
      await expect.poll(() => probe('find', id, 'textbox', 'Card name').catch(() => 0)).toBeGreaterThan(0)
      await drive(id, 'focus', await probe('find', id, 'textbox', 'Card name'))
      await drive(id, 'insertText', 'Nora')
      await probe('click', id, 'button', 'Pay')
      await expect.poll(async () => (await drive(id, 'nodes')).some((n) => n.name === 'Paid by Nora')).toBe(true)
      const pids = await app.evaluate(
        ({ webContents }, page) => webContents.fromId(page)!.mainFrame.framesInSubtree.map((f) => f.osProcessId),
        id
      )
      expect(new Set(pids).size).toBe(2)
      await probe('close', id)
    })

    test('dialogs, a wanted file, a download and refused permissions never show a window', async () => {
      const downloads = await tempDir('pomade-agent-downloads-')
      const id = await open('/', { answer: 'Pea', downloads })
      await probe('click', id, 'button', 'Say hello')
      await expect.poll(() => text(id, 'answer')).toBe('Said')
      await probe('click', id, 'button', 'Ask me')
      await expect.poll(() => text(id, 'answer')).toBe('Answer: Pea')
      expect(await told(id, 'dialog')).toEqual([
        { kind: 'alert', message: 'Hello', text: '' },
        { kind: 'prompt', message: 'Which seed?', text: 'Bean' }
      ])

      await probe('click', id, 'button', 'Add a file')
      await expect.poll(async () => (await told(id, 'file asked')).length).toBe(1)
      const [asked] = (await told(id, 'file asked')) as { target: number; multiple: boolean }[]
      const file = join(downloads, 'order.txt')
      await fs.writeFile(file, 'two beans')
      await drive(id, 'setFiles', asked.target, [file])
      await expect.poll(() => text(id, 'answer')).toBe('order.txt: two beans')

      await probe('click', id, 'link', 'Price list')
      await expect.poll(() => told(id, 'downloaded')).toEqual([{ state: 'completed', bytes: 7 }])
      expect(await fs.readFile(join(downloads, 'list.csv'), 'utf8')).toBe('Bean,2\n')

      await probe('click', id, 'button', 'Camera')
      await expect.poll(() => text(id, 'camera-answer')).toBe('NotAllowedError')
      expect(await told(id, 'ask')).toEqual([{ kind: 'camera', url: new URL(site.url()).origin }])
      await probe('click', id, 'button', 'Copy the order')
      await expect.poll(() => text(id, 'write-answer')).toBe('NotAllowedError')

      expect(await onScreen()).toEqual([])
      await probe('close', id)
      await fs.rm(downloads, { recursive: true, force: true })
    })

    test('a second page joins the first; a sent form is never sent again', async () => {
      const id = await open('/', { popups: true })
      await probe('click', id, 'link', 'More seeds')
      await expect.poll(async () => (await told(id, 'popup opened')).length).toBe(1)
      const [second] = (await told(id, 'popup opened')) as number[]
      await expect.poll(() => drive(second, 'title')).toBe('More seeds')
      const request = site.requests.filter((r) => r.path === '/more').at(-1)!
      expect(request.cookie).toBe('visitor=nora')
      expect(request.userAgent).not.toMatch(/electron|pomade/i)
      expect(await probe('state', second)).toMatchObject({ visible: false, stored: null })
      await probe('close', second)

      await probe('click', id, 'button', 'Send order')
      await expect.poll(() => drive(id, 'title')).toBe('Order taken')
      expect(await drive(id, 'reload')).toEqual({ ok: false, code: 'form-resend' })
      expect(site.requests.filter((r) => r.path === '/order')).toHaveLength(1)
      expect(await drive(id, 'history', 'back')).toEqual({ ok: true })
      expect(await drive(id, 'title')).toBe('Seed shop')
      expect(await drive(id, 'reload')).toEqual({ ok: true })
      expect(await onScreen()).toEqual([])
      await probe('close', id)
    })

    test('a page that dies says so, and a closed page’s processes end', async () => {
      const [dying, id] = [await open(), await open('/frames')]
      const { pid } = await probe('state', dying)
      process.kill(pid, 'SIGKILL')
      await expect.poll(async () => (await told(dying, 'gone')).length).toBe(1)
      await probe('close', dying)

      const pids = await app.evaluate(
        ({ webContents }, page) => webContents.fromId(page)!.mainFrame.framesInSubtree.map((f) => f.osProcessId),
        id
      )
      const running = processes().filter((p) => pids.includes(p.pid))
      expect(running).toHaveLength(2)
      await probe('close', id)
      await expect.poll(() => stillRunning(running)).toEqual([])
    })

    test('quitting Pomade with open pages, one that minds leaving, leaves no process behind', async () => {
      const ids = [await open(), await open('/frames')]
      await probe('click', ids[0], 'button', 'Mind leaving')
      const main = app.process().pid!
      const all = family(main)
      const pages = await Promise.all(ids.map((id) => probe('state', id)))
      for (const { pid } of pages) expect(all.map((p) => p.pid)).toContain(pid)
      const gone = new Promise((done) => app.process().once('exit', done))
      await app.evaluate(({ app: a }) => a.quit())
      await gone
      await expect.poll(() => stillRunning(all)).toEqual([])
    })
  })
})
