// modules: core, terminal
// T-432 e2e — an app can be disabled (docs/HOST-API.md §2 "Disabling an app").
//
// First with an always-on backend (a launchd login item under a throwaway test label, its plist in a temp
// folder — never ~/Library/LaunchAgents) that keeps a keeper with two sessions: disabled, its job, backend,
// keeper, sessions, command and icon are gone and all it stored is there, also after a restart of Pomade
// and an update of the app; enabled, all are back. Removed while disabled, it leaves nothing.
// Then with apps that run with Pomade: everywhere a disabled app no longer shows, what its open tabs say,
// how a call to it is refused, and a bundled install at start that leaves it disabled.
// Teardown boots out every job this run made, kills every process it saw, and asserts that none of this
// run's jobs is left. Long-lived processes → heavy project.
//
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, join, resolve } from 'node:path'

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { keeperSocketPath } from 'pomade-kit/protocol'

import type { AttachedTab, HostedApp } from '../src/shared/types'
import { firstAppWindow, launchApp } from './fixtures/app'
import { callIn, connectedFrame, HELLO_DIR, openHelloFromMenu, tabsOf } from './fixtures/hello-app'
import { alive } from './fixtures/keeper'
import { buildLifeApp, LifeBackend } from './fixtures/life-app'
import { portableBuild, type PortableBuild } from './fixtures/portable-build'
import { saveShot, shotsDir } from './fixtures/shots'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const SHOTS = shotsDir(__filename)
const POMADE_BIN = resolve(__dirname, '../bin/pomade')

const setDisabled = (page: Page, appId: string, disabled: boolean): Promise<void> =>
  page.evaluate(([id, off]) => window.pomade.apps.setDisabled(id, off), [appId, disabled] as const)

const hosted = (page: Page, appId: string): Promise<HostedApp | undefined> =>
  page.evaluate(async (id) => (await window.pomade.apps.list()).find((a) => a.id === id), appId)

const exists = (path: string): Promise<boolean> => fs.stat(path).then(() => true, () => false)

/** The + menu lists `present` and not `absent`. */
async function plusMenu(page: Page, present: string, absent: string): Promise<void> {
  await page.getByTestId('tab-add').click()
  await expect(page.getByTestId(present)).toBeVisible()
  await expect(page.getByTestId(absent)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId(present)).toHaveCount(0)
}

test.describe('T-432 an always-on app disabled', () => {
  // Each test starts from the state the one before left: a failure skips the rest.
  test.describe.configure({ mode: 'serial' })

  const APP_ID = 'e052-keeping'
  const RUN = randomBytes(4).toString('hex')
  const PREFIX = `io.github.dd-voronov.pomade.test.${RUN}.`
  const LABEL = `${PREFIX}${APP_ID}`
  const UID = process.getuid?.() ?? 501
  /** What the app's backend and keeper import (the portable app carries its own copies). */
  const PACKAGES = ['pomade-kit', 'js-yaml', 'argparse', 'node-pty', '@xterm/headless', '@xterm/addon-serialize', '@xterm/addon-unicode11']

  interface Report {
    backend: number
    keeper: number | null
    sessions: Record<string, number | null>
    error: string | null
  }

  let fixture: Fixture
  let app: ElectronApplication | null = null
  let page: Page
  let tmp: string
  let appDir: string
  let pomadeHome: string
  let agentsDir: string
  let portable: PortableBuild
  let last: Report
  let attached: AttachedTab
  const pids = new Set<number>()

  const launchctl = (...args: string[]): { ok: boolean; out: string } => {
    const r = spawnSync('/bin/launchctl', args, { encoding: 'utf8' })
    return { ok: r.status === 0, out: `${r.stdout}${r.stderr}` }
  }
  const loaded = (): boolean => launchctl('print', `gui/${UID}/${LABEL}`).ok
  const groupMembers = (pgid: number): number[] =>
    spawnSync('/usr/bin/pgrep', ['-g', String(pgid)], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number)

  const reportFile = (): string => join(pomadeHome, `${APP_ID}.json`)
  const command = (): string => join(pomadeHome, 'bin', APP_ID)
  const state = (...rest: string[]): string => join(fixture.userDataDir, 'app-state', APP_ID, ...rest)
  const report = async (): Promise<Report | null> => {
    try {
      const r = JSON.parse(await fs.readFile(reportFile(), 'utf8')) as Report
      for (const pid of [r.backend, r.keeper, ...Object.values(r.sessions)]) if (pid) pids.add(pid)
      return r
    } catch {
      return null
    }
  }

  /** The app's job, backend, keeper, both sessions and command, once they are all there — and new ones. */
  async function running(): Promise<Report> {
    await expect
      .poll(
        async () => {
          const r = await report()
          if (!r || r.backend === last?.backend) return 'starting'
          return r.keeper && r.sessions.one && r.sessions.two ? 'up' : (r.error ?? 'starting')
        },
        { timeout: 30000 }
      )
      .toBe('up')
    await expect.poll(loaded, { timeout: 15000 }).toBe(true)
    await expect.poll(() => exists(command()), { timeout: 10000 }).toBe(true)
    last = (await report())!
    for (const pid of [last.backend, last.keeper, ...Object.values(last.sessions)]) expect(alive(pid)).toBe(true)
    return last
  }

  /** Nothing of the app runs: no job, plist, backend, keeper, session or command. */
  async function nothingRuns(r: Report): Promise<void> {
    await expect.poll(loaded, { timeout: 15000 }).toBe(false)
    await expect.poll(() => exists(join(agentsDir, `${LABEL}.plist`)), { timeout: 10000 }).toBe(false)
    await expect.poll(() => alive(r.backend), { timeout: 10000 }).toBe(false)
    await expect.poll(() => alive(r.keeper), { timeout: 15000 }).toBe(false)
    for (const pid of Object.values(r.sessions)) await expect.poll(() => groupMembers(pid!), { timeout: 10000 }).toEqual([])
    await expect.poll(() => exists(keeperSocketPath(fixture.userDataDir, APP_ID)), { timeout: 10000 }).toBe(false)
    await expect.poll(() => exists(command()), { timeout: 10000 }).toBe(false)
  }

  async function storedIsThere(): Promise<void> {
    expect(await fs.readFile(state('kept.txt'), 'utf8')).toBe('kept')
    expect((await fs.readdir(state('keeper', 'sessions'))).filter((n) => n.endsWith('.json')).sort()).toEqual(['one.json', 'two.json'])
    expect(await exists(join(fixture.userDataDir, 'app-keys', APP_ID))).toBe(true)
  }

  async function launch(): Promise<void> {
    app = await electron.launch({
      executablePath: portable.executablePath,
      args: [portable.main],
      env: {
        ...process.env,
        POMADE_MAIN_WORKSPACE: fixture.workspaceRoot,
        POMADE_MAIN_USER_DATA: fixture.userDataDir,
        POMADE_MAIN_HOME: pomadeHome,
        POMADE_MAIN_LAUNCH_AGENTS: agentsDir,
        POMADE_MAIN_LAUNCHD_PREFIX: PREFIX,
        NODE_ENV: 'test'
      }
    })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
  }

  const pomade = (...args: string[]): string =>
    execFileSync(POMADE_BIN, ['apps', ...args], {
      env: { ...process.env, NODE_ENV: 'test', POMADE_USER_DATA: fixture.userDataDir },
      encoding: 'utf8'
    })

  const icon = () => page.getByTestId(`strip-app-${APP_ID}-main`)

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    tmp = await tempDir('pomade-disable-')
    pomadeHome = join(tmp, 'home')
    agentsDir = join(tmp, 'LaunchAgents')
    await fs.mkdir(pomadeHome, { recursive: true })
    appDir = join(tmp, 'app')
    await fs.cp(resolve(__dirname, 'fixtures/apps/keeping'), appDir, { recursive: true })
    const file = join(appDir, 'manifest.json')
    const manifest = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>
    await fs.writeFile(file, JSON.stringify({ ...manifest, commands: [{ name: APP_ID, entry: 'cli.mjs', title: 'Says hello' }] }))
    await fs.writeFile(join(appDir, 'cli.mjs'), "console.log('hello')\n")
    for (const pkg of PACKAGES) {
      await fs.cp(resolve(__dirname, '../node_modules', pkg), join(appDir, 'node_modules', pkg), { recursive: true, dereference: true })
    }
    portable = await portableBuild(tmp)
  })

  test.afterAll(async () => {
    // The job first, then every process seen and whatever the portable build runs: none of it waits on a
    // quit, which can be slow under load.
    launchctl('bootout', `gui/${UID}/${LABEL}`)
    for (const pid of pids) {
      if (pid <= 1) continue
      for (const member of groupMembers(pid)) process.kill(member, 'SIGKILL')
      if (alive(pid)) process.kill(pid, 'SIGKILL')
    }
    if (tmp) spawnSync('/usr/bin/pkill', ['-KILL', '-f', `${basename(tmp)}/build/`])
    await app?.close().catch(() => undefined)
    await fixture?.cleanup()
    if (tmp) await fs.rm(tmp, { recursive: true, force: true })
    await expect.poll(() => launchctl('list').out.split('\n').filter((l) => l.includes(`.test.${RUN}`))).toEqual([])
  })

  test('disabled, its job, processes, sessions, command and icon are gone and its stored state is there', async () => {
    test.slow()
    pomade('install', appDir)
    await launch()
    const r = await running()
    await fs.writeFile(state('kept.txt'), 'kept')
    await waitForSocket(fixture.userDataDir, APP_ID)
    const client = await clientAs(fixture.userDataDir, APP_ID, 'backend')
    const alpha = fixture.projects.alpha
    await page.getByTestId(`project-${alpha}`).click()
    await client.tabs.openAttached({ session: { app: APP_ID, session: 'one' }, projectId: alpha })
    client.close()
    const find = (): Promise<AttachedTab | undefined> =>
      page.evaluate((pid) => (window.__pomadeStores.useTabsStore.getState().tabsByProject[pid] ?? []).find((t): t is AttachedTab => t.kind === 'attached'), alpha)
    await expect.poll(async () => (await find()) !== undefined).toBe(true)
    attached = (await find())!
    await expect(page.getByTestId(`attached-status-${attached.id}`)).toHaveText('Running')
    await expect(icon()).toBeVisible()

    await setDisabled(page, APP_ID, true)
    await expect(icon()).toHaveCount(0)
    await nothingRuns(r)
    await storedIsThere()
    await expect(page.getByTestId(`attached-status-${attached.id}`)).toHaveText('Keeping is disabled')
    await expect(page.getByTestId('attached-stop')).toHaveCount(0)
    await saveShot(SHOTS, page, 'attached-tab')
    await page.getByTestId(`attached-settings-${attached.id}`).click()
    await expect(page.getByTestId('settings-modal')).toBeVisible()
    await page.keyboard.press('Escape')
    expect(pomade('list')).toMatch(new RegExp(`${APP_ID} {2}0\\.1\\.0 {2}Keeping {2}\\[disabled\\]`))
  })

  test('it stays disabled after a restart of Pomade and an update of the app', async () => {
    test.slow()
    await app!.close()
    const file = join(appDir, 'manifest.json')
    await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('"0.1.0"', '"0.2.0"'))
    expect(pomade('install', appDir)).toContain(`${APP_ID} stays disabled`)
    await launch()
    await expect.poll(async () => (await hosted(page, APP_ID))?.version, { timeout: 15000 }).toBe('0.2.0')
    expect(await hosted(page, APP_ID)).toMatchObject({ disabled: true, name: 'Keeping' })
    await expect(page.getByTestId(`attached-status-${attached.id}`)).toHaveText('Keeping is disabled')
    await saveShot(SHOTS, page, 'attached-tab-after-restart')
    await nothingRuns(last)
    // Nothing starts it later either: the platform's own commands and job sweep have run by now.
    await expect.poll(() => exists(join(pomadeHome, 'host.json')), { timeout: 15000 }).toBe(true)
    expect((await report())!.backend).toBe(last.backend)
    await expect(icon()).toHaveCount(0)
    await storedIsThere()
  })

  test('enabled, all are back without a restart of Pomade', async () => {
    test.slow()
    await setDisabled(page, APP_ID, false)
    await running()
    await expect(icon()).toBeVisible()
    expect(execFileSync(command(), { encoding: 'utf8' }).trim()).toBe('hello')
    await expect(page.getByTestId(`attached-status-${attached.id}`)).toHaveText('Running', { timeout: 15000 })
    expect(await fs.readFile(state('kept.txt'), 'utf8')).toBe('kept')
  })

  test('disabled and enabled again at once, it runs whole', async () => {
    test.slow()
    const before = last
    await Promise.all([setDisabled(page, APP_ID, true), setDisabled(page, APP_ID, false)])
    const r = await running()
    expect(alive(before.keeper)).toBe(false)
    expect(r.keeper).not.toBe(before.keeper)
    await expect(page.getByTestId(`attached-status-${attached.id}`)).toHaveText('Running', { timeout: 15000 })
  })

  test('removed while disabled it leaves nothing, and installed again it is enabled', async () => {
    test.slow()
    await setDisabled(page, APP_ID, true)
    await nothingRuns(last)
    pomade('remove', APP_ID)
    await expect.poll(() => exists(state('keeper')), { timeout: 10000 }).toBe(false)
    await expect(page.getByTestId(`attached-status-${attached.id}`)).toHaveText('App removed')
    pomade('install', appDir)
    await running()
    expect(await hosted(page, APP_ID)).toMatchObject({ disabled: false })
  })
})

test.describe('T-432 a disabled app is in no place of Pomade', () => {
  test.describe.configure({ mode: 'serial' })

  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let tmp: string
  let alpha: string
  const backends: LifeBackend[] = []
  const GROUP = 'jobsGroup1'

  const backend = (id: string): LifeBackend => {
    const b = new LifeBackend(fixture.userDataDir, id)
    backends.push(b)
    return b
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    alpha = fixture.projects.alpha
    tmp = await tempDir('pomade-disable-')
    const hello = join(tmp, 'hello')
    await fs.cp(HELLO_DIR, hello, { recursive: true })
    const file = join(hello, 'manifest.json')
    const manifest = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>
    await fs.writeFile(file, JSON.stringify({ ...manifest, groupRow: { title: 'First mate', screen: 'crew' } }))
    const configPath = join(fixture.workspaceRoot, '.pomade/workspace.json')
    const config = JSON.parse(await fs.readFile(configPath, 'utf8')) as { projects: { id: string }[] }
    await fs.writeFile(
      configPath,
      JSON.stringify({ ...config, groups: [{ id: GROUP, name: 'Jobs', order: 0 }], projects: config.projects.map((p) => (p.id === alpha ? { ...p, groupId: GROUP } : p)) })
    )
    const helper = await buildLifeApp(join(tmp, 'helper'), 'helper')
    const caller = await buildLifeApp(join(tmp, 'caller'), 'caller', { calls: ['helper'] })
    // A bundled app the user disabled before this start.
    const bundled = join(tmp, 'bundled')
    await buildLifeApp(join(bundled, 'packed'), 'packed', { version: '2.0.0' })
    await fs.writeFile(join(fixture.userDataDir, 'app-disabled.json'), JSON.stringify({ disabled: ['packed'] }))
    app = await launchApp(fixture, { POMADE_DEV_APPS: [hello, helper, caller].join(';'), POMADE_BUNDLED_APPS: bundled })
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await page.getByTestId(`project-${alpha}`).click()
  })

  test.afterAll(async () => {
    await app?.close().catch(() => undefined)
    for (const b of backends) await b.kill()
    await fixture?.cleanup()
    if (tmp) await fs.rm(tmp, { recursive: true, force: true })
  })

  test('a bundled install at start leaves it disabled', async () => {
    await backend('helper').connected()
    expect(await hosted(page, 'packed')).toMatchObject({ disabled: true, version: '2.0.0', source: 'installed' })
    expect(await backend('packed').lines()).toEqual([])
  })

  test('a call to it is refused with the reason, and its backend stops; enabled, it answers', async () => {
    const pid = await backend('helper').connected()
    await backend('caller').connected()
    const client = await clientAs(fixture.userDataDir, 'caller')
    await expect(client.apps.call('helper', 'who')).resolves.toMatchObject({ from: 'caller' })
    await setDisabled(page, 'helper', true)
    const refusal = { code: 'app-absent', message: 'The app "helper" is not available: The app is disabled in Settings' }
    await expect(client.apps.call('helper', 'who')).rejects.toMatchObject(refusal)
    await expect.poll(() => alive(pid), { timeout: 10000 }).toBe(false)
    await expect(client.apps.call('helper', 'who')).rejects.toMatchObject(refusal)
    await setDisabled(page, 'helper', false)
    expect(await backend('helper').connected(pid)).not.toBe(pid)
    await expect(client.apps.call('helper', 'who')).resolves.toMatchObject({ from: 'caller' })
    client.close()
  })

  test('its icons, panel, screen, group row, menu entry and shortcuts go; its tab says so and opens Settings', async () => {
    await openHelloFromMenu(page)
    const [tab] = (await tabsOf(page, alpha)).filter((t) => t.kind === 'app')
    const frame = await connectedFrame(page.getByTestId('app-frame-hello'))
    await page.getByTestId('strip-app-hello-panel').click()
    await expect(page.getByTestId('panel-frame-app-hello-panel')).toBeVisible()
    await expect(page.getByTestId(`group-row-${GROUP}-hello`)).toBeVisible()
    expect(await callIn(frame, 'screen.open', { screen: 'crew', key: GROUP })).toEqual({ ok: true, value: {} })
    await expect(page.getByTestId('screen-frame-hello')).toBeVisible()
    await saveShot(SHOTS, page, 'before-disabling')

    await setDisabled(page, 'hello', true)
    // The screen gives way to the project, the side panel to Files.
    await expect(page.getByTestId('screen-slot')).toHaveCount(0)
    await expect(page.getByTestId('side-panel-files')).toBeVisible()
    await expect(page.getByTestId('panel-frame-app-hello-panel')).toHaveCount(0)
    for (const id of ['panel', 'tab', 'both']) await expect(page.getByTestId(`strip-app-hello-${id}`)).toHaveCount(0)
    await expect(page.getByTestId(`group-row-${GROUP}-hello`)).toHaveCount(0)
    await plusMenu(page, 'tab-add-app-caller', 'tab-add-app-hello')
    // The tab stays, with its icon.
    const card = page.getByTestId(`app-unavailable-${tab.id}`)
    await expect(card).toBeVisible()
    await expect(page.getByTestId(`app-unavailable-${tab.id}-title`)).toHaveText('Hello is disabled')
    await expect(page.getByTestId('app-frame-hello')).toHaveCount(0)
    await expect(card.getByTestId('app-icon-hello')).toBeVisible()
    await saveShot(SHOTS, page, 'app-tab')
    // Its shortcut opens nothing.
    await page.keyboard.press('Meta+Shift+KeyY')
    expect((await tabsOf(page, alpha)).filter((t) => t.kind === 'app')).toHaveLength(1)
    await page.getByTestId(`app-unavailable-${tab.id}-settings`).click()
    await expect(page.getByTestId('settings-modal')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-modal')).toHaveCount(0)

    await setDisabled(page, 'hello', false)
    await connectedFrame(page.getByTestId('app-frame-hello'))
    await expect(card).toHaveCount(0)
    await expect(page.getByTestId('strip-app-hello-panel')).toBeVisible()
    // The project's chosen panel is the app's again.
    await expect(page.getByTestId('panel-frame-app-hello-panel')).toBeVisible()
    await expect(page.getByTestId(`group-row-${GROUP}-hello`)).toBeVisible()
    await plusMenu(page, 'tab-add-app-hello', 'tab-add-app-packed')
  })

  test('a click on a notice it posted says that it is disabled', async () => {
    const frame = await connectedFrame(page.getByTestId('app-frame-hello'))
    await callIn(frame, 'notices.post', { title: 'Card failed', action: { kind: 'openApp', route: 'cards/1' } })
    await setDisabled(page, 'hello', true)
    await page.getByTestId('strip-notices').click()
    await page.getByTestId('notice-row').filter({ hasText: 'Card failed' }).click()
    await expect(page.getByText('Hello is disabled. Enable it in Settings ▸ Apps.')).toBeVisible()
    await setDisabled(page, 'hello', false)
  })

  test('an unknown app cannot be disabled', async () => {
    await expect(setDisabled(page, 'nobody', true)).rejects.toThrow('The app "nobody" is not installed or linked')
  })
})
