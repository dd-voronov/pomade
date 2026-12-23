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

// T-410 — an app whose running version declares `backend.update: "next-start"` stays on its build.
describe('a new version at the next start', () => {
  const ID = 'crew'
  let n = 0

  /** Install a build of the app as `pomade apps install` does. */
  async function install(version: string, update?: 'now' | 'next-start'): Promise<string> {
    const dir = join(tmp, `build-${(n += 1)}`)
    await fs.mkdir(dir)
    await fs.writeFile(join(dir, 'index.html'), version)
    const backend = { entry: 'main.mjs', mode: 'with-pomade', ...(update ? { update } : {}) }
    await fs.writeFile(join(dir, 'manifest.json'), JSON.stringify({ ...(JSON.parse(MANIFEST(ID)) as object), version, backend }))
    await core.installBuild(h.userData, ID, dir)
    return (await core.linkedBuild(h.userData, ID))!
  }
  const running = (): (string | null | undefined)[] => [reg.appManifest(ID)?.version, reg.appFolder(ID)]
  const isHeld = async (build: string): Promise<boolean> => (await core.heldBuild(h.userData, ID, await core.openPaths())) === build
  const link = (): string => join(h.userData, 'apps', ID)

  let core: typeof import('./app-install-core')
  beforeEach(async () => {
    core = await import('./app-install-core')
    await fs.writeFile(join(tmp, 'notes', 'index.html'), '')
    await fs.writeFile(join(h.userData, 'apps', 'quizlab', 'index.html'), '')
    await reg.refreshApps()
  })
  // Without its apps the registry holds nothing: no descriptor outlives the test.
  afterEach(async () => {
    await fs.rm(link(), { force: true })
    await reg.refreshApps()
  })

  it('a first install runs at once; later ones change nothing and tell nobody', async () => {
    const first = await install('1.0.0', 'next-start')
    await reg.refreshApps()
    expect(running()).toEqual(['1.0.0', first])
    expect(await isHeld(first)).toBe(true)
    const [revision, told] = [reg.appRevision(ID), changes]
    for (const [version, update] of [['1.1.0', 'next-start'], ['1.2.0', 'now']] as const) {
      await install(version, update)
      await reg.refreshApps()
      expect(running()).toEqual(['1.0.0', first])
    }
    expect([reg.appRevision(ID), changes]).toEqual([revision, told])
    // Paths handed out to be kept follow the updates.
    expect(reg.appStablePath(ID)).toBe(link())
    // Another app's change leaves it alone too.
    await fs.rm(join(h.userData, 'apps', 'quizlab'), { recursive: true })
    await reg.refreshApps()
    expect(running()).toEqual(['1.0.0', first])
    expect(await isHeld(first)).toBe(true)
  })

  it.each([undefined, 'now'] as const)('the running version decides: from update %s the new one runs at once', async (update) => {
    await install('1.0.0', update)
    await reg.refreshApps()
    expect(running()).toEqual(['1.0.0', link()])
    const second = await install('1.1.0', 'next-start')
    await reg.refreshApps()
    expect(running()).toEqual(['1.1.0', second])
    await install('1.2.0')
    await reg.refreshApps()
    expect(running()).toEqual(['1.1.0', second])
  })

  it('a removal takes effect at once and lets the build go', async () => {
    const first = await install('1.0.0', 'next-start')
    await reg.refreshApps()
    await install('1.1.0', 'next-start')
    await core.removeInstalled(h.userData, ID)
    await reg.refreshApps()
    expect(reg.knownAppIds()).not.toContain(ID)
    expect(await isHeld(first)).toBe(false)
  })

  it('a dev link takes over at once; unlinked, the build installed last runs', async () => {
    const first = await install('1.0.0', 'next-start')
    await reg.refreshApps()
    const links = join(h.userData, 'app-links.json')
    const dev = await app(join(tmp, 'dev'), ID)
    await fs.writeFile(join(dev, 'index.html'), '')
    await fs.writeFile(links, JSON.stringify({ links: [{ id: ID, target: dev }] }))
    await reg.refreshApps()
    expect(running()).toEqual(['0.1.0', dev])
    expect(await isHeld(first)).toBe(false)
    const second = await install('1.1.0', 'next-start')
    await reg.refreshApps()
    expect(running()).toEqual(['0.1.0', dev])
    await fs.rm(links)
    await reg.refreshApps()
    expect(running()).toEqual(['1.1.0', second])
  })

  it('a held build deleted by hand gives way to the installed one', async () => {
    const first = await install('1.0.0', 'next-start')
    await reg.refreshApps()
    const second = await install('1.1.0', 'next-start')
    await fs.rm(first, { recursive: true })
    await reg.refreshApps()
    expect(running()).toEqual(['1.1.0', second])
  })
})
