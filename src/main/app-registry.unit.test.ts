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

// T-432 — an app the user disabled is known and runs nothing.
describe('a disabled app', () => {
  const file = (): string => join(h.userData, 'app-disabled.json')
  const disable = (...ids: string[]): Promise<void> => fs.writeFile(file(), JSON.stringify({ disabled: ids }))
  const hosted = (id: string) => reg.listApps().find((a) => a.id === id)!
  const notices = (): Promise<string[]> => fs.readdir(join(h.userData, 'notices', 'queue')).catch(() => [])
  const full = (id: string): string =>
    JSON.stringify({
      ...(JSON.parse(MANIFEST(id)) as object),
      name: 'QuizLab',
      icon: 'icon.svg',
      calls: ['notes'],
      commands: [{ name: id, entry: 'cli.mjs', title: 'Nothing' }],
      shortcuts: [{ id: 'go', title: 'Go', key: 'Cmd+Shift+Y', action: 'tab' }],
      backend: { entry: 'main.mjs', mode: 'always-on' }
    })

  beforeEach(async () => {
    const dir = join(h.userData, 'apps', 'quizlab')
    await fs.writeFile(join(dir, 'manifest.json'), full('quizlab'))
    await fs.writeFile(join(dir, 'index.html'), '')
    await fs.writeFile(join(tmp, 'notes', 'index.html'), '')
  })

  it('is listed with its name, version, icon and calls, and is unavailable to all that runs or shows it', async () => {
    await reg.refreshApps()
    const revision = reg.appRevision('quizlab')
    expect(hosted('quizlab')).toMatchObject({ disabled: false, unavailable: null, calls: ['notes'] })
    await disable('quizlab')
    await reg.refreshApps()
    expect(changes).toBe(2)
    expect(hosted('quizlab')).toMatchObject({
      disabled: true,
      unavailable: 'The app is disabled in Settings',
      name: 'QuizLab',
      version: '0.1.0',
      iconUrl: 'pomade-app://quizlab/icon.svg',
      calls: ['notes'],
      entryUrl: null,
      strip: [],
      shortcuts: [],
      backend: null
    })
    expect([reg.appManifest('quizlab'), reg.appFolder('quizlab'), reg.appStablePath('quizlab')]).toEqual([null, null, null])
    expect(reg.findApp('quizlab')).toEqual({ unavailable: 'The app is disabled in Settings' })
    // Known, so nothing it stored is swept; not enabled, so what it runs is.
    expect(reg.knownAppIds().sort()).toEqual(['notes', 'quizlab'])
    expect(reg.enabledAppIds()).toEqual(['notes'])

    await disable()
    await reg.refreshApps()
    expect(changes).toBe(3)
    expect(reg.enabledAppIds().sort()).toEqual(['notes', 'quizlab'])
    expect(hosted('quizlab')).toMatchObject({ disabled: false, unavailable: null })
    // Its frames load anew.
    expect(reg.appRevision('quizlab')).toBeGreaterThan(revision)
  })

  it('stays disabled through an update, and a dev link of it is disabled too', async () => {
    await disable('quizlab')
    await reg.refreshApps()
    const dev = await app(join(tmp, 'dev'), 'quizlab')
    await fs.writeFile(join(dev, 'index.html'), '')
    await fs.writeFile(join(h.userData, 'app-links.json'), JSON.stringify({ links: [{ id: 'quizlab', target: dev }] }))
    await reg.refreshApps()
    expect(hosted('quizlab')).toMatchObject({ source: 'dev-link', disabled: true })
    expect(reg.enabledAppIds()).toEqual([])
  })

  it('an app that is only broken for a moment is enabled: what it runs stays', async () => {
    await reg.refreshApps()
    await fs.rm(join(h.userData, 'apps', 'quizlab', 'index.html'))
    await reg.refreshApps()
    expect(reg.appManifest('quizlab')).toBeNull()
    expect(reg.enabledAppIds()).toContain('quizlab')
  })

  it('lets go of the build it was held on: enabled, the one installed last runs', async () => {
    const core = await import('./app-install-core')
    const install = async (version: string): Promise<string> => {
      const dir = join(tmp, `held-${version}`)
      await fs.mkdir(dir)
      await fs.writeFile(join(dir, 'index.html'), version)
      const backend = { entry: 'main.mjs', mode: 'with-pomade', update: 'next-start' }
      await fs.writeFile(join(dir, 'manifest.json'), JSON.stringify({ ...(JSON.parse(MANIFEST('crew')) as object), version, backend }))
      await core.installBuild(h.userData, 'crew', dir)
      return (await core.linkedBuild(h.userData, 'crew'))!
    }
    const first = await install('1.0.0')
    await reg.refreshApps()
    await install('1.1.0')
    await reg.refreshApps()
    expect(reg.appManifest('crew')?.version).toBe('1.0.0')
    await disable('crew')
    await reg.refreshApps()
    expect(await core.heldBuild(h.userData, 'crew', await core.openPaths())).not.toBe(first)
    expect(hosted('crew')).toMatchObject({ version: '1.1.0', disabled: true })
    await disable()
    await reg.refreshApps()
    expect(reg.appManifest('crew')?.version).toBe('1.1.0')
    // Without its apps the registry holds nothing: no descriptor outlives the test.
    await fs.rm(join(h.userData, 'apps', 'crew'))
    await reg.refreshApps()
  })

  it.each(['{', '{"disabled":"quizlab"}'])('a file that reads %j is no answer: every app stays as it was, and the user is told once', async (text) => {
    await disable('quizlab')
    await reg.refreshApps()
    await fs.writeFile(file(), text)
    await reg.refreshApps()
    await reg.refreshApps()
    expect(changes).toBe(1)
    expect(reg.enabledAppIds()).toEqual(['notes'])
    await vi.waitFor(async () => expect(await notices()).toHaveLength(1))
  })

  it('unreadable from the start: no app runs, and nothing is taken for gone', async () => {
    await fs.writeFile(file(), 'nonsense')
    await reg.refreshApps()
    expect(reg.knownAppIds()).toEqual([])
    expect(changes).toBe(0)
    expect(await scanned()).toBe(false)
    await vi.waitFor(async () => expect(await notices()).toHaveLength(1))
    // Deleted: nothing is disabled, by the user's own hand.
    await fs.rm(file())
    await reg.refreshApps()
    expect(await scanned()).toBe(true)
    expect(reg.enabledAppIds().sort()).toEqual(['notes', 'quizlab'])
  })
})

describe('the quick actions of an app', () => {
  it('are told with their images, else the app’s, also while the app is disabled', async () => {
    const dir = join(tmp, 'notes')
    const icon = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1" stroke="currentColor"/></svg>'
    await fs.writeFile(join(dir, 'index.html'), '')
    for (const f of ['app.svg', 'jot.svg']) await fs.writeFile(join(dir, f), icon)
    const jot = { id: 'jot', title: 'Jot', icon: 'jot.svg', action: 'overlay', route: 'jot' }
    const plain = { id: 'plain', title: 'Plain', action: 'overlay', route: '' }
    await fs.writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({ ...(JSON.parse(MANIFEST('notes')) as object), icon: 'app.svg', quickActions: [jot, plain] })
    )
    const told = [
      { ...jot, iconUrl: 'pomade-app://notes/jot.svg', iconTint: true },
      { ...plain, iconUrl: 'pomade-app://notes/app.svg', iconTint: true }
    ]
    const notes = () => reg.listApps().find((a) => a.id === 'notes')
    await reg.refreshApps()
    expect(notes()?.quickActions).toEqual(told)
    const { markDisabled } = await import('./app-install-core')
    await markDisabled(h.userData, 'notes', true)
    await reg.refreshApps()
    expect(notes()).toMatchObject({ disabled: true, strip: [], quickActions: told })
  })
})
