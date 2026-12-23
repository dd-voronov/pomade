// modules: core
// T-424 e2e — a Pomade opened while another one quits on the same workspace. The quitting one marks its
// workspace lock once its quit is certain; the new one waits for its end, silently, then opens. A
// holder that dies is replaced at once, one that overstays the longest quit raises the lock's alert.
// Asked to open while it quits (Electron's `activate`), Pomade itself starts again once it has ended.
// The holder that overstays is a stand-in process with a lock written for it. Long-lived child
// processes → heavy project.

import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { buildLifeApp, LifeBackend } from './fixtures/life-app'
import { tempDir } from './fixtures/temp'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

const POMADE_BIN = resolve(__dirname, '../bin/pomade')
/** The longest wait for a quitting holder (`workspace-lock-core.ts` `QUIT_WAIT_MAX_MS`). */
const QUIT_WAIT_MAX_MS = 30_000

interface LockRecord {
  pid: number
  build: string
  since: number
  processStartedAt: number
  token: string
  quittingAt?: number
}

let ws: Fixture
let backend: LifeBackend | null = null
const apps: ElectronApplication[] = []
const closed = new WeakSet<ElectronApplication>()
const standIns: ChildProcess[] = []
const folders: string[] = []
/** Set by a test in which a Pomade starts by itself, until it has ended that one. */
let mayStartAgain = false

/** The Pomades that run on this test's user data, by pid: each names it in its own environment. */
function running(): number[] {
  const own = `POMADE_MAIN_USER_DATA=${ws.userDataDir} `
  return execFileSync('/bin/ps', ['-axEww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n')
    .filter((line) => `${line} `.includes(own) && line.includes('/MacOS/Electron '))
    .map((line) => Number(line.trim().split(/\s+/)[0]))
}

/** Nothing starts in the time a Pomade asked to open again takes, and more. */
async function nothingStarts(): Promise<void> {
  const from = Date.now()
  while (Date.now() - from < 2500) {
    expect(running()).toEqual([])
    await new Promise((r) => setTimeout(r, 100))
  }
}

const askToOpen = (app: ElectronApplication): Promise<boolean> => app.evaluate(({ app: a }) => a.emit('activate'))

const lockFile = (): string => join(ws.workspaceRoot, '.pomade/state/instance.lock')
const readLock = async (): Promise<LockRecord> => JSON.parse(await fs.readFile(lockFile(), 'utf8')) as LockRecord

async function temp(prefix: string): Promise<string> {
  const dir = await tempDir(prefix)
  folders.push(dir)
  return dir
}

async function launch(env: Record<string, string> = {}, target: { workspaceRoot: string; userDataDir?: string } = ws): Promise<ElectronApplication> {
  const app = await launchApp({ workspaceRoot: target.workspaceRoot, userDataDir: target.userDataDir ?? (await temp('pomade-ud-reopen-')) }, env)
  app.once('close', () => closed.add(app))
  apps.push(app)
  return app
}

/** Another Pomade on the same workspace, with its own user data. */
const launchSecond = (env: Record<string, string> = {}): Promise<ElectronApplication> =>
  launch(env, { workspaceRoot: ws.workspaceRoot })

async function openPage(app: ElectronApplication): Promise<Page> {
  const page = await firstAppWindow(app)
  await expect(page.getByTestId('app-shell')).toBeVisible()
  return page
}

const alertsOf = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(() => (globalThis.__pomadeAlerts?.shown ?? []).map((a) => a.message))

const windowsOf = (app: ElectronApplication): Promise<number> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)

/** When the process ends, and how. */
async function ended(proc: ChildProcess): Promise<{ at: number; code: number | null }> {
  if (proc.exitCode === null && proc.signalCode === null) await once(proc, 'exit')
  return { at: Date.now(), code: proc.exitCode }
}

/** The first Pomade, with an app whose backend works on for `settleMs` after it was told to stop. */
async function launchWithSlowBackend(settleMs: number, env: Record<string, string> = {}): Promise<ElectronApplication> {
  const build = await buildLifeApp(join(await temp('pomade-reopen-'), 'slow-life'), 'slow-life', { stopGraceMs: 10_000, settleMs })
  execFileSync(POMADE_BIN, ['apps', 'install', build], { env: { ...process.env, POMADE_USER_DATA: ws.userDataDir } })
  backend = new LifeBackend(ws.userDataDir, 'slow-life')
  const app = await launch(env, ws)
  await openPage(app)
  await backend.connected()
  return app
}

/** A lock whose holder is a process that never quits, marked as quitting since `markedAgo` ms. */
async function heldByStandIn(markedAgo: number): Promise<LockRecord> {
  const proc = spawn('/bin/sleep', ['120'], { stdio: 'ignore' })
  standIns.push(proc)
  const now = Date.now()
  const lock: LockRecord = { pid: proc.pid!, build: 'dev', since: now, processStartedAt: now, token: 'stand-in', quittingAt: now - markedAgo }
  await fs.mkdir(join(ws.workspaceRoot, '.pomade/state'), { recursive: true })
  await fs.writeFile(lockFile(), JSON.stringify(lock))
  return lock
}

test.beforeEach(async () => {
  ws = await createFixtureWorkspace()
})

test.afterEach(async () => {
  for (const proc of standIns.splice(0)) proc.kill('SIGKILL')
  for (const app of apps.splice(0)) if (!closed.has(app)) await app.close().catch(() => undefined)
  // A Pomade that started by itself is no `apps` entry; one may still be on its way.
  if (mayStartAgain) {
    mayStartAgain = false
    for (const from = Date.now(); Date.now() - from < 5000 && running().length === 0; ) await new Promise((r) => setTimeout(r, 100))
  }
  for (const pid of running()) process.kill(pid, 'SIGKILL')
  await backend?.kill()
  backend = null
  await ws?.cleanup()
  for (const dir of folders.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})

test('a Pomade opened while the first one\'s backend saves for 5 s asks nothing and opens once the first has ended; an open or cancelled quit question marks nothing', async () => {
  test.slow()
  const first = await launchWithSlowBackend(5000, { POMADE_TEST_QUIT_CONFIRM: '1' })
  const page = await firstAppWindow(first)
  const before = await readLock()
  expect(before.pid).toBe(first.process().pid)
  expect(before).not.toHaveProperty('quittingAt')

  await first.evaluate(({ app }) => app.quit())
  await expect(page.getByTestId('quit-confirm')).toBeVisible()
  expect(await readLock()).toEqual(before)
  await page.getByTestId('quit-cancel').click()
  await expect(page.getByTestId('quit-confirm')).toHaveCount(0)
  expect(await readLock()).toEqual(before)

  // A page that wants to keep the window does not stop a confirmed quit. Main answers for it, so
  // Playwright, which would dismiss the dialog, is told to leave it alone.
  page.on('dialog', () => undefined)
  await page.evaluate(() => window.addEventListener('beforeunload', (e) => e.preventDefault()))
  const firstEnd = ended(first.process())
  await page.evaluate(() => window.pomade.app.confirmQuit()).catch(() => undefined)
  await expect.poll(async () => (await readLock()).quittingAt).toBeGreaterThan(before.since)
  const { quittingAt, ...rest } = await readLock()
  expect(quittingAt).toBeDefined()
  expect(rest).toEqual(before)

  const second = await launchSecond()
  expect(await windowsOf(second)).toBe(0)
  expect(first.process().exitCode).toBeNull()

  await openPage(second)
  const { at, code } = await firstEnd
  expect(code).toBe(0)
  expect(await alertsOf(second)).toEqual([])
  const now = await readLock()
  expect(now.pid).toBe(second.process().pid)
  expect(now).not.toHaveProperty('quittingAt')
  expect(now.since).toBeGreaterThanOrEqual(at - 50)

  const saved = await backend!.lines('saved')
  expect(saved).toHaveLength(20)
  expect(saved.every((l) => l.ok === true)).toBe(true)
  expect(await backend!.lines('exit')).toHaveLength(1)
})

test('a quitting Pomade that dies is replaced at once', async () => {
  test.slow()
  const first = await launchWithSlowBackend(9000)
  await first.evaluate(({ app }) => app.quit())
  await expect.poll(async () => (await readLock()).quittingAt).toBeDefined()
  const second = await launchSecond()
  expect(await windowsOf(second)).toBe(0)

  const firstEnd = ended(first.process())
  first.process().kill('SIGKILL')
  const { at } = await firstEnd
  await openPage(second)
  expect(await alertsOf(second)).toEqual([])
  const lock = await readLock()
  expect(lock.pid).toBe(second.process().pid)
  expect(lock.since - at).toBeLessThan(3000)
})

test('one that has not ended in the longest time a quit takes raises the question', async () => {
  const lock = await heldByStandIn(QUIT_WAIT_MAX_MS - 5000)
  const second = await launchSecond({ POMADE_TEST_ALERT_ANSWERS: JSON.stringify(['Quit']) })
  const { at, code } = await ended(second.process())
  expect(code).toBe(0)
  expect(at - lock.quittingAt!).toBeGreaterThanOrEqual(QUIT_WAIT_MAX_MS)
  expect(await readLock()).toEqual(lock)
})

test('a Pomade that waits can be ended meanwhile and leaves the lock alone', async () => {
  const lock = await heldByStandIn(0)
  const second = await launchSecond()
  const from = Date.now()
  await expect.poll(() => Date.now() - from).toBeGreaterThan(2000)
  expect(await windowsOf(second)).toBe(0)
  const end = ended(second.process())
  second.process().kill('SIGTERM')
  expect((await end).at - lock.quittingAt!).toBeLessThan(QUIT_WAIT_MAX_MS)
  expect(await readLock()).toEqual(lock)
})

test('a switch to a workspace whose Pomade quits asks at once', async () => {
  const lock = await heldByStandIn(0)
  const other = await createFixtureWorkspace()
  try {
    const app = await launch({ POMADE_TEST_ALERT_ANSWERS: JSON.stringify(['Choose another workspace…']) }, other)
    await openPage(app)
    await app.evaluate(({ Menu }, root) => {
      process.env.POMADE_PICK_ROOT = root
      Menu.getApplicationMenu()?.getMenuItemById('menu-change-workspace')?.click()
    }, ws.workspaceRoot)
    await expect.poll(() => alertsOf(app)).toEqual([expect.stringContaining('This workspace is open in another Pomade')])
    expect(await readLock()).toEqual(lock)
    await app.close()
  } finally {
    await other.cleanup()
  }
})

/** The Pomade that started by itself: the only one, on the workspace of the one that ended at `at`. */
async function startedAgain(at: number): Promise<void> {
  await expect.poll(async () => running().includes((await readLock().catch(() => null))?.pid ?? 0), { timeout: 15_000 }).toBe(true)
  const pids = running()
  expect(pids).toHaveLength(1)
  const lock = await readLock()
  expect(lock.pid).toBe(pids[0])
  expect(lock.processStartedAt).toBeGreaterThan(at - 1500)
  expect(lock).not.toHaveProperty('quittingAt')
  // It quits like any other, and stays away.
  process.kill(pids[0], 'SIGTERM')
  await expect.poll(running, { timeout: 10_000 }).toEqual([])
  mayStartAgain = false
  await nothingStarts()
}

test('asked to open again and again while its backend saves, Pomade starts once more when it has ended', async () => {
  test.slow()
  const first = await launchWithSlowBackend(3000)
  mayStartAgain = true
  const firstEnd = ended(first.process())
  await first.evaluate(({ app }) => app.quit())
  await expect.poll(async () => (await readLock()).quittingAt).toBeDefined()
  await askToOpen(first)
  await askToOpen(first)
  expect(await windowsOf(first)).toBe(0)
  expect(running()).toEqual([first.process().pid])
  const { at, code } = await firstEnd
  expect(code).toBe(0)
  expect(await backend!.lines('saved')).toHaveLength(12)
  await startedAgain(at)
})

test('a plain quit starts nothing, also when Pomade was asked to open while its question was open', async () => {
  const first = await launch({ POMADE_TEST_QUIT_CONFIRM: '1' }, ws)
  const page = await openPage(first)
  await first.evaluate(({ app }) => app.quit())
  await expect(page.getByTestId('quit-confirm')).toBeVisible()
  await askToOpen(first)
  await page.getByTestId('quit-cancel').click()
  await askToOpen(first)
  expect(await windowsOf(first)).toBe(1)
  const firstEnd = ended(first.process())
  await page.evaluate(() => window.pomade.app.confirmQuit()).catch(() => undefined)
  await firstEnd
  await nothingStarts()
})

test('a quit that belongs to a logout or shutdown starts nothing, whatever asked to open', async () => {
  const first = await launch({}, ws)
  await openPage(first)
  const firstEnd = ended(first.process())
  await first.evaluate(({ app, powerMonitor }) => {
    powerMonitor.emit('shutdown')
    app.quit()
    app.emit('activate')
  })
  expect((await firstEnd).code).toBe(0)
  await nothingStarts()
})

test('a request right after the quit is confirmed counts, and one that had to be killed at the exit deadline starts again too', async () => {
  test.slow()
  const first = await launch({}, ws)
  await openPage(first)
  const main = first.process().pid!
  const gpu = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols[1] === String(main) && cols.includes('--type=gpu-process'))
    .map((cols) => Number(cols[0]))
  expect(gpu).toHaveLength(1)
  mayStartAgain = true
  const proc = first.process()
  const firstEnd = ended(proc)
  // A helper that does not answer holds Chromium's teardown up (quit-exit-deadline.spec.ts).
  process.kill(gpu[0], 'SIGSTOP')
  await first.evaluate(({ app }) => {
    app.quit()
    app.emit('activate')
  })
  const { at } = await firstEnd
  expect(proc.signalCode).toBe('SIGKILL')
  await startedAgain(at)
})
