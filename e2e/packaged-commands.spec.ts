// modules: core
// T-254 e2e — Pomade's own commands in a packaged Pomade (docs/HOST-API.md §2 "Commands"). The
// built app (`out/`) is packaged with electron-builder (`--dir`: the app bundle, no installer) into
// a temp folder; that Pomade starts on test folders, writes its command folder and quits. Then its
// `pomade` and `pomade-git` shims run with Pomade closed and no Node on PATH: Pomade's own runtime
// runs the commands from inside its app archive, and `pomade projects` lists the workspace's projects.

import { execFile, spawn, spawnSync } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

import { expect, test } from '@playwright/test'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { tempDir } from './fixtures/temp'

const REPO = resolve(__dirname, '..')
const BUILDER = join(REPO, 'node_modules/.bin/electron-builder')
/** No Node here: /usr/bin and /bin carry none on macOS. */
const NO_NODE_PATH = '/usr/bin:/bin'

test.describe('T-254 Pomade\'s own commands in a packaged Pomade', () => {
  let fixture: Fixture
  let tmp: string
  let pomadeHome: string
  let bin: string

  /** Package `out/` with the repo's electron-builder config: the app bundle only, unsigned, the
   *  Electron already in node_modules, native modules as they are. */
  async function packageApp(output: string): Promise<string> {
    await promisify(execFile)(
      BUILDER,
      ['--mac', '--dir', '--projectDir', REPO, `-c.directories.output=${output}`, '-c.npmRebuild=false', '-c.mac.identity=null', `-c.electronDist=${join(REPO, 'node_modules/electron/dist')}`],
      { cwd: REPO, timeout: 120000 }
    )
    const [arch] = (await fs.readdir(output)).filter((n) => n.startsWith('mac'))
    return join(output, arch, 'Pomade.app')
  }

  /** Start the packaged Pomade on the test folders, wait for its command folder, stop it (a stop
   *  signal quits without the confirmation) and wait until it has quit. */
  async function runPomadeOnce(appBundle: string, bundledApps: string): Promise<void> {
    const child = spawn(join(appBundle, 'Contents/MacOS/Pomade'), [], {
      env: {
        HOME: process.env.HOME ?? '',
        PATH: NO_NODE_PATH,
        TMPDIR: process.env.TMPDIR ?? '',
        NODE_ENV: 'test',
        POMADE_MAIN_HOME: pomadeHome,
        POMADE_MAIN_USER_DATA: fixture.userDataDir,
        POMADE_MAIN_WORKSPACE: fixture.workspaceRoot,
        POMADE_BUNDLED_APPS: bundledApps
      },
      stdio: 'ignore'
    })
    const exited = new Promise<void>((done) => child.on('exit', () => done()))
    try {
      await expect.poll(() => existsSync(join(bin, 'pomade')) && existsSync(join(bin, 'pomade-git')), { timeout: 30000 }).toBe(true)
    } finally {
      child.kill('SIGTERM')
      await exited
    }
  }

  test.beforeAll(async () => {
    test.setTimeout(180000)
    fixture = await createFixtureWorkspace()
    tmp = await tempDir('pomade-pkg-')
    pomadeHome = join(tmp, 'home')
    bin = join(pomadeHome, 'bin')
    const bundledApps = join(tmp, 'bundled')
    await fs.mkdir(bundledApps)
    await runPomadeOnce(await packageApp(join(tmp, 'release')), bundledApps)
  })

  test.afterAll(async () => {
    await fixture?.cleanup()
    if (tmp) await fs.rm(tmp, { recursive: true, force: true })
  })

  test('the shims run the commands inside the app archive with Pomade\'s runtime', async () => {
    for (const name of ['pomade', 'pomade-git']) {
      const shim = await fs.readFile(join(bin, name), 'utf8')
      expect(shim.split('\n')[1]).toMatch(new RegExp(`^# Pomade command shim — ${name}, Pomade's own command`))
      expect(shim).toContain(`POMADE_HOME='${pomadeHome}'`)
      expect(shim).toContain(`POMADE_USER_DATA='${fixture.userDataDir}'`)
      expect(shim).toContain(`ELECTRON_RUN_AS_NODE='1'`)
      expect(shim).toMatch(new RegExp(`/Pomade\\.app/Contents/MacOS/Pomade' '[^']*/Pomade\\.app/Contents/Resources/app\\.asar/out/main/${name}\\.js' "\\$@"\\n$`))
    }
  })

  test('with Pomade closed and no Node on PATH, `pomade projects` lists the projects with their stable ids', async () => {
    const env = { HOME: process.env.HOME ?? '', PATH: NO_NODE_PATH }
    expect(spawnSync('/bin/sh', ['-c', 'command -v node'], { env }).status).not.toBe(0)
    const r = spawnSync(join(bin, 'pomade'), ['projects', '--json'], { encoding: 'utf8', env })
    expect(r.stderr).toBe('')
    expect(r.status).toBe(0)
    expect(JSON.parse(r.stdout)).toEqual({
      workspace: fixture.workspaceRoot,
      projects: [
        { id: fixture.projects.alpha, name: 'Alpha', root: 'Projects/alpha', path: join(fixture.workspaceRoot, 'Projects/alpha') },
        { id: fixture.projects.beta, name: 'Beta', root: 'Projects/beta', path: join(fixture.workspaceRoot, 'Projects/beta') }
      ]
    })
    // The rest of the command runs too, on this Pomade's user data.
    const list = spawnSync(join(bin, 'pomade'), ['apps', 'list'], { encoding: 'utf8', env })
    expect(list.status).toBe(0)
    expect(list.stdout).toContain(`User data: ${fixture.userDataDir}`)
    const git = spawnSync(join(bin, 'pomade-git'), ['--help'], { encoding: 'utf8', env })
    expect(git.status).toBe(0)
    expect(git.stdout).toMatch(/^Usage: pomade-git <operation> <repo…>/)
  })
})
