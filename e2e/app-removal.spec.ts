// modules: core, terminal
// E-052 e2e — removing an app leaves nothing running (docs/modules/core/app-backends.md "Removing an
// app"). A test app with an always-on backend (a launchd login item under a throwaway test label
// `io.github.dd-voronov.pomade.test.<random>.`, its plist in a temp folder — never
// ~/Library/LaunchAgents) that keeps a keeper with two sessions. `pomade apps unlink` with Pomade
// closed, `pomade apps remove` with Pomade open (its attached tab then reads "App removed"), and the
// app vanishing from the registry with Pomade open each leave no job, no plist, no backend, no
// keeper, no session process, no keeper socket and no keeper state; a dev unlink while an installed
// copy remains leaves them running. At start Pomade boots out the jobs under its own label prefix
// whose app is gone and stops the keepers of apps it does not know — and leaves a job under another
// prefix alone. Teardown boots out every job this run made, kills every process it saw, and asserts
// none of this run's jobs is left. Long-lived processes → heavy project.
//
// As in app-always-on.spec.ts, the launchd job must read nothing under ~/Documents (macOS privacy
// protection): Pomade runs from a portable copy in a temp folder, and the app's copy carries the
// packages its backend and keeper import.
//
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, join, resolve } from 'node:path'

import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { keeperSocketPath } from 'pomade-kit/protocol'

import { firstAppWindow } from './fixtures/app'
import { alive, startTestKeeper, type TestKeeper } from './fixtures/keeper'
import { clientAs, waitForSocket } from './fixtures/socket-client'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { tempDir } from './fixtures/temp'
import { saveShot, shotsDir } from './fixtures/shots'
import type { AttachedTab } from '../src/shared/types'

const FIXTURE = resolve(__dirname, 'fixtures/apps/keeping')
const APP_ID = 'e052-keeping'
const POMADE_BIN = resolve(__dirname, '../bin/pomade')
const SHOTS = shotsDir(__filename)
const RUN = randomBytes(4).toString('hex')
const PREFIX = `io.github.dd-voronov.pomade.test.${RUN}.`
/** Another Pomade's prefix: its jobs are never this Pomade's to touch. */
const FOREIGN = `io.github.dd-voronov.pomade.test.${RUN}x.`
const LABEL = `${PREFIX}${APP_ID}`
const UID = process.getuid?.() ?? 501
/** The packages the app's backend and keeper import (the portable app carries its own copies). */
const PACKAGES = ['pomade-kit', 'js-yaml', 'argparse', 'node-pty', '@xterm/headless', '@xterm/addon-serialize', '@xterm/addon-unicode11']

interface Report {
  backend: number
  keeper: number | null
  sessions: Record<string, number | null>
  error: string | null
}

function launchctl(...args: string[]): { ok: boolean; out: string } {
  const r = spawnSync('/bin/launchctl', args, { encoding: 'utf8' })
  return { ok: r.status === 0, out: `${r.stdout}${r.stderr}` }
}

const loaded = (label: string): boolean => launchctl('print', `gui/${UID}/${label}`).ok

/** Every process in the process group `pgid` (a session's shim leads its group). */
function groupMembers(pgid: number): number[] {
  const r = spawnSync('/usr/bin/pgrep', ['-g', String(pgid)], { encoding: 'utf8' })
  return r.stdout.split('\n').filter(Boolean).map(Number)
}

const exists = (path: string): Promise<boolean> => fs.stat(path).then(() => true, () => false)

test.describe('E-052 removing an app leaves nothing running', () => {
  // Each test starts from the state the one before left: a failure skips the rest.
  test.describe.configure({ mode: 'serial' })

  let fixture: Fixture
  let app: ElectronApplication | null = null
  let page: Page
  let tmp: string
  let appDir: string
  let pomadeHome: string
  let agentsDir: string
  let portable: { executablePath: string; main: string }
  const pids = new Set<number>()
  const labels = new Set<string>([LABEL])
  const keepers: TestKeeper[] = []

  const reportFile = (): string => join(pomadeHome, `${APP_ID}.json`)
  const report = async (): Promise<Report | null> => {
    try {
      const r = JSON.parse(await fs.readFile(reportFile(), 'utf8')) as Report
      pids.add(r.backend)
      if (r.keeper) pids.add(r.keeper)
      for (const pid of Object.values(r.sessions)) if (pid) pids.add(pid)
      return r
    } catch {
      return null
    }
  }

  /** The app's backend, keeper and both sessions, once they all run. */
  async function running(): Promise<Report> {
    await expect
      .poll(async () => {
        const r = await report()
        return r && r.keeper && r.sessions.one && r.sessions.two ? 'up' : (r?.error ?? 'starting')
      }, { timeout: 30000 })
      .toBe('up')
    return (await report())!
  }

  /** Nothing of the app is left: no job, no plist, no process, no keeper socket or state. */
  async function nothingLeft(r: Report): Promise<void> {
    await expect.poll(() => loaded(LABEL), { timeout: 15000 }).toBe(false)
    // The plist goes after the job is booted out (`removeLoginItem`).
    await expect.poll(() => exists(join(agentsDir, `${LABEL}.plist`)), { timeout: 10000 }).toBe(false)
    await expect.poll(() => alive(r.backend), { timeout: 10000 }).toBe(false)
    await expect.poll(() => alive(r.keeper), { timeout: 10000 }).toBe(false)
    for (const pid of Object.values(r.sessions)) await expect.poll(() => groupMembers(pid!), { timeout: 10000 }).toEqual([])
    // The socket and state go after the keeper process (`stopKeeper`).
    await expect.poll(() => exists(keeperSocketPath(fixture.userDataDir, APP_ID)), { timeout: 10000 }).toBe(false)
    await expect.poll(() => exists(join(fixture.userDataDir, 'app-state', APP_ID, 'keeper')), { timeout: 10000 }).toBe(false)
  }

  /** Pomade outside ~/Documents: cloned Electron.app, built `out/`, package.json, node-pty. */
  async function portableBuild(): Promise<{ executablePath: string; main: string }> {
    const root = resolve(__dirname, '..')
    const build = join(tmp, 'build')
    await fs.mkdir(join(build, 'node_modules'), { recursive: true })
    execFileSync('/bin/cp', ['-c', '-R', join(root, 'node_modules/electron/dist/Electron.app'), join(build, 'Electron.app')])
    execFileSync('/bin/cp', ['-c', '-R', join(root, 'out'), join(build, 'out')])
    execFileSync('/bin/cp', ['-c', '-R', join(root, 'node_modules/node-pty'), join(build, 'node_modules/node-pty')])
    await fs.copyFile(join(root, 'package.json'), join(build, 'package.json'))
    return { executablePath: join(build, 'Electron.app/Contents/MacOS/Electron'), main: join(build, 'out/main/index.js') }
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

  async function quit(): Promise<void> {
    await app?.close()
    app = null
  }

  /** `pomade apps …` against this run's user data, as a test run. */
  const pomade = (...args: string[]): string =>
    execFileSync(POMADE_BIN, ['apps', ...args], {
      env: { ...process.env, NODE_ENV: 'test', POMADE_USER_DATA: fixture.userDataDir },
      encoding: 'utf8'
    })

  /** A login item made by hand: `label` runs a long sleep; its plist in `agentsDir`. */
  async function handMadeJob(label: string): Promise<string> {
    labels.add(label)
    const plist = join(agentsDir, `${label}.plist`)
    await fs.mkdir(agentsDir, { recursive: true })
    await fs.writeFile(
      plist,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${label}</string>
    <key>ProgramArguments</key>
    <array>
      <string>/bin/sleep</string>
      <string>600</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
  </dict>
</plist>
`
    )
    expect(launchctl('bootstrap', `gui/${UID}`, plist).ok).toBe(true)
    return plist
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    tmp = await tempDir('pomade-removal-')
    pomadeHome = join(tmp, 'home')
    agentsDir = join(tmp, 'LaunchAgents')
    await fs.mkdir(pomadeHome, { recursive: true })
    appDir = join(tmp, 'app')
    await fs.cp(FIXTURE, appDir, { recursive: true })
    for (const pkg of PACKAGES) {
      await fs.cp(resolve(__dirname, '../node_modules', pkg), join(appDir, 'node_modules', pkg), { recursive: true, dereference: true })
    }
    portable = await portableBuild()
  })

  test.afterAll(async () => {
    // The jobs first, then every process seen and whatever the portable build runs (Pomade, the
    // backend, the keeper): none of it waits on a quit, which can be slow under load.
    for (const label of labels) launchctl('bootout', `gui/${UID}/${label}`)
    for (const k of keepers) k.stop()
    for (const pid of pids) {
      if (pid <= 1) continue
      for (const member of groupMembers(pid)) process.kill(member, 'SIGKILL')
      if (alive(pid)) process.kill(pid, 'SIGKILL')
    }
    if (tmp) spawnSync('/usr/bin/pkill', ['-KILL', '-f', `${basename(tmp)}/build/`])
    await app?.close().catch(() => undefined)
    await fixture?.cleanup()
    await fs.rm(tmp, { recursive: true, force: true })
    await expect.poll(() => launchctl('list').out.split('\n').filter((l) => l.includes(`.test.${RUN}`))).toEqual([])
  })

  test('unlink with Pomade closed stops the job, the backend, the keeper and its sessions', async () => {
    pomade('link', appDir)
    await launch()
    await expect.poll(() => loaded(LABEL), { timeout: 15000 }).toBe(true)
    const r = await running()
    await quit()
    expect(alive(r.keeper)).toBe(true)

    const out = pomade('unlink', APP_ID)
    expect(out).toContain(`Ending 2 sessions of ${APP_ID}`)
    expect(out).toContain(`Stopped the background job ${LABEL} and removed its login item`)
    expect(out).toContain(`Stopped the keeper of ${APP_ID}`)
    await nothingLeft(r)
  })

  test('with an installed copy left, a dev unlink leaves its backend and keeper running', async () => {
    await fs.rm(reportFile(), { force: true })
    pomade('install', appDir)
    pomade('link', appDir)
    await launch()
    const r = await running()
    const out = pomade('unlink', APP_ID)
    expect(out).not.toContain('Stopped')
    // The installed copy takes over: its login item is loaded, the keeper and sessions run on.
    await expect.poll(async () => (await fs.readFile(join(agentsDir, `${LABEL}.plist`), 'utf8').catch(() => '')), { timeout: 15000 }).toContain(
      join(fixture.userDataDir, 'apps', APP_ID, 'backend/main.mjs')
    )
    await expect.poll(() => loaded(LABEL), { timeout: 15000 }).toBe(true)
    expect(alive(r.keeper)).toBe(true)
    for (const pid of Object.values(r.sessions)) expect(alive(pid)).toBe(true)
  })

  test('remove with Pomade open stops everything, and the attached tab reads "App removed"', async () => {
    const r = await running()
    await waitForSocket(fixture.userDataDir, APP_ID)
    const client = await clientAs(fixture.userDataDir, APP_ID, 'backend')
    const alpha = fixture.projects.alpha
    await page.getByTestId(`project-${alpha}`).click()
    await client.tabs.openAttached({ session: { app: APP_ID, session: 'one' }, projectId: alpha })
    client.close()
    const tabs = (): Promise<AttachedTab[]> =>
      page.evaluate(
        (pid) => (window.__pomadeStores.useTabsStore.getState().tabsByProject[pid] ?? []).filter((t): t is AttachedTab => t.kind === 'attached'),
        alpha
      )
    await expect.poll(async () => (await tabs()).length).toBe(1)
    const tab = (await tabs())[0]
    await expect(page.getByTestId(`attached-status-${tab.id}`)).toHaveText('Running')

    const out = pomade('remove', APP_ID)
    expect(out).toContain(`Ending 2 sessions of ${APP_ID}`)
    expect(out).toContain(`Removed ${APP_ID}`)
    await nothingLeft(r)
    await expect(page.getByTestId(`attached-status-${tab.id}`)).toHaveText('App removed')
    await expect(page.getByTestId('attached-stop')).toHaveCount(0)
    await saveShot(SHOTS, page, 'app-removed-tab.png')

    // The app back: the tab follows its session again.
    await fs.rm(reportFile(), { force: true })
    pomade('install', appDir)
    const again = await running()
    await expect(page.getByTestId(`attached-status-${tab.id}`)).toHaveText('Running', { timeout: 15000 })
    pomade('remove', APP_ID)
    await nothingLeft(again)
    await expect(page.getByTestId(`attached-status-${tab.id}`)).toHaveText('App removed')
    await page.getByTestId(`close-${tab.id}`).click()
    await expect.poll(async () => (await tabs()).length).toBe(0)
  })

  test('an app that vanishes from the registry with Pomade open leaves nothing running', async () => {
    await fs.rm(reportFile(), { force: true })
    pomade('install', appDir)
    const r = await running()
    await expect.poll(() => loaded(LABEL), { timeout: 15000 }).toBe(true)
    // Gone without the pomade command: only Pomade notices.
    await fs.rm(join(fixture.userDataDir, 'apps', APP_ID))
    await nothingLeft(r)
  })

  test('at start Pomade boots out its orphan jobs and stops unknown keepers; another prefix is left alone', async () => {
    await quit()
    const orphan = await handMadeJob(`${PREFIX}e052-gone`)
    // Loaded, its plist already gone.
    const unlisted = await handMadeJob(`${PREFIX}e052-unlisted`)
    await fs.rm(unlisted)
    const foreign = await handMadeJob(`${FOREIGN}e052-gone`)
    const keeper = await startTestKeeper(fixture.userDataDir, 'e052-ghost')
    keepers.push(keeper)
    const owner = await keeper.owner()
    const session = await owner.spawn({ id: 'left', title: 'Left', argv: ['/bin/sleep', '600'], cwd: tmp })
    owner.close()
    expect(session.pid).not.toBeNull()
    pids.add(session.pid!)
    const keeperPids = [...keeper.pids]

    await launch()
    await expect.poll(() => loaded(`${PREFIX}e052-gone`), { timeout: 15000 }).toBe(false)
    await expect.poll(() => loaded(`${PREFIX}e052-unlisted`), { timeout: 15000 }).toBe(false)
    // The plist goes after the job is booted out, the socket and state after the keeper process
    // (`removeLoginItem`, `stopKeeper`).
    await expect.poll(() => exists(orphan), { timeout: 10000 }).toBe(false)
    for (const pid of keeperPids) await expect.poll(() => alive(pid), { timeout: 10000 }).toBe(false)
    await expect.poll(() => groupMembers(session.pid!), { timeout: 10000 }).toEqual([])
    await expect.poll(() => exists(keeper.socketPath), { timeout: 10000 }).toBe(false)
    await expect.poll(() => exists(keeper.stateDir), { timeout: 10000 }).toBe(false)
    // Not this Pomade's prefix: left loaded, its plist where it was.
    expect(loaded(`${FOREIGN}e052-gone`)).toBe(true)
    expect(await exists(foreign)).toBe(true)
  })
})
