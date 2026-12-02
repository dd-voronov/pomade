// modules: core
// T-346 e2e — a dev Pomade started from a terminal of the installed one (S-016) never takes that
// Pomade's home, workspace or commands. A fake user HOME stands in for the Owner's: its `.pomade`
// plays the installed Pomade's home (command folder, workspace pointer, host record). The app starts
// with that terminal's environment — POMADE_HOME, POMADE_WORKSPACE, POMADE_TAB_ID, a client
// identity, the stable command folder on PATH — plus its own POMADE_MAIN_* inputs, and writes only
// into its own home and workspace; a with-Pomade backend gets its home and a PATH without the stable
// folder. A dev Pomade handed the installed Pomade's workspace, or the stable home, refuses to start.
// A with-Pomade backend (long-lived child process) → heavy project.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication } from '@playwright/test'

import { firstAppWindow, launchApp, runAppToExit } from './fixtures/app'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const APP_DIR = resolve(__dirname, 'fixtures/apps/backend')
const APP_ID = 'e028-test'

/** Every file under `dir` with its text: what the installed Pomade's home holds. */
async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const entry of await fs.readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    out[path.slice(dir.length)] = await fs.readFile(path, 'utf8')
  }
  return out
}

test.describe('T-346 a dev Pomade inside an installed Pomade terminal', () => {
  let fixture: Fixture
  let tmp: string
  let user: string
  let stableHome: string
  let stableWs: string
  let ownHome: string
  let before: Record<string, string>
  let app: ElectronApplication | null = null

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    tmp = await tempDir('pomade-t346-')
    user = join(tmp, 'user')
    stableHome = join(user, '.pomade')
    stableWs = join(tmp, 'stable-ws')
    ownHome = join(tmp, 'own-home')
    await fs.mkdir(join(stableHome, 'bin'), { recursive: true })
    await fs.mkdir(stableWs)
    await fs.writeFile(join(stableHome, 'workspace'), `${stableWs}\n`)
    await fs.writeFile(join(stableHome, 'host.json'), '{"socket":"/stable.sock"}\n')
    await fs.writeFile(join(stableHome, 'bin', 'pomade-agents'), '#!/bin/sh\n# Pomade command shim — the installed one\n', { mode: 0o755 })
    before = await snapshot(stableHome)
  })

  test.afterAll(async () => {
    await app?.close().catch(() => undefined)
    await fixture?.cleanup()
    if (tmp) await fs.rm(tmp, { recursive: true, force: true })
  })

  test("takes its own home and workspace; the installed Pomade's are untouched; nothing it starts inherits that terminal", async () => {
    app = await launchApp(fixture, {
      HOME: user,
      PATH: `${join(stableHome, 'bin')}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      POMADE_HOME: stableHome,
      POMADE_WORKSPACE: stableWs,
      POMADE_TAB_ID: 'tab-stable',
      POMADE_PROJECT_ID: 'proj-stable',
      POMADE_APP_ID: 'pomade-runner',
      POMADE_USER_DATA: join(user, 'Library', 'Application Support', 'Pomade'),
      POMADE_MAIN_HOME: ownHome,
      POMADE_DEV_APPS: APP_DIR
    })
    const page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()

    // Its own home: the workspace pointer names its own workspace; the shims name its own home.
    await expect.poll(() => fs.readFile(join(ownHome, 'workspace'), 'utf8').catch(() => '')).toBe(`${fixture.workspaceRoot}\n`)
    await expect.poll(() => fs.readFile(join(ownHome, 'bin', 'pomade-git'), 'utf8').catch(() => '')).toContain(`POMADE_HOME='${ownHome}'`)
    const record = JSON.parse(await fs.readFile(join(ownHome, 'host.json'), 'utf8')) as { socket: string; launch: { env: Record<string, string> } }
    expect(record.socket).toBe(join(fixture.userDataDir, 'run', 'pomade.sock'))
    expect(record.launch.env).toMatchObject({ POMADE_MAIN_HOME: ownHome, POMADE_MAIN_WORKSPACE: fixture.workspaceRoot, POMADE_MAIN_USER_DATA: fixture.userDataDir })
    for (const key of ['POMADE_HOME', 'POMADE_WORKSPACE', 'POMADE_TAB_ID', 'POMADE_APP_ID', 'POMADE_USER_DATA']) expect(record.launch.env[key]).toBeUndefined()

    // Its own workspace is open; the installed Pomade's was never touched.
    await expect.poll(() => fs.stat(join(fixture.workspaceRoot, '.pomade')).then(() => true, () => false)).toBe(true)
    expect(await fs.readdir(stableWs)).toEqual([])

    // A with-Pomade backend: this Pomade's home, no stable command folder on PATH, no tab.
    await expect
      .poll(async () => {
        const text = await fs.readFile(join(fixture.userDataDir, 'app-state', APP_ID, 'state.json'), 'utf8').catch(() => '{}')
        return (JSON.parse(text) as { backend?: unknown }).backend ?? null
      }, { timeout: 20000 })
      .toMatchObject({ home: ownHome, tabId: null })
    const state = JSON.parse(await fs.readFile(join(fixture.userDataDir, 'app-state', APP_ID, 'state.json'), 'utf8')) as {
      backend: { path: string }
    }
    expect(state.backend.path.split(':')).not.toContain(join(stableHome, 'bin'))

    // What every pty and child starts from: no inherited POMADE_* and no stable command folder.
    const env = await app.evaluate(() => ({ ...process.env }))
    expect(Object.keys(env).filter((k) => k.startsWith('POMADE_') && !k.startsWith('POMADE_TEST_') && k !== 'POMADE_DEV_APPS')).toEqual([])
    expect((env.PATH ?? '').split(':')).not.toContain(join(stableHome, 'bin'))

    await app.close()
    app = null
    expect(await snapshot(stableHome)).toEqual(before)
  })

  test("refuses the installed Pomade's workspace — named by its input or by app.json — unless allowed", async () => {
    const ud = await tempDir('pomade-t346-ud-')
    const base = { HOME: user, PATH: process.env.PATH ?? '/usr/bin:/bin', POMADE_MAIN_USER_DATA: ud }
    // Named through a symlink: compared by realpath.
    await fs.symlink(stableWs, join(tmp, 'stable-link'))
    const byInput = await runAppToExit({ ...base, POMADE_MAIN_WORKSPACE: join(tmp, 'stable-link') })
    expect(byInput.code).toBe(1)
    expect(byInput.stderr).toContain(`refused the workspace ${join(tmp, 'stable-link')} — the installed Pomade's`)

    await fs.writeFile(join(ud, 'app.json'), JSON.stringify({ workspaceRoot: stableWs }))
    const byAppJson = await runAppToExit(base)
    expect(byAppJson.code).toBe(1)
    expect(byAppJson.stderr).toContain(`refused the workspace ${stableWs}`)
    expect(await fs.readdir(stableWs)).toEqual([])

    app = await launchApp({ workspaceRoot: stableWs, userDataDir: ud }, { HOME: user, POMADE_ALLOW_STABLE_WORKSPACE: '1' })
    const page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
    await app.close()
    app = null
    await fs.rm(ud, { recursive: true, force: true })
  })

  test("refuses the installed Pomade's home or user data as its own", async () => {
    const ud = await tempDir('pomade-t346-ud-')
    const base = { HOME: user, PATH: process.env.PATH ?? '/usr/bin:/bin', POMADE_MAIN_WORKSPACE: fixture.workspaceRoot }
    const home = await runAppToExit({ ...base, POMADE_MAIN_USER_DATA: ud, POMADE_MAIN_HOME: stableHome })
    expect(home.code).toBe(1)
    expect(home.stderr).toContain(`Pomade (dev): refused POMADE_MAIN_HOME=${stableHome} — it is the stable Pomade's; quitting.`)
    const userData = await runAppToExit({ ...base, POMADE_MAIN_USER_DATA: join(user, 'Library', 'Application Support', 'Pomade') })
    expect(userData.code).toBe(1)
    expect(userData.stderr).toContain('refused POMADE_MAIN_USER_DATA=')
    expect(await snapshot(stableHome)).toEqual(before)
    await fs.rm(ud, { recursive: true, force: true })
  })
})
