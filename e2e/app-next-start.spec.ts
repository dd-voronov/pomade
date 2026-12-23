// modules: core
// T-410 e2e — an app that declares `backend.update: "next-start"` (docs/HOST-API.md §2 "Backends")
// stays on the version Pomade runs while newer ones are installed: its backend (also after a crash
// and a workspace switch), its frame and its command. Pomade's next start runs the new version. Next
// to it an app without the field takes every new version at once, which also tells the spec that
// Pomade has seen the installs. The stand-in backend leaves its build folder and holds no file of
// it, so only Pomade's own hold keeps the build. Long-lived child processes → heavy project.

import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { collectRetiredBuilds, linkedBuild } from '../src/main/app-install-core'
import { firstAppWindow, launchApp } from './fixtures/app'
import { alive } from './fixtures/keeper'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const POMADE_BIN = resolve(__dirname, '../bin/pomade')
/** Waits for the next start · takes a new version at once. */
const WAITS = 'next-start-fx'
const NOW = 'now-fx'

interface Running {
  version: string
  pid: number
}

test.describe('T-410 a new version at the next start', () => {
  let fixture: Fixture
  let other: Fixture
  let tmp: string
  let home: string
  let app: ElectronApplication | null = null
  let page: Page
  const pids = new Set<number>()

  /** `pomade apps …` against the test Pomade. */
  const pomade = (...args: string[]): string =>
    execFileSync(POMADE_BIN, ['apps', ...args], { env: { ...process.env, POMADE_USER_DATA: fixture.userDataDir }, encoding: 'utf8' })

  /** Install a build of `id` whose every part says `version`; returns what the command printed. */
  async function install(id: string, version: string): Promise<string> {
    const dir = join(tmp, `${id}-${version}`)
    await fs.mkdir(dir)
    await fs.writeFile(join(dir, 'index.html'), `<!doctype html><title>x</title><p id="version">${version}</p>`)
    await fs.writeFile(join(dir, 'cli.mjs'), `console.log('${version}')\n`)
    await fs.writeFile(
      join(dir, 'backend.mjs'),
      `import { writeFileSync } from 'node:fs'
process.chdir('/')
writeFileSync(process.env.POMADE_APP_STATE + '/running.json', JSON.stringify({ version: '${version}', pid: process.pid }))
setInterval(() => undefined, 1000)
`
    )
    await fs.writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({
        id,
        name: id,
        version,
        hostApi: 0,
        capabilities: [],
        strip: [{ id: 'main', title: id, action: 'panel' }],
        startOnLaunch: true,
        commands: [{ name: id, entry: 'cli.mjs', title: 'Say the version' }],
        backend: { entry: 'backend.mjs', mode: 'with-pomade', ...(id === WAITS ? { update: 'next-start' } : {}) }
      })
    )
    return pomade('install', dir)
  }

  async function running(id: string): Promise<Running | null> {
    try {
      const r = JSON.parse(await fs.readFile(join(fixture.userDataDir, 'app-state', id, 'running.json'), 'utf8')) as Running
      pids.add(r.pid)
      return alive(r.pid) ? r : null
    } catch {
      return null
    }
  }

  /** The backend of `id` once it runs `version` in a process other than `not`. */
  async function backend(id: string, version: string, not?: number): Promise<Running> {
    let last: Running | null = null
    await expect
      .poll(
        async () => {
          last = await running(id)
          return last !== null && last.pid !== not ? last.version : null
        },
        { timeout: 20000 }
      )
      .toBe(version)
    return last!
  }

  /** The version the app's frame shows when its page is loaded again: only for a frame Pomade does not
   *  replace meanwhile, which would end the load. */
  async function frameVersion(id: string): Promise<string | null> {
    const prefix = `pomade-app://${id}/`
    await expect.poll(() => page.frames().some((f) => f.url().startsWith(prefix))).toBe(true)
    const frame = page.frames().find((f) => f.url().startsWith(prefix))!
    await frame.goto(frame.url())
    return frame.locator('#version').textContent()
  }

  const command = (id: string): string => execFileSync(join(home, 'bin', id), { encoding: 'utf8' }).trim()

  async function launch(): Promise<void> {
    app = await launchApp(fixture, { POMADE_MAIN_HOME: home })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    other = await createFixtureWorkspace()
    tmp = await tempDir('pomade-next-start-')
    home = join(tmp, 'home')
    await launch()
  })

  test.afterAll(async () => {
    await app?.close().catch(() => undefined)
    for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL')
    await fixture?.cleanup()
    await other?.cleanup()
    await fs.rm(tmp, { recursive: true, force: true })
  })

  test('a first install runs at once', async () => {
    const out = await install(WAITS, '1.0.0')
    expect(out).toContain("an update waits for Pomade's next start")
    expect(out).not.toContain('the running Pomade stays')
    await install(NOW, '1.0.0')
    await backend(WAITS, '1.0.0')
    await backend(NOW, '1.0.0')
    await expect.poll(() => command(WAITS)).toBe('1.0.0')
    expect(await frameVersion(WAITS)).toBe('1.0.0')
  })

  test('a newer version changes nothing while Pomade runs; the other app takes its own at once', async () => {
    const before = (await running(WAITS))!
    expect(await install(WAITS, '1.1.0')).toContain("1.1.0 starts with Pomade's next start: the running Pomade stays on 1.0.0.")
    expect(await install(NOW, '1.1.0')).not.toContain('the running Pomade stays')
    await backend(NOW, '1.1.0')
    await expect.poll(() => command(NOW)).toBe('1.1.0')
    // Pomade itself puts a new frame in place of the old one.
    await expect(page.frameLocator(`iframe[src^="pomade-app://${NOW}/"]`).locator('#version')).toHaveText('1.1.0')
    expect(await running(WAITS)).toEqual(before)
    expect(command(WAITS)).toBe('1.0.0')
    expect(await frameVersion(WAITS)).toBe('1.0.0')
  })

  test('a killed backend comes back on the old version, whose build nothing deletes', async () => {
    const before = (await running(WAITS))!
    process.kill(before.pid, 'SIGKILL')
    // No process of the app is left and none held a file: only Pomade's hold keeps the build.
    expect(await collectRetiredBuilds(fixture.userDataDir)).toEqual([])
    await backend(WAITS, '1.0.0', before.pid)
  })

  test('a workspace switch restarts it on the old version', async () => {
    const before = (await running(WAITS))!
    await app!.evaluate(({ Menu }, root) => {
      process.env.POMADE_PICK_ROOT = root
      Menu.getApplicationMenu()?.getMenuItemById('menu-change-workspace')?.click()
    }, other.workspaceRoot)
    await backend(WAITS, '1.0.0', before.pid)
    expect(command(WAITS)).toBe('1.0.0')
  })

  test('the next start runs the new version', async () => {
    await app!.close()
    app = null
    await launch()
    await backend(WAITS, '1.1.0')
    expect(await frameVersion(WAITS)).toBe('1.1.0')
    await expect.poll(() => command(WAITS)).toBe('1.1.0')
  })

  test('a crashed Pomade holds nothing: the old build can go, and the command runs the new one', async () => {
    const old = (await linkedBuild(fixture.userDataDir, WAITS))!.split('/').pop()
    await install(WAITS, '1.2.0')
    expect(command(WAITS)).toBe('1.1.0')
    const pomadeProcess = app!.process()
    const gone = new Promise((done) => pomadeProcess.once('exit', done))
    pomadeProcess.kill('SIGKILL')
    app = null
    await gone
    expect(await collectRetiredBuilds(fixture.userDataDir)).toContain(old)
    expect(command(WAITS)).toBe('1.2.0')
    await launch()
    await backend(WAITS, '1.2.0')
  })

  test('a removal takes effect at once, with a version waiting', async () => {
    const last = (await running(WAITS))!
    await install(WAITS, '1.3.0')
    pomade('remove', WAITS)
    await expect.poll(() => alive(last.pid), { timeout: 10000 }).toBe(false)
    await expect(page.getByTestId(`strip-app-${WAITS}-main`)).toHaveCount(0)
  })
})
