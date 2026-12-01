// modules: core
// Pomade T-134 e2e — the per-workspace lock. Two app processes (own user data each) at one temp
// workspace: the second meets the native alert (answered through the `__pomadeAlerts` hook, seeded
// by POMADE_TEST_ALERT_ANSWERS because it shows before a spec can reach main) and never opens the
// held workspace unless told "Open anyway"; a killed holder leaves a stale lock the next Pomade
// takes silently; a clean quit and a workspace switch let the lock go.

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { firstAppWindow, launchApp } from './fixtures/app'
import { tempDir } from './fixtures/temp'

interface Lock {
  pid: number
  build: string
  token: string
}

const HELD_BUTTONS = ['Choose another workspace…', 'Quit', 'Open anyway']
const HELD_MESSAGE = /^This workspace is open in another Pomade \(dev build, since \d\d:\d\d\)\.$/

let ws: Fixture
let ws2: Fixture
const apps: ElectronApplication[] = []
const closed = new WeakSet<ElectronApplication>()
const cleanups: (() => Promise<void>)[] = []

const lockFile = (root: string): string => join(root, '.pomade/state/instance.lock')

async function readLock(root: string): Promise<Lock | null> {
  try {
    return JSON.parse(await fs.readFile(lockFile(root), 'utf8')) as Lock
  } catch {
    return null
  }
}

/** Every file under `.pomade/state/` with its bytes and mtime — what a second Pomade must not change. */
async function stateSnapshot(root: string): Promise<string[]> {
  const dir = join(root, '.pomade/state')
  const out: string[] = []
  for (const name of (await fs.readdir(dir)).sort()) {
    const st = await fs.stat(join(dir, name))
    if (st.isFile()) out.push(`${name} ${st.mtimeMs} ${await fs.readFile(join(dir, name), 'utf8')}`)
  }
  return out
}

/** Launch a Pomade at `root` with its own user data; `env` adds the hook seeds. */
async function launch(root: string, env: Record<string, string> = {}): Promise<ElectronApplication> {
  const userDataDir = await tempDir('pomade-ud-lock-')
  cleanups.push(() => fs.rm(userDataDir, { recursive: true, force: true }))
  const app = await launchApp({ workspaceRoot: root, userDataDir }, env)
  app.once('close', () => closed.add(app))
  apps.push(app)
  return app
}

async function openPage(app: ElectronApplication): Promise<Page> {
  const page = await firstAppWindow(app)
  await expect(page.getByTestId('app-shell').or(page.getByTestId('pick-workspace'))).toBeVisible()
  return page
}

const rootOf = (page: Page): Promise<string | null> => page.evaluate(async () => (await window.pomade.workspace.get()).root)

const alertsOf = (app: ElectronApplication): Promise<{ message: string; detail?: string; buttons: string[] }[]> =>
  app.evaluate(() => globalThis.__pomadeAlerts?.shown ?? [])

/** The process's exit code once it exits; a Pomade still running after `ms` fails the spec. */
const exited = (app: ElectronApplication, ms = 10_000): Promise<number | null> =>
  new Promise((resolve, reject) => {
    const proc = app.process()
    if (proc.exitCode !== null) return resolve(proc.exitCode)
    const timer = setTimeout(() => reject(new Error(`still running after ${ms} ms`)), ms)
    proc.once('exit', (code) => {
      clearTimeout(timer)
      resolve(code)
    })
  })

test.beforeEach(async () => {
  ws = await createFixtureWorkspace()
  ws2 = await createFixtureWorkspace()
})

test.afterEach(async () => {
  for (const app of apps.splice(0)) {
    if (!closed.has(app)) await app.close()
  }
  await ws?.cleanup()
  await ws2?.cleanup()
  for (const c of cleanups.splice(0)) await c()
})

test('a second Pomade on a held workspace gets the alert; "Choose another workspace…" opens another and the held one stays untouched', async () => {
  const a = await launch(ws.workspaceRoot)
  await openPage(a)
  const aPid = a.process().pid
  expect((await readLock(ws.workspaceRoot))?.pid).toBe(aPid)
  const before = await stateSnapshot(ws.workspaceRoot)

  const b = await launch(ws.workspaceRoot, {
    POMADE_TEST_ALERT_ANSWERS: JSON.stringify(['Choose another workspace…']),
    POMADE_TEST_PICK_ANSWERS: JSON.stringify([ws2.workspaceRoot])
  })
  const bPage = await openPage(b)

  const shown = await alertsOf(b)
  expect(shown).toHaveLength(1)
  expect(shown[0].message).toMatch(HELD_MESSAGE)
  expect(shown[0].detail).toBe(ws.workspaceRoot)
  expect(shown[0].buttons).toEqual(HELD_BUTTONS)

  expect(await rootOf(bPage)).toBe(ws2.workspaceRoot)
  expect((await readLock(ws2.workspaceRoot))?.pid).toBe(b.process().pid)
  expect((await readLock(ws.workspaceRoot))?.pid).toBe(aPid)
  expect(await stateSnapshot(ws.workspaceRoot)).toEqual(before)
})

test('"Choose another workspace…" then cancel leaves the second Pomade on the first-run picker', async () => {
  const a = await launch(ws.workspaceRoot)
  await openPage(a)
  const before = await stateSnapshot(ws.workspaceRoot)

  const b = await launch(ws.workspaceRoot, { POMADE_TEST_ALERT_ANSWERS: JSON.stringify(['Choose another workspace…']) })
  const bPage = await openPage(b)
  await expect(bPage.getByTestId('pick-workspace')).toBeVisible()
  expect(await rootOf(bPage)).toBeNull()
  expect(await stateSnapshot(ws.workspaceRoot)).toEqual(before)
})

test('"Quit" ends the second Pomade before it writes anything', async () => {
  const a = await launch(ws.workspaceRoot)
  await openPage(a)
  const lock = await readLock(ws.workspaceRoot)
  const before = await stateSnapshot(ws.workspaceRoot)

  const b = await launch(ws.workspaceRoot, { POMADE_TEST_ALERT_ANSWERS: JSON.stringify(['Quit']) })
  expect(await exited(b)).toBe(0)
  expect(await readLock(ws.workspaceRoot)).toEqual(lock)
  expect(await stateSnapshot(ws.workspaceRoot)).toEqual(before)
})

test('"Open anyway" asks again, then takes the lock over; the displaced Pomade quitting leaves it', async () => {
  const a = await launch(ws.workspaceRoot)
  await openPage(a)

  const b = await launch(ws.workspaceRoot, {
    POMADE_TEST_ALERT_ANSWERS: JSON.stringify(['Open anyway', 'Cancel', 'Open anyway', 'Open anyway'])
  })
  const bPage = await openPage(b)
  const shown = await alertsOf(b)
  expect(shown.map((s) => s.message)).toEqual([
    expect.stringMatching(HELD_MESSAGE),
    'Open this workspace anyway?',
    expect.stringMatching(HELD_MESSAGE),
    'Open this workspace anyway?'
  ])
  expect(shown[1].buttons).toEqual(['Open anyway', 'Cancel'])
  expect(await rootOf(bPage)).toBe(ws.workspaceRoot)
  const bLock = await readLock(ws.workspaceRoot)
  expect(bLock?.pid).toBe(b.process().pid)

  await a.close()
  expect(await readLock(ws.workspaceRoot)).toEqual(bLock)
  await b.close()
  expect(await readLock(ws.workspaceRoot)).toBeNull()
})

test('a killed Pomade leaves a stale lock the next one takes without asking', async () => {
  const a = await launch(ws.workspaceRoot)
  await openPage(a)
  const aPid = a.process().pid
  const gone = exited(a)
  a.process().kill('SIGKILL')
  await gone
  expect((await readLock(ws.workspaceRoot))?.pid).toBe(aPid)

  const b = await launch(ws.workspaceRoot)
  const bPage = await openPage(b)
  expect(await alertsOf(b)).toEqual([])
  expect(await rootOf(bPage)).toBe(ws.workspaceRoot)
  expect((await readLock(ws.workspaceRoot))?.pid).toBe(b.process().pid)
})

test('a clean quit releases the lock; the next Pomade opens without asking', async () => {
  const a = await launch(ws.workspaceRoot)
  await openPage(a)
  expect((await readLock(ws.workspaceRoot))?.pid).toBe(a.process().pid)
  await a.close()
  expect(await readLock(ws.workspaceRoot)).toBeNull()

  const b = await launch(ws.workspaceRoot)
  const bPage = await openPage(b)
  expect(await alertsOf(b)).toEqual([])
  expect(await rootOf(bPage)).toBe(ws.workspaceRoot)
})

test('a switch to a held workspace asks first; a switch to a free one moves the lock', async () => {
  const a = await launch(ws.workspaceRoot)
  const aPage = await openPage(a)
  const holder = await launch(ws2.workspaceRoot)
  await openPage(holder)

  const switchTo = async (target: string): Promise<void> => {
    await a.evaluate(({ Menu }, t) => {
      process.env.POMADE_PICK_ROOT = t
      Menu.getApplicationMenu()?.getMenuItemById('menu-change-workspace')?.click()
    }, target)
  }

  // Held: "Choose another workspace…", then cancel the folder dialog → A stays where it is.
  await a.evaluate(() => {
    globalThis.__pomadeAlerts = { answers: ['Choose another workspace…'], shown: [] }
    globalThis.__pomadePick = { answers: [null], requests: [] }
  })
  await switchTo(ws2.workspaceRoot)
  await expect.poll(async () => (await alertsOf(a)).length).toBe(1)
  await expect.poll(() => a.evaluate(() => globalThis.__pomadePick?.requests.length ?? 0)).toBe(1)
  expect(await rootOf(aPage)).toBe(ws.workspaceRoot)
  expect((await readLock(ws.workspaceRoot))?.pid).toBe(a.process().pid)
  expect((await readLock(ws2.workspaceRoot))?.pid).toBe(holder.process().pid)

  // Free: the holder quits, A switches; the old workspace's lock goes, the new one names A.
  await holder.close()
  await switchTo(ws2.workspaceRoot)
  await expect.poll(() => rootOf(aPage)).toBe(ws2.workspaceRoot)
  expect((await readLock(ws2.workspaceRoot))?.pid).toBe(a.process().pid)
  expect(await readLock(ws.workspaceRoot)).toBeNull()
  expect(await alertsOf(a)).toHaveLength(1)
})
