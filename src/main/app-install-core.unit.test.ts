import { promises as fs } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  BUILDS_DIR,
  clearRemoval,
  collectRetiredBuilds,
  heldBuild,
  holdBuild,
  installBuild,
  installedIds,
  markDisabled,
  readDisabledApps,
  DisabledAppsUnreadable,
  APP_DISABLED_FILE,
  linkedBuild,
  openPaths,
  readOrAbsent,
  readRemovals,
  recordRemoval,
  removeInstalled
} from './app-install-core'

let tmp: string
let ud: string

async function build(version: string): Promise<string> {
  const dir = await mkdtemp(join(tmp, 'src-'))
  await fs.writeFile(join(dir, 'manifest.json'), JSON.stringify({ id: 'a', version }))
  await fs.mkdir(join(dir, 'bin'))
  await fs.writeFile(join(dir, 'bin', 'helper'), version, { mode: 0o755 })
  return dir
}

const builds = (): Promise<string[]> => fs.readdir(join(ud, 'apps', BUILDS_DIR)).then((n) => n.sort())
const current = (): Promise<string> => fs.realpath(join(ud, 'apps', 'a'))
const none = (): Promise<string[]> => Promise.resolve([])

beforeEach(async () => {
  tmp = await fs.realpath(await mkdtemp(join(tmpdir(), 'pomade-install-')))
  ud = join(tmp, 'ud')
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('installBuild', () => {
  it('installs into a build folder the app id links to, executable bits kept', async () => {
    const r = await installBuild(ud, 'a', await build('1'))
    expect(r).toEqual({ replaced: false, dest: join(ud, 'apps', 'a') })
    expect((await fs.lstat(join(ud, 'apps', 'a'))).isSymbolicLink()).toBe(true)
    expect(await fs.readlink(join(ud, 'apps', 'a'))).toMatch(/^\.builds\/a-/)
    expect(await fs.readFile(join(ud, 'apps', 'a', 'bin', 'helper'), 'utf8')).toBe('1')
    expect((await fs.stat(join(ud, 'apps', 'a', 'bin', 'helper'))).mode & 0o777).toBe(0o755)
    expect(await installedIds(ud)).toEqual(['a'])
  })

  it('an update swaps the link; the earlier build stays until no process uses it', async () => {
    await installBuild(ud, 'a', await build('1'))
    const first = await current()
    expect((await installBuild(ud, 'a', await build('2'))).replaced).toBe(true)
    expect(await fs.readFile(join(ud, 'apps', 'a', 'bin', 'helper'), 'utf8')).toBe('2')
    // The earlier build's files are where a process started from it finds them.
    expect(await fs.readFile(join(first, 'bin', 'helper'), 'utf8')).toBe('1')
    expect(await builds()).toHaveLength(2)

    // A process holds a file in it (a keeper's mapped library, its working directory): kept.
    expect(await collectRetiredBuilds(ud, () => Promise.resolve([join(first, 'bin', 'helper')]))).toEqual([])
    expect(await builds()).toHaveLength(2)
    // Unused: deleted; the current build never is.
    expect(await collectRetiredBuilds(ud, none)).toEqual([first.split('/').pop()])
    expect(await builds()).toEqual([(await current()).split('/').pop()])
  })

  it('takes over an install that is a real folder: it becomes a retired build', async () => {
    await fs.mkdir(join(ud, 'apps', 'a', 'bin'), { recursive: true })
    await fs.writeFile(join(ud, 'apps', 'a', 'bin', 'helper'), 'old')
    expect((await installBuild(ud, 'a', await build('2'))).replaced).toBe(true)
    expect(await fs.readFile(join(ud, 'apps', 'a', 'bin', 'helper'), 'utf8')).toBe('2')
    expect(await builds()).toHaveLength(2)
    await collectRetiredBuilds(ud, none)
    expect(await builds()).toHaveLength(1)
  })

  it('a staging folder of an install under way is not collected', async () => {
    await installBuild(ud, 'a', await build('1'))
    await fs.mkdir(join(ud, 'apps', BUILDS_DIR, '.staging-a-x'))
    expect(await collectRetiredBuilds(ud, none)).toEqual([])
  })
})

describe('a held build (T-410)', () => {
  it('is seen through the real lsof, is not collected, and is free once released', async () => {
    await installBuild(ud, 'a', await build('1'))
    const first = (await linkedBuild(ud, 'a'))!
    const release = holdBuild(first)
    try {
      await installBuild(ud, 'a', await build('2'))
      expect(await linkedBuild(ud, 'a')).not.toBe(first)
      expect(await heldBuild(ud, 'a', await openPaths())).toBe(first)
      expect(await collectRetiredBuilds(ud)).toEqual([])
    } finally {
      release()
    }
    expect(await heldBuild(ud, 'a', await openPaths())).toBeNull()
    expect(await collectRetiredBuilds(ud)).toEqual([first.split('/').pop()])
  })

  it('belongs to its own app, not to one whose id it starts with; another open file is no hold', async () => {
    await installBuild(ud, 'a', await build('1'))
    const a = (await linkedBuild(ud, 'a'))!
    expect(await heldBuild(ud, 'a', [join(a, 'bin', 'helper'), a])).toBeNull()
    await fs.cp(a, join(ud, 'apps', BUILDS_DIR, 'a-b-1'), { recursive: true })
    await fs.writeFile(join(ud, 'apps', BUILDS_DIR, 'a-b-1', 'manifest.json'), JSON.stringify({ id: 'a-b', version: '1' }))
    const held = join(ud, 'apps', BUILDS_DIR, 'a-b-1')
    expect(await heldBuild(ud, 'a', [join(held, 'manifest.json')])).toBeNull()
    expect(await heldBuild(ud, 'a-b', [join(held, 'manifest.json')])).toBe(held)
  })

  it('a build that is gone cannot be held; an install that is a real folder has no build', async () => {
    expect(() => holdBuild(join(ud, 'apps', BUILDS_DIR, 'a-gone'))).toThrow(/ENOENT/)
    await fs.mkdir(join(ud, 'apps', 'a'), { recursive: true })
    expect(await linkedBuild(ud, 'a')).toBeNull()
  })

  it('nothing is deleted when the open files cannot be listed', async () => {
    await installBuild(ud, 'a', await build('1'))
    await installBuild(ud, 'a', await build('2'))
    expect(await collectRetiredBuilds(ud, () => Promise.reject(new Error('no lsof')))).toEqual([])
    expect(await builds()).toHaveLength(2)
  })
})

describe('removeInstalled', () => {
  it('removes the link; the build is retired', async () => {
    await installBuild(ud, 'a', await build('1'))
    expect(await removeInstalled(ud, 'a')).toBe(true)
    expect(await installedIds(ud)).toEqual([])
    expect(await builds()).toHaveLength(1)
    await collectRetiredBuilds(ud, none)
    expect(await builds()).toEqual([])
    expect(await removeInstalled(ud, 'a')).toBe(false)
  })
})

describe('removals', () => {
  it('are recorded with the removed version and cleared on a new install', async () => {
    expect(await readRemovals(ud)).toEqual({})
    await recordRemoval(ud, 'a', '0.1.0')
    await recordRemoval(ud, 'b', '0.2.0')
    expect(await readRemovals(ud)).toEqual({ a: '0.1.0', b: '0.2.0' })
    await clearRemoval(ud, 'a')
    expect(await readRemovals(ud)).toEqual({ b: '0.2.0' })
  })
})

describe('unreadable is not absent (E-052)', () => {
  const failing = (code: string): NodeJS.ErrnoException => Object.assign(new Error(`${code}: simulated`), { code })
  afterEach(() => vi.restoreAllMocks())

  it('no apps folder, no links file: absent — none', async () => {
    expect(await installedIds(ud)).toEqual([])
    expect(await readOrAbsent(join(ud, 'app-links.json'))).toBeNull()
    await fs.writeFile(join(tmp, 'plain'), '')
    expect(await readOrAbsent(join(tmp, 'plain', 'app-links.json'))).toBeNull()
  })

  it('an apps folder that cannot be read rejects instead of reading as "no apps"', async () => {
    await installBuild(ud, 'a', await build('1.0.0'))
    vi.spyOn(fs, 'readdir').mockRejectedValueOnce(failing('EMFILE'))
    await expect(installedIds(ud)).rejects.toMatchObject({ code: 'EMFILE' })
    await fs.chmod(join(ud, 'apps'), 0o000)
    try {
      await expect(installedIds(ud)).rejects.toMatchObject({ code: 'EACCES' })
    } finally {
      await fs.chmod(join(ud, 'apps'), 0o755)
    }
    expect(await installedIds(ud)).toEqual(['a'])
  })

  it('an install that cannot be stat-ed rejects; a dangling link is no install', async () => {
    await installBuild(ud, 'a', await build('1.0.0'))
    await fs.symlink(join(tmp, 'nowhere'), join(ud, 'apps', 'gone'))
    expect(await installedIds(ud)).toEqual(['a'])
    vi.spyOn(fs, 'stat').mockRejectedValueOnce(failing('EIO'))
    await expect(installedIds(ud)).rejects.toMatchObject({ code: 'EIO' })
  })

  it('a links file that cannot be read rejects', async () => {
    const file = join(ud, 'app-links.json')
    await fs.mkdir(ud, { recursive: true })
    await fs.writeFile(file, '[]')
    await fs.chmod(file, 0o000)
    try {
      await expect(readOrAbsent(file)).rejects.toMatchObject({ code: 'EACCES' })
    } finally {
      await fs.chmod(file, 0o644)
    }
    vi.spyOn(fs, 'readFile').mockRejectedValueOnce(failing('EMFILE'))
    await expect(readOrAbsent(file)).rejects.toMatchObject({ code: 'EMFILE' })
    expect(await readOrAbsent(file)).toBe('[]')
  })
})


describe('disabled apps', () => {
  const file = (): string => join(ud, APP_DISABLED_FILE)

  it('none without a file; marks are kept, and taken away one by one', async () => {
    await fs.mkdir(ud, { recursive: true })
    expect(await readDisabledApps(ud)).toEqual(new Set())
    await markDisabled(ud, 'b', true)
    await markDisabled(ud, 'a', true)
    await markDisabled(ud, 'a', true)
    expect(JSON.parse(await fs.readFile(file(), 'utf8'))).toEqual({ disabled: ['a', 'b'] })
    await markDisabled(ud, 'b', false)
    await markDisabled(ud, 'never', false)
    expect(await readDisabledApps(ud)).toEqual(new Set(['a']))
  })

  it.each(['', '{', 'null', '[]', '{}', '{"disabled":"a"}', '{"disabled":["a",1]}'])('a file that holds %j tells nothing: it rejects, and no change overwrites it', async (text) => {
    await fs.mkdir(ud, { recursive: true })
    await fs.writeFile(file(), text)
    await expect(readDisabledApps(ud)).rejects.toThrow(DisabledAppsUnreadable)
    await expect(markDisabled(ud, 'b', true)).rejects.toThrow(DisabledAppsUnreadable)
    expect(await fs.readFile(file(), 'utf8')).toBe(text)
  })

  it('a file that cannot be read rejects too', async () => {
    await markDisabledFile()
    await fs.chmod(file(), 0o000)
    await expect(readDisabledApps(ud)).rejects.toThrow(/Cannot tell which apps are disabled .*EACCES/)
  })

  async function markDisabledFile(): Promise<void> {
    await fs.mkdir(ud, { recursive: true })
    await markDisabled(ud, 'a', true)
  }
})
