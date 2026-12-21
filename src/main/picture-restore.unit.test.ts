// E-055 — Restore of a picture never loses the one on disk: it is kept first, or nothing is replaced, also
// when another writer writes meanwhile. Real files and the real store; only the Electron and workspace
// plumbing is stubbed.

import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, lstatSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  root: '',
  version: null as Buffer | null,
  sent: [] as [string, unknown][]
}))

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./config-store', () => ({
  configStore: { getRoot: () => h.root, getAppSettings: () => Promise.resolve({}) },
  onAppSettingsChanged: () => undefined,
  onWorkspaceReady: () => undefined,
  onWorkspaceTeardown: () => undefined
}))
vi.mock('./doc-watch', () => ({ isDocOpen: () => false, openDocs: () => [] }))
vi.mock('./fs-watch', () => ({ holdAppWatch: () => 'k', releaseAppWatch: () => undefined, tapWorkspaceChanges: () => () => undefined }))
vi.mock('./git-state', () => ({ GIT_READ_ENV: {} }))
vi.mock('./ipc', () => ({ defineHandler: () => undefined }))
vi.mock('./windows', () => ({ safeBroadcast: (channel: string, payload: unknown) => h.sent.push([channel, payload]) }))
vi.mock('./ws-path', () => ({ abs: (rel: string) => join(h.root, rel), requireRoot: () => h.root }))
vi.mock('./picture-versions', () => ({
  findPictureVersion: () =>
    Promise.resolve(h.version ? { kind: 'kept', size: h.version.length, read: () => Promise.resolve(h.version) } : { kind: 'gone' })
}))

import { EV } from '@shared/ipc-api'
import { startLocalHistory, stopLocalHistory } from './local-history'
import { LocalHistoryStore } from './local-history-store'
import { restorePicture } from './picture-restore'

const OLD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0xfe, 1])
const NOW = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0xfe, 2, 2])
const other = (n: number): Buffer => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xc3, 0x28, n])
const REF = { kind: 'rev', repo: '', rev: 'HEAD', path: 'a.png' }
const file = (): string => join(h.root, 'a.png')
const storeDir = (): string => join(h.root, 'Apps/Pomade/dev/local-history/pictures')

/** The kept versions of a.png, newest first. */
async function kept(): Promise<{ origin: string; bytes: Buffer | null }[]> {
  const s = new LocalHistoryStore({ dir: storeDir(), content: 'bytes' })
  return Promise.all((await s.list('a.png')).map(async (e) => ({ origin: e.origin, bytes: await s.readBytes('a.png', e.id) })))
}

beforeEach(() => {
  h.root = mkdtempSync(join(tmpdir(), 'pomade-restore-'))
  h.version = OLD
  h.sent = []
  startLocalHistory()
})
afterEach(() => {
  vi.restoreAllMocks()
  delete process.env['POMADE_TEST_LOCAL_HISTORY_PICTURES_CAP_BYTES']
  stopLocalHistory()
  rmSync(h.root, { recursive: true, force: true })
})

describe('restorePicture', () => {
  it('writes the exact bytes, and keeps the replaced ones first', async () => {
    writeFileSync(file(), NOW)
    chmodSync(file(), 0o640)
    execFileSync('xattr', ['-w', 'com.example.tag', 'red', file()])
    expect(await restorePicture('a.png', REF)).toBe('restored')
    expect(readFileSync(file()).equals(OLD)).toBe(true)
    expect(await kept()).toEqual([
      { origin: 'saved', bytes: OLD },
      { origin: 'disk', bytes: NOW }
    ])
    expect(statSync(file()).mode & 0o777).toBe(0o640)
    expect(execFileSync('xattr', ['-p', 'com.example.tag', file()], { encoding: 'utf8' }).trim()).toBe('red')
    expect(h.sent).toContainEqual([EV.pictureRestored, { path: 'a.png', mtimeMs: statSync(file()).mtimeMs }])
    expect(readdirSync(h.root).sort()).toEqual(['Apps', 'a.png'])
    // The same version again changes nothing.
    expect(await restorePicture('a.png', REF)).toBe('same')
    expect(await kept()).toHaveLength(2)
  })

  it('refuses when the picture on disk cannot be kept', async () => {
    writeFileSync(file(), NOW)
    const untouched = async (why: RegExp): Promise<void> => {
      await expect(restorePicture('a.png', REF)).rejects.toThrow(why)
      expect(readFileSync(file()).equals(NOW)).toBe(true)
      expect(readdirSync(h.root).filter((n) => n.endsWith('.tmp'))).toEqual([])
    }
    const secure = vi.spyOn(LocalHistoryStore.prototype, 'secure').mockRejectedValue(new Error('ENOSPC: no space left on device'))
    await untouched(/could not be kept.*nothing was changed.*no space left/)
    secure.mockRestore()
    process.env['POMADE_TEST_LOCAL_HISTORY_PICTURES_CAP_BYTES'] = String(NOW.length + OLD.length - 1)
    await untouched(/too small to keep/)
    delete process.env['POMADE_TEST_LOCAL_HISTORY_PICTURES_CAP_BYTES']
    chmodSync(file(), 0o440)
    await untouched(/read-only/)
    chmodSync(file(), 0o640)
    truncateSync(file(), 32 * 1024 * 1024 + 1)
    await expect(restorePicture('a.png', REF)).rejects.toThrow('larger than 32 MB')
    expect(statSync(file()).size).toBe(32 * 1024 * 1024 + 1)
    expect(await kept()).toEqual([])
  })

  it('refuses a version that is gone, or that is only a Git LFS pointer', async () => {
    writeFileSync(file(), NOW)
    h.version = null
    await expect(restorePicture('a.png', REF)).rejects.toThrow('no longer kept')
    h.version = Buffer.from('version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 1\n')
    await expect(restorePicture('a.png', REF)).rejects.toThrow('Git LFS')
    expect(readFileSync(file()).equals(NOW)).toBe(true)
  })

  it('a picture another writer replaces after it was kept is kept too', async () => {
    writeFileSync(file(), NOW)
    const secure = LocalHistoryStore.prototype.secure
    let writes = 0
    vi.spyOn(LocalHistoryStore.prototype, 'secure').mockImplementation(async function (this: LocalHistoryStore, ...args) {
      await secure.apply(this, args)
      if (++writes === 1) writeFileSync(file(), other(1))
    })
    expect(await restorePicture('a.png', REF)).toBe('restored')
    expect(readFileSync(file()).equals(OLD)).toBe(true)
    expect((await kept()).map((v) => v.bytes)).toEqual([OLD, other(1), NOW])
  })

  it('gives up on a picture that never stops changing, and leaves the last one', async () => {
    writeFileSync(file(), NOW)
    const secure = LocalHistoryStore.prototype.secure
    let writes = 0
    vi.spyOn(LocalHistoryStore.prototype, 'secure').mockImplementation(async function (this: LocalHistoryStore, ...args) {
      await secure.apply(this, args)
      writeFileSync(file(), other(++writes))
    })
    await expect(restorePicture('a.png', REF)).rejects.toThrow('keeps writing a.png')
    expect(readFileSync(file()).equals(other(writes))).toBe(true)
  })

  it('brings back a picture that is gone, and writes through a link', async () => {
    expect(await restorePicture('a.png', REF)).toBe('restored')
    expect(readFileSync(file()).equals(OLD)).toBe(true)
    writeFileSync(join(h.root, 'real.png'), NOW)
    rmSync(file())
    symlinkSync('real.png', file())
    expect(await restorePicture('a.png', REF)).toBe('restored')
    expect(lstatSync(file()).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(h.root, 'real.png')).equals(OLD)).toBe(true)
  })

  it('takes no path outside the workspace, no text and no SVG', async () => {
    for (const path of ['/tmp/a.png', 'a.md', 'a.svg', null]) await expect(restorePicture(path, REF)).rejects.toThrow('Not a picture')
  })
})
