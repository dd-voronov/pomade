// modules: core, editor
// T-334 e2e — the performance log and profile capture. The stable Pomade writes one line a minute
// (tuned to 1 s here) into the workspace's `Apps/Pomade/perf/`: a `start` line opens the run, each
// minute carries the typing delay of the key presses typed, tagged with the active doc's kind, view,
// extension and size (never its path), and the processes' metrics; a clean quit adds the minute in
// progress and a `quit` line; the next launch's `start` says whether the run before it ended
// cleanly. View ▸ Capture Performance Profile records a trace with JS samples beside the log and
// toasts its file. The analysis script reads the folder.
// Set POMADE_TEST_SHOTS=<dir> for screenshots.

import { spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'

import { firstAppWindow, launchApp } from './fixtures/app'
import { docTab } from './fixtures/stores'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'
import { saveShot, shotsDir } from './fixtures/shots'

const SHOTS = shotsDir(__filename)
const SCRIPT = resolve(__dirname, '../scripts/perf-report.mjs')
const DOC = 'perf-notes.md'
const DOC_TEXT = `# Perf notes\n\n${'Plain line of text for the size check.\n'.repeat(100)}`
const ENV = {
  POMADE_TEST_BUILD_FLAVOR: 'stable',
  POMADE_TEST_PERF_INTERVAL_MS: '1000',
  POMADE_TEST_PERF_PROFILE_MS: '1500'
}

/** A trace file's events: Chromium writes `{ traceEvents: [...] }` or the bare array. */
async function traceEvents(path: string): Promise<{ name: string }[]> {
  const trace = JSON.parse(await fs.readFile(path, 'utf8')) as { traceEvents?: { name: string }[] } | { name: string }[]
  return Array.isArray(trace) ? trace : (trace.traceEvents ?? [])
}

/** SIGKILL the app (no quit path runs) and wait for its exit. */
async function killHard(app: ElectronApplication): Promise<void> {
  const proc = app.process()
  const exited = new Promise<void>((resolve) => {
    if (proc.exitCode !== null || proc.signalCode !== null) resolve()
    else proc.once('exit', () => resolve())
  })
  proc.kill('SIGKILL')
  await exited
}

interface Entry {
  ev: 'start' | 'minute' | 'quit'
  run: string
  prevClean?: boolean | null
  procs?: { type: string }[]
  macPtys?: { used: number; pool: number } | null
  r?: {
    keys: { n: number }
    active: unknown
    tabsTotal: number
    docs: { open: number; bytes: number }
  } | null
}

test.describe('T-334 performance log and profile capture', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let perfDir: string

  /** Every entry of the folder's day files, oldest first. */
  const entries = async (): Promise<Entry[]> => {
    const names = (await fs.readdir(perfDir).catch(() => [] as string[])).filter((n) => n.endsWith('.jsonl')).sort()
    const out: Entry[] = []
    for (const n of names) {
      for (const row of (await fs.readFile(join(perfDir, n), 'utf8')).split('\n')) if (row.trim()) out.push(JSON.parse(row) as Entry)
    }
    return out
  }
  const starts = async (): Promise<Entry[]> => (await entries()).filter((e) => e.ev === 'start')

  const launch = async (): Promise<void> => {
    app = await launchApp(fixture, ENV)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
  }

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    const root = fixture.workspaceRoot
    perfDir = join(root, 'Apps/Pomade/perf')
    await fs.writeFile(join(root, 'Projects/alpha', DOC), DOC_TEXT)
    await fs.mkdir(join(root, '.pomade/state'), { recursive: true })
    await fs.writeFile(
      join(root, '.pomade/state/proj-alpha.json'),
      JSON.stringify({ openTabs: [docTab('doc-perf', DOC, 'raw')], activeTabId: 'doc-perf' }, null, 2)
    )
    await launch()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  test('a run starts with a start line, in the stable folder, kept out of git', async () => {
    await expect.poll(async () => (await starts()).length).toBe(1)
    const [start] = await starts()
    expect(start.prevClean).toBeNull()
    expect(await fs.readFile(join(perfDir, '.gitignore'), 'utf8')).toBe('*\n')
    await expect(fs.access(join(fixture.workspaceRoot, 'Apps/Pomade/dev/perf'))).rejects.toThrow()
  })

  test('each minute logs the typing in the active doc, its view and size, and the processes', async () => {
    await page.getByTestId('project-proj-alpha').click()
    const editor = page.locator('[data-testid="raw-editor"] .cm-content:visible')
    await editor.click()
    await page.keyboard.type('hello world')
    const run = (await starts())[0].run
    await expect
      .poll(async () => (await entries()).find((e) => e.ev === 'minute' && e.run === run && (e.r?.keys.n ?? 0) >= 11)?.r?.active)
      .toEqual({ kind: 'doc', view: 'raw', ext: 'md', bytes: Buffer.byteLength(DOC_TEXT) })
    const minute = (await entries()).find((e) => e.ev === 'minute' && (e.r?.keys.n ?? 0) >= 11)
    expect(minute?.r?.tabsTotal).toBeGreaterThanOrEqual(1)
    expect(minute?.r?.docs.bytes).toBeGreaterThanOrEqual(Buffer.byteLength(DOC_TEXT))
    expect(minute?.procs?.map((p) => p.type)).toEqual(expect.arrayContaining(['Browser', 'Tab']))
    // The Mac's PTYs: those in use (every app's) out of the pool.
    expect(minute?.macPtys?.pool).toBeGreaterThan(0)
    expect(minute?.macPtys?.used).toBeGreaterThanOrEqual(0)
    // The log names no file.
    const text = (await fs.readdir(perfDir)).filter((n) => n.endsWith('.jsonl'))
    for (const n of text) expect(await fs.readFile(join(perfDir, n), 'utf8')).not.toContain(DOC)
  })

  test('Capture Performance Profile saves a trace with JS samples beside the log and toasts it', async () => {
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('menu-capture-profile')?.click())
    await expect(page.getByTestId('toast').filter({ hasText: 'Recording a performance profile for 1.5 s…' })).toBeVisible()
    const toast = page.getByTestId('perf-profile-toast')
    await expect(toast).toContainText(/Performance profile saved: profile-\d{4}-\d{2}-\d{2}-\d{6}\.json/, { timeout: 20_000 })
    await saveShot(SHOTS, page, 'T-334-profile-toast.png')
    const file = (await fs.readdir(perfDir)).find((n) => n.startsWith('profile-'))
    expect(file).toBeDefined()
    const path = join(perfDir, String(file))
    expect((await traceEvents(path)).some((e) => e.name === 'ProfileChunk')).toBe(true)

    await page.getByTestId('perf-profile-reveal').click()
    await expect.poll(() => app.evaluate(() => globalThis.__pomadeRevealedPaths ?? [])).toContain(path)
  })

  test('a clean quit writes the minute in progress and a quit line; the next start knows', async () => {
    const run = (await starts())[0].run
    await app.close()
    const after = await entries()
    const last = after.slice(-2)
    expect(last.map((e) => [e.ev, e.run])).toEqual([
      ['minute', run],
      ['quit', run]
    ])
    await launch()
    await expect.poll(async () => (await starts()).length).toBe(2)
    const second = (await starts())[1]
    expect(second.prevClean).toBe(true)
    expect(second.run).not.toBe(run)
  })

  test('a run that is killed has no quit line, and the next start says so', async () => {
    const run = (await starts())[1].run
    await expect.poll(async () => (await entries()).filter((e) => e.ev === 'minute' && e.run === run).length).toBeGreaterThan(0)
    await killHard(app)
    await launch()
    await expect.poll(async () => (await starts()).length).toBe(3)
    expect((await starts())[2].prevClean).toBe(false)
  })

  test('the analysis script reads the folder: runs, typing, memory, the profile’s functions', () => {
    const res = spawnSync(process.execPath, [SCRIPT, perfDir], { encoding: 'utf8' })
    expect(res.status).toBe(0)
    expect(res.stdout).toContain('RUNS (one per launch)')
    expect(res.stdout).toMatch(/no clean quit \(last seen/)
    expect(res.stdout).toContain('1. TYPING DELAY')
    expect(res.stdout).toContain('2. MEMORY OVER EACH RUN')
    expect(res.stdout).toContain('3. PROFILES (1)')
    expect(res.stdout).not.toContain('no JS samples in this trace')
  })
})
