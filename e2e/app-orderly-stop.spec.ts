// modules: core
// T-411 e2e — an app's backend stops in order (docs/HOST-API.md §2 "Backends"). At quit Pomade answers
// a backend until it has exited, lets no new client in, and stops the ones that call others first, so a
// last report still finds the app it is for; one that ignores SIGTERM is killed after its time and
// Pomade quits. The same time holds at removal, update and workspace switch. `app.backend` tells who
// started and stopped. The quit question counts the agents a backend reports. Long-lived child
// processes → heavy project.

import { execFileSync } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { HostClient } from 'pomade-kit/sdk'

import { firstAppWindow, launchApp } from './fixtures/app'
import { alive } from './fixtures/keeper'
import { buildLifeApp, LifeBackend, type LifeAppOptions } from './fixtures/life-app'
import { saveShot, shotsDir } from './fixtures/shots'
import { appKeyOf, clientAs, connectAs, socketPathOf, waitForSocket } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const POMADE_BIN = resolve(__dirname, '../bin/pomade')

/** A Pomade with life apps, linked or installed. */
class Stand {
  app: ElectronApplication | null = null
  page!: Page
  tmp!: string
  fixture!: Fixture
  readonly backends = new Map<string, LifeBackend>()

  async prepare(): Promise<void> {
    this.fixture = await createFixtureWorkspace()
    this.tmp = await tempDir('pomade-stop-')
  }

  backend(id: string): LifeBackend {
    let b = this.backends.get(id)
    if (!b) this.backends.set(id, (b = new LifeBackend(this.fixture.userDataDir, id)))
    return b
  }

  async build(id: string, options: LifeAppOptions = {}): Promise<string> {
    return buildLifeApp(join(this.tmp, `${id}-${options.version ?? '1.0.0'}`), id, options)
  }

  pomade(...args: string[]): string {
    return execFileSync(POMADE_BIN, ['apps', ...args], { env: { ...process.env, POMADE_USER_DATA: this.fixture.userDataDir }, encoding: 'utf8' })
  }

  async install(id: string, options: LifeAppOptions = {}): Promise<void> {
    this.pomade('install', await this.build(id, options))
  }

  async launch(env: Record<string, string> = {}): Promise<void> {
    this.app = await launchApp(this.fixture, env)
    this.page = await firstAppWindow(this.app)
    await expect(this.page.getByTestId('app-shell')).toBeVisible()
  }

  async cleanup(): Promise<void> {
    await this.app?.close().catch(() => undefined)
    for (const b of this.backends.values()) await b.kill()
    await this.fixture?.cleanup()
    if (this.tmp) await fs.rm(this.tmp, { recursive: true, force: true })
  }
}

test.describe('T-411 quit', () => {
  const stand = new Stand()

  test.beforeAll(() => stand.prepare())

  test.afterAll(() => stand.cleanup())

  test('a backend that saves for 5 s and calls Pomade meanwhile finishes, and its last word reaches the app it calls; one that refuses is killed after its time; a second quit does not cut it short', async () => {
    test.slow()
    // `agents-life` sorts first and would be gone first if all were told at once.
    await stand.install('agents-life', { subscribe: ['app.backend'] })
    await stand.install('crew-life', { calls: ['agents-life'], stopGraceMs: 9000, settleMs: 5000, tells: 'agents-life' })
    await stand.install('stuck-life', { refuses: true, stopGraceMs: 1000 })
    const [agents, crew, stuck] = ['agents-life', 'crew-life', 'stuck-life'].map((id) => stand.backend(id))
    await stand.launch()
    const pids = [await agents.connected(), await crew.connected(), await stuck.connected()]
    const { userDataDir } = stand.fixture
    const key = await appKeyOf(userDataDir, 'crew-life')
    expect(key).not.toBe('')

    const asked = Date.now()
    const closing = stand.app!.waitForEvent('close')
    await stand.app!.evaluate(({ app }) => app.quit())
    await expect.poll(async () => (await crew.lines('saved')).length, { timeout: 10_000 }).toBeGreaterThan(2)
    // A quit asked again and a click on the Dock icon change nothing: no early end, no new window.
    const windows = await stand.app!.evaluate(({ app, BrowserWindow }) => {
      app.quit()
      app.emit('activate')
      return BrowserWindow.getAllWindows().length
    })
    expect(windows).toBe(0)
    // Nobody new is let in while the backends settle.
    expect((await connectAs(userDataDir, 'crew-life')).status).toBe('not-running')
    expect(existsSync(socketPathOf(userDataDir))).toBe(false)
    await closing
    stand.app = null
    expect(Date.now() - asked).toBeLessThan(15_000)

    const saved = await crew.lines('saved')
    expect(saved).toHaveLength(20)
    expect(saved.filter((l) => l.ok !== true)).toEqual([])
    expect((await crew.lines('told')).map((l) => l.ok)).toEqual([true])
    expect(await crew.lines('exit')).toHaveLength(1)
    const state = JSON.parse(await fs.readFile(join(userDataDir, 'app-state', 'crew-life', 'state.json'), 'utf8')) as { saved: number }
    expect(state.saved).toBe(19)

    // Agents was told to stop only once Crew was gone.
    const [noted] = await agents.lines('noted')
    const [term] = await agents.lines('term')
    const [exit] = await crew.lines('exit')
    expect(noted).toMatchObject({ from: 'crew-life', params: { done: true } })
    expect(term.at).toBeGreaterThanOrEqual(exit.at)
    const heard = (await agents.lines('event')).filter((l) => (l.payload as { state: string }).state === 'stopped')
    expect(heard.map((l) => l.payload)).toEqual([
      { app: 'stuck-life', state: 'stopped' },
      { app: 'crew-life', state: 'stopped' }
    ])
    expect(heard[1].at).toBeGreaterThanOrEqual(exit.at)

    // The one that refused had its second, no more.
    const [refused] = await stuck.lines('term')
    expect(heard[0].at - refused.at).toBeGreaterThanOrEqual(900)
    expect(heard[0].at - refused.at).toBeLessThan(3000)
    expect(pids.map(alive)).toEqual([false, false, false])
  })
})

test.describe('T-411 the time to stop at removal, update and workspace switch; app.backend', () => {
  test.describe.configure({ mode: 'serial' })
  const stand = new Stand()
  let other: Fixture
  /** What the watcher heard of `id`, since `from`. */
  const heard = async (id: string, from = 0): Promise<unknown[]> =>
    (await stand.backend('watch-life').lines('event'))
      .map((l) => l.payload as { app: string; state: string })
      .filter((p) => p.app === id)
      .slice(from)
      .map((p) => p.state)

  test.beforeAll(async () => {
    await stand.prepare()
    other = await createFixtureWorkspace()
    await stand.install('watch-life', { subscribe: ['app.backend'] })
    await stand.launch()
    await stand.backend('watch-life').connected()
  })

  test.afterAll(async () => {
    await stand.cleanup()
    await other?.cleanup()
  })

  /** How the process `pid` of a backend ended: its calls answered and refused after SIGTERM, and whether
   *  it exited by itself. */
  async function ending(b: LifeBackend, pid: number): Promise<{ answered: number; refused: number; exited: boolean }> {
    const lines = (await b.lines()).filter((l) => l.pid === pid)
    const saved = lines.filter((l) => l.what === 'saved')
    const answered = saved.filter((l) => l.ok === true).length
    return { answered, refused: saved.length - answered, exited: lines.some((l) => l.what === 'exit') }
  }
  const SETTLED = { answered: 16, refused: 0, exited: true }

  test('an update waits for the running version\'s own time, then starts the new one', async () => {
    const b = stand.backend('slow-life')
    await stand.install('slow-life', { version: '1.0.0', stopGraceMs: 8000, settleMs: 4000 })
    const first = await b.connected()
    await stand.install('slow-life', { version: '1.1.0', settleMs: 4000 })
    const second = await b.connected(first)
    expect(await ending(b, first)).toEqual(SETTLED)
    expect((await b.lines('connected')).map((l) => l.version)).toEqual(['1.0.0', '1.1.0'])
    await expect.poll(() => heard('slow-life')).toEqual(['started', 'stopped', 'started'])

    // 1.1.0 asks for no time of its own: 3 s, not enough for its work.
    await stand.install('slow-life', { version: '1.2.0', stopGraceMs: 8000, settleMs: 4000 })
    await b.connected(second)
    const cut = await ending(b, second)
    expect(cut).toMatchObject({ refused: 0, exited: false })
    expect(cut.answered).toBeGreaterThan(8)
  })

  test('a crash is told too', async () => {
    const b = stand.backend('slow-life')
    const pid = await b.connected()
    const before = (await heard('slow-life')).length
    process.kill(pid, 'SIGKILL')
    await b.connected(pid)
    await expect.poll(() => heard('slow-life', before)).toEqual(['stopped', 'started'])
  })

  test('a workspace switch waits for it', async () => {
    const b = stand.backend('slow-life')
    const pid = await b.connected()
    await stand.app!.evaluate(({ Menu }, root) => {
      process.env.POMADE_PICK_ROOT = root
      Menu.getApplicationMenu()?.getMenuItemById('menu-change-workspace')?.click()
    }, other.workspaceRoot)
    await b.connected(pid)
    expect(await ending(b, pid)).toEqual(SETTLED)
  })

  test('a removed app\'s backend is answered until it has exited', async () => {
    const b = stand.backend('slow-life')
    const pid = await b.connected()
    const before = (await heard('slow-life')).length
    stand.pomade('remove', 'slow-life')
    await expect.poll(() => alive(pid), { timeout: 15_000 }).toBe(false)
    expect(await ending(b, pid)).toEqual(SETTLED)
    await expect.poll(() => heard('slow-life', before)).toEqual(['stopped'])
  })
})

test.describe('T-411 the quit question counts the agents a backend reports', () => {
  test.describe.configure({ mode: 'serial' })
  const stand = new Stand()
  let platform: HostClient
  const CREWMATE = { label: 'crewmate', labelMany: 'crewmates' }

  const question = async (): Promise<string> => {
    await stand.app!.evaluate(({ app }) => app.quit())
    const dialog = stand.page.getByTestId('quit-confirm')
    await expect(dialog).toBeVisible()
    return (await dialog.locator('p').textContent()) ?? ''
  }
  const cancel = async (): Promise<void> => {
    await stand.page.getByTestId('quit-cancel').click()
    await expect(stand.page.getByTestId('quit-confirm')).toHaveCount(0)
  }

  test.beforeAll(async () => {
    await stand.prepare()
    const configPath = join(stand.fixture.workspaceRoot, '.pomade/workspace.json')
    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as { groups: unknown[] }
    config.groups = [{ id: 'g-tools', name: 'Tools', order: 0 }, { id: 'g-notes', name: 'Notes', order: 1 }]
    await fs.writeFile(configPath, JSON.stringify(config, null, 2))
    await stand.install('crew-life')
    await stand.install('desk-life')
    await stand.launch({ POMADE_TEST_QUIT_CONFIRM: '1' })
    await stand.backend('crew-life').connected()
    await stand.backend('desk-life').connected()
    await waitForSocket(stand.fixture.userDataDir)
    platform = await clientAs(stand.fixture.userDataDir, 'pomade')
  })

  test.afterAll(async () => {
    platform?.close()
    if (stand.app) {
      const closing = stand.app.waitForEvent('close')
      await stand.page?.evaluate(() => window.pomade.app.confirmQuit()).catch(() => undefined)
      await closing
      stand.app = null
    }
    await stand.cleanup()
  })

  test('crewmates by project and first mates by group, from two apps, in the sentence of the tabs\' ones', async () => {
    const { alpha, beta } = stand.fixture.projects
    const mate = (group: string) => ({ place: { group }, label: 'first mate', labelMany: 'first mates' })
    await stand.backend('crew-life').run(platform, 'work.report', {
      agents: [{ place: { project: beta }, ...CREWMATE }, { place: { project: alpha }, ...CREWMATE }, mate('g-notes'), mate('g-tools')]
    })
    await stand.backend('desk-life').run(platform, 'work.report', { agents: [{ place: { project: alpha }, ...CREWMATE }] })
    expect(await question()).toBe(
      '3 crewmates are in the middle of work: 2 in Alpha, 1 in Beta. So are the first mates of Tools and Notes. They are cut off, and you can continue them after the next start.'
    )
    await saveShot(SHOTS, stand.page, 't411-quit-reported')
    await cancel()
  })

  test('a report replaces the one before; one of a backend that is gone counts nothing', async () => {
    const { alpha } = stand.fixture.projects
    await stand.backend('crew-life').run(platform, 'work.report', { agents: [] })
    expect(await question()).toBe(
      '1 crewmate is in the middle of work: 1 in Alpha. It is cut off, and you can continue it after the next start.'
    )
    await cancel()
    await expect(stand.backend('desk-life').run(platform, 'work.report', { agents: [{ place: { project: alpha }, label: '' }] })).rejects.toThrow('invalid-params')
    const pid = await stand.backend('desk-life').connected()
    process.kill(pid, 'SIGKILL')
    await stand.backend('desk-life').connected(pid)
    expect(await question()).toBe('Cancel keeps every tab and session exactly as it is.')
    await cancel()
  })
})
