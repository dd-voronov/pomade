// modules: core
// T-287 e2e — the launch `host.json` records (docs/HOST-API.md §2 "Commands", "The Pomade home"):
// a dev Pomade started as `electron .` (as `npm run dev` starts it) records an absolute launch, and
// running that launch from another folder starts the same Pomade — it answers on its socket. A dev
// Pomade with no dev server and no built renderer quits at once with the reason, so
// `launchPomade()` fails fast instead of waiting out its timeout. Every Pomade here runs on temp
// user data and a temp home; the spec kills the process group it started.

import { spawn, spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { connectSocket, launchPomade } from 'pomade-kit/node'
import type { HostRecord } from 'pomade-kit/protocol'

import { firstAppWindow } from './fixtures/app'
import { appKeyOf, socketPathOf } from './fixtures/socket-client'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const ROOT = resolve(__dirname, '..')
const ELECTRON = resolve(ROOT, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')

function killGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    // Gone already.
  }
}

async function readRecord(home: string): Promise<HostRecord> {
  return JSON.parse(await fs.readFile(join(home, 'host.json'), 'utf8')) as HostRecord
}

test.describe('T-287 the host.json launch', () => {
  let fixture: Fixture
  let home: string
  let app: ElectronApplication | null = null
  let launchedPid: number | null = null

  test.beforeEach(async () => {
    fixture = await createFixtureWorkspace()
    home = await tempDir('pomade-home-')
  })

  test.afterEach(async () => {
    await app?.close().catch(() => undefined)
    app = null
    if (launchedPid !== null) killGroup(launchedPid)
    launchedPid = null
    await fixture?.cleanup()
    await fs.rm(home, { recursive: true, force: true })
  })

  test('a Pomade started as `electron .` records an absolute launch that starts it from another folder', async () => {
    app = await electron.launch({
      args: ['.'],
      cwd: ROOT,
      env: {
        ...process.env,
        POMADE_MAIN_WORKSPACE: fixture.workspaceRoot,
        POMADE_MAIN_USER_DATA: fixture.userDataDir,
        POMADE_MAIN_HOME: home,
        NODE_ENV: 'test'
      }
    })
    await expect((await firstAppWindow(app)).getByTestId('app-shell')).toBeVisible()
    await expect.poll(async () => (await readRecord(home).catch(() => null))?.launch.argv ?? null).toEqual([ELECTRON, ROOT])
    const record = await readRecord(home)
    expect(record.launch.env).toMatchObject({ POMADE_MAIN_USER_DATA: fixture.userDataDir, POMADE_MAIN_HOME: home })
    await app.close()
    app = null

    // Run the record as a caller would, from a folder that is not the app's.
    const elsewhere = await tempDir('pomade-cwd-')
    const [program, ...args] = record.launch.argv
    const child = spawn(program, args, { cwd: elsewhere, detached: true, stdio: 'ignore', env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, ...record.launch.env } })
    launchedPid = child.pid ?? null
    // The same Pomade: it answers on this userData's socket, to the platform key it issued.
    const key = await appKeyOf(fixture.userDataDir, 'pomade')
    await expect
      .poll(
        async () => {
          const r = await connectSocket({ socketPath: socketPathOf(fixture.userDataDir), appId: 'pomade', key, role: 'command', env: {} })
          if (r.status === 'connected') r.host.close()
          return r.status
        },
        { timeout: 30000 }
      )
      .toBe('connected')
    await fs.rm(elsewhere, { recursive: true, force: true })
  })

  test('a dev Pomade without a dev server or a built renderer quits at once; launchPomade fails fast', async () => {
    // A build of this Pomade with main and preload but no renderer.
    // Real path: the reason names the folder main runs from (the temp root is under /tmp → /private/tmp).
    const build = await fs.realpath(await tempDir('pomade-norenderer-'))
    await fs.mkdir(join(build, 'out'))
    for (const part of ['main', 'preload']) spawnSync('/bin/cp', ['-c', '-R', join(ROOT, 'out', part), join(build, 'out', part)])
    await fs.copyFile(join(ROOT, 'package.json'), join(build, 'package.json'))
    await fs.symlink(join(ROOT, 'node_modules'), join(build, 'node_modules'))
    const launch = { argv: [ELECTRON, build], env: { NODE_ENV: 'test', POMADE_MAIN_USER_DATA: fixture.userDataDir, POMADE_MAIN_WORKSPACE: fixture.workspaceRoot } }

    const direct = spawnSync(launch.argv[0], launch.argv.slice(1), { env: { ...process.env, ...launch.env }, encoding: 'utf8', timeout: 30000 })
    expect(direct.status).toBe(1)
    expect(direct.stderr).toContain(`no built renderer at ${join(build, 'out/renderer/index.html')}`)

    const record: HostRecord = { socket: socketPathOf(fixture.userDataDir), launch }
    await fs.writeFile(join(home, 'host.json'), JSON.stringify(record))
    const started = Date.now()
    const r = await launchPomade({ env: { POMADE_HOME: home }, appId: 'pomade', key: 'unused', role: 'command', readyTimeoutMs: 60000 })
    expect(r).toMatchObject({ status: 'failed', reason: 'Pomade exited before Pomade was ready (code 1)' })
    expect(Date.now() - started).toBeLessThan(20000)
    await fs.rm(build, { recursive: true, force: true })
  })
})
