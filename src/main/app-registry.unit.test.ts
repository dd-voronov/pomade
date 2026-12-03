// E-052 — the registry never reads an unreadable source as "no apps": a scan that cannot read the
// apps folder or the links file fails as a whole, keeps the records, tells no listener, and does not
// count as the first scan (which the login-item and keeper teardown wait for). A missing source is
// absent, as always.

import { promises as fs } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({ app: { getPath: () => h.userData }, net: {}, protocol: {} }))
vi.mock('./windows', () => ({ safeBroadcast: () => undefined }))

const MANIFEST = (id: string): string =>
  JSON.stringify({ id, name: id, version: '0.1.0', hostApi: 0, capabilities: [], strip: [{ id: 'main', title: id, action: 'panel' }] })

const failing = (code: string): NodeJS.ErrnoException => Object.assign(new Error(`${code}: simulated`), { code })

type Registry = typeof import('./app-registry')

let tmp: string
let reg: Registry
let changes: number

async function app(dir: string, id: string): Promise<string> {
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(join(dir, 'manifest.json'), MANIFEST(id))
  return dir
}

/** Whether `appsScanned()` has resolved by now. */
async function scanned(): Promise<boolean> {
  return Promise.race([reg.appsScanned().then(() => true), new Promise<boolean>((r) => setImmediate(() => r(false)))])
}

beforeEach(async () => {
  tmp = await fs.realpath(await mkdtemp(join(tmpdir(), 'pomade-registry-')))
  h.userData = join(tmp, 'ud')
  await app(join(h.userData, 'apps', 'quizlab'), 'quizlab')
  await app(join(tmp, 'notes'), 'notes')
  await fs.writeFile(join(h.userData, 'app-links.json'), JSON.stringify({ links: [{ id: 'notes', target: join(tmp, 'notes') }] }))
  vi.resetModules()
  reg = await import('./app-registry')
  changes = 0
  reg.onAppsChanged(() => (changes += 1))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  // A failed scan retries on a timer: held, so no retry outlives its test.
  vi.useFakeTimers({ toFake: ['setTimeout'] })
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await fs.chmod(join(h.userData, 'apps'), 0o755).catch(() => undefined)
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('the registry and an unreadable source', () => {
  it('a links file that cannot be read keeps every app and tells nobody', async () => {
    await reg.refreshApps()
    expect(reg.knownAppIds().sort()).toEqual(['notes', 'quizlab'])
    expect(changes).toBe(1)
    const readFile = fs.readFile.bind(fs)
    vi.spyOn(fs, 'readFile').mockImplementation(((p: string, ...rest: unknown[]) =>
      String(p).endsWith('app-links.json') ? Promise.reject(failing('EACCES')) : (readFile as (...a: unknown[]) => Promise<unknown>)(p, ...rest)) as typeof fs.readFile)
    await reg.refreshApps()
    expect(reg.knownAppIds().sort()).toEqual(['notes', 'quizlab'])
    expect(changes).toBe(1)
  })

  it('an apps folder that cannot be read keeps every app and tells nobody', async () => {
    await reg.refreshApps()
    vi.spyOn(fs, 'readdir').mockRejectedValueOnce(failing('EMFILE'))
    await reg.refreshApps()
    expect(reg.knownAppIds().sort()).toEqual(['notes', 'quizlab'])
    expect(changes).toBe(1)
    await fs.chmod(join(h.userData, 'apps'), 0o000)
    await reg.refreshApps()
    expect(reg.knownAppIds().sort()).toEqual(['notes', 'quizlab'])
    expect(changes).toBe(1)
  })

  it('a first scan that fails is not the first scan: appsScanned waits for one that reads', async () => {
    vi.spyOn(fs, 'readdir').mockRejectedValueOnce(failing('EMFILE'))
    await reg.refreshApps()
    expect(reg.knownAppIds()).toEqual([])
    expect(changes).toBe(0)
    expect(await scanned()).toBe(false)
    await reg.refreshApps()
    expect(await scanned()).toBe(true)
    expect(reg.knownAppIds().sort()).toEqual(['notes', 'quizlab'])
    expect(changes).toBe(1)
  })

  it('a missing source is absent: its apps are gone', async () => {
    await reg.refreshApps()
    await fs.rm(join(h.userData, 'app-links.json'))
    await reg.refreshApps()
    expect(reg.knownAppIds()).toEqual(['quizlab'])
    expect(changes).toBe(2)
    await fs.rm(join(h.userData, 'apps'), { recursive: true })
    await reg.refreshApps()
    expect(reg.knownAppIds()).toEqual([])
    expect(changes).toBe(3)
  })
})
