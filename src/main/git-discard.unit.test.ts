// T-204 — a discard loses nothing: each file goes only once its exact content is kept, and comes back byte for
// byte. Real git, real files, the real stores; only the Electron and workspace plumbing is stubbed.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync,
  symlinkSync, truncateSync, unlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ root: '', data: '', afterKeep: null as (() => void) | null, afterCheck: null as (() => void) | null }))

vi.mock('electron', () => ({ app: { getPath: () => h.data } }))
vi.mock('./ws-path', () => ({ abs: (rel: string) => join(h.root, rel), requireRoot: () => h.root }))
vi.mock('./git-state', () => ({ gitState: { current: () => Promise.resolve({ repos: [] }) }, operationOf: () => Promise.resolve(null) }))
vi.mock('./ipc', () => ({ defineHandler: () => undefined }))
vi.mock('./windows', () => ({ safeBroadcast: () => undefined }))
vi.mock('./discarded-copies', async (original) => {
  const real = await original<typeof import('./discarded-copies')>()
  return {
    ...real,
    keepCopies: async (...args: Parameters<typeof real.keepCopies>) => {
      const kept = await real.keepCopies(...args)
      h.afterKeep?.()
      return kept
    },
    hashFile: async (path: string) => {
      const hash = await real.hashFile(path)
      h.afterCheck?.()
      return hash
    }
  }
})

import { DISCARD_SPACE_BYTES, type DiscardPreview, type GitOpResult } from '@shared/git-ops'
import { parseStatusV2, type RepoState } from '@shared/git-state'
import { recoveryFileName, type DiscardedDraft } from '@shared/recovery'
import { listCopies, pruneCopies } from './discarded-copies'
import { previewDiscard, runDiscard } from './git-discard'
import { discardedFiles, forgetDiscarded, measureDrafts, purgeDrafts, restoreDiscarded } from './recovery-store'

// Real git and files of 90 MB: slow on a busy machine.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const DAY = 24 * 60 * 60 * 1000
const MB = 1024 * 1024
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0xfe, 1])
const BIN = Buffer.from([0, 1, 2, 0xff, 0xfe])
const LATIN = Buffer.from('caf\xe9 cr\xe8me\r\n', 'latin1')
const big = (seed: string): Buffer => Buffer.alloc(3 * MB, `${seed} line of a log\n`)
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

const at = (rel: string): string => join(h.root, rel)
const put = (rel: string, bytes: Buffer | string): void => {
  mkdirSync(join(at(rel), '..'), { recursive: true })
  writeFileSync(at(rel), bytes)
}
const git = (...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=Nora', '-c', 'user.email=user@example.com', '-c', 'protocol.file.allow=always', ...args], {
    cwd: h.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
  })
const state = (): RepoState =>
  ({ ...parseStatusV2(git('status', '--porcelain=v2', '-z', '--branch'), ''), root: '', absPath: h.root }) as unknown as RepoState
const preview = (paths: string[] | null = null): Promise<DiscardPreview> => previewDiscard(state(), paths)
async function discard(paths: string[] | null = null): Promise<GitOpResult> {
  const p = await preview(paths)
  return runDiscard(state(), paths, { token: p.token })
}
const copyFiles = (): string[] => (existsSync(join(h.data, 'recovery/discarded')) ? readdirSync(join(h.data, 'recovery/discarded')) : [])
const drafts = (): DiscardedDraft[] => {
  const dir = join(h.data, 'recovery/drafts')
  return existsSync(dir) ? readdirSync(dir).map((n) => JSON.parse(readFileSync(join(dir, n), 'utf8')) as DiscardedDraft) : []
}
const reasons = (p: DiscardPreview): Record<string, string> => Object.fromEntries(p.skipped.map((s) => [s.path, s.reason]))
/** Restore the newest copy of `path` of this reason. */
async function back(path: string, reason = 'git-discard', beside = false): ReturnType<typeof restoreDiscarded> {
  const copy = (await listCopies(path)).find((c) => c.reason === reason)
  return restoreDiscarded(path, copy?.id, beside)
}

beforeEach(() => {
  h.root = realpathSync(mkdtempSync(join(tmpdir(), 'pomade-discard-')))
  h.data = mkdtempSync(join(tmpdir(), 'pomade-discard-data-'))
  h.afterKeep = h.afterCheck = null
  git('init', '-q', '-b', 'main')
  put('photo.png', PNG)
  put('data.bin', BIN)
  put('notes.md', 'committed\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'first')
})
afterEach(() => {
  chmodSync(join(h.data), 0o700)
  rmSync(h.root, { recursive: true, force: true })
  rmSync(h.data, { recursive: true, force: true })
})

describe('what goes comes back byte for byte', () => {
  it('a modified picture, a large log, a text that is not UTF-8 and an executable; texts stay drafts', async () => {
    const edited = Buffer.concat([PNG, BIN])
    put('photo.png', edited)
    put('logs/app.log', big('a'))
    put('logs/latin.txt', LATIN)
    put('tool', Buffer.concat([BIN, BIN]))
    chmodSync(at('tool'), 0o755)
    put('notes.md', 'edited\n')
    const p = await preview()
    expect(p.skipped).toEqual([])
    expect(p.items.map((i) => [i.path, i.copied, i.fileOnly]).sort()).toEqual([
      ['logs/app.log', 3 * MB, true],
      ['logs/latin.txt', LATIN.length, true],
      ['notes.md', undefined, undefined],
      ['photo.png', edited.length, undefined],
      ['tool', 10, true]
    ])
    expect(await discard()).toMatchObject({ ok: true, message: 'Discarded 5 files — kept for 7 days under Discarded.' })
    expect(git('status', '--porcelain')).toBe('')
    expect(existsSync(at('logs'))).toBe(false)
    expect(readFileSync(at('photo.png')).equals(PNG)).toBe(true)
    // What an earlier Pomade reads holds texts alone.
    expect(drafts().map((d) => [d.path, d.content])).toEqual([['notes.md', 'edited\n']])

    const rows = await discardedFiles()
    expect(rows.map((r) => [r.path, r.inHistory, r.copies.length]).sort()).toEqual([
      ['logs/app.log', false, 1], ['logs/latin.txt', false, 1], ['notes.md', true, 0], ['photo.png', true, 1], ['tool', false, 1]
    ])
    for (const [path, bytes] of [['logs/app.log', big('a')], ['logs/latin.txt', LATIN], ['tool', Buffer.concat([BIN, BIN])]] as const) {
      expect(await back(path)).toEqual({ kind: 'restored', path })
      expect(sha(readFileSync(at(path)))).toBe(sha(bytes))
    }
    expect(statSync(at('tool')).mode & 0o777).toBe(0o755)
    // The committed picture is there: it stays, and the copy goes beside it.
    expect(await back('photo.png')).toEqual({ kind: 'taken', beside: 'photo (discarded).png' })
    expect(readFileSync(at('photo.png')).equals(PNG)).toBe(true)
    expect(await back('photo.png', 'git-discard', true)).toEqual({ kind: 'restored', path: 'photo (discarded).png' })
    expect(await back('photo.png', 'git-discard', true)).toEqual({ kind: 'restored', path: 'photo (discarded 2).png' })
    expect(readFileSync(at('photo (discarded).png')).equals(edited)).toBe(true)
    // Files that are back leave the list; no temporary file stays.
    expect((await discardedFiles()).map((r) => r.path).sort()).toEqual(['notes.md', 'photo.png'])
    expect(readdirSync(h.root).filter((n) => n.endsWith('.tmp'))).toEqual([])
    rmSync(at('tool'))
    expect((await discardedFiles()).map((r) => r.path)).toContain('tool')
    await forgetDiscarded('tool')
    expect((await discardedFiles()).map((r) => r.path)).not.toContain('tool')
  })

  it('both versions of a file staged and then changed, also when it was then deleted', async () => {
    put('data.bin', big('staged'))
    put('notes.md', 'staged\n')
    put('new.bin', BIN)
    put('gone.bin', BIN)
    git('add', '-A')
    put('data.bin', big('disk'))
    unlinkSync(at('notes.md'))
    put('new.bin', PNG)
    unlinkSync(at('gone.bin'))
    const p = await preview()
    expect(p.items.every((i) => i.staged)).toBe(true)
    expect(await runDiscard(state(), null, { token: p.token })).toMatchObject({ ok: true })
    expect(git('status', '--porcelain')).toBe('')
    expect(drafts().map((d) => [d.path, d.reason, d.content])).toEqual([['notes.md', 'git-discard-staged', 'staged\n']])
    unlinkSync(at('data.bin'))
    await back('data.bin', 'git-discard-staged')
    expect(sha(readFileSync(at('data.bin')))).toBe(sha(big('staged')))
    unlinkSync(at('data.bin'))
    await back('data.bin')
    expect(sha(readFileSync(at('data.bin')))).toBe(sha(big('disk')))
    await back('gone.bin', 'git-discard-staged')
    expect(readFileSync(at('gone.bin')).equals(BIN)).toBe(true)
  })

  it('a renamed and changed binary file, and a deleted one', async () => {
    put('data.bin', big('x'))
    git('commit', '-q', '-am', 'large')
    git('mv', 'data.bin', 'moved.bin')
    const edited = Buffer.concat([big('x'), BIN])
    put('moved.bin', edited)
    unlinkSync(at('photo.png'))
    expect(await discard()).toMatchObject({ ok: true })
    expect(git('status', '--porcelain')).toBe('')
    expect(readFileSync(at('photo.png')).equals(PNG)).toBe(true)
    await back('moved.bin')
    expect(sha(readFileSync(at('moved.bin')))).toBe(sha(edited))
  })

  it('a file removed from git that is there again is kept once', async () => {
    git('rm', '-q', '--cached', 'data.bin')
    put('data.bin', PNG)
    expect(await discard()).toMatchObject({ ok: true })
    expect(readFileSync(at('data.bin')).equals(BIN)).toBe(true)
    expect((await listCopies('data.bin')).map((c) => c.hash)).toEqual([sha(PNG)])
  })
})

describe('what stays', () => {
  it('links, repositories, staged Git LFS pointers and files over the bound', async () => {
    symlinkSync('photo.png', at('link.png'))
    execFileSync('git', ['init', '-q', at('inner/repo')])
    const sub = join(h.data, 'sub')
    execFileSync('git', ['init', '-q', sub])
    execFileSync('git', ['-c', 'user.name=Nora', '-c', 'user.email=user@example.com', 'commit', '-q', '--allow-empty', '-m', 'a'], { cwd: sub })
    git('submodule', 'add', '-q', sub, 'module')
    git('commit', '-q', '-m', 'module')
    execFileSync('git', ['-c', 'user.name=Nora', '-c', 'user.email=user@example.com', 'commit', '-q', '--allow-empty', '-m', 'b'], { cwd: at('module') })
    put('photo.png', 'version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 9\n')
    git('add', 'photo.png')
    put('photo.png', BIN)
    put('huge.bin', '')
    truncateSync(at('huge.bin'), 100 * MB + 1)
    put('ok.bin', BIN)
    const p = await preview()
    expect(reasons(p)).toEqual({ 'link.png': 'link', 'inner/repo': 'folder', module: 'folder', 'photo.png': 'lfs', 'huge.bin': 'too-big' })
    expect(await discard()).toMatchObject({ ok: true })
    expect(existsSync(at('ok.bin'))).toBe(false)
    expect(lstatSync(at('link.png')).isSymbolicLink()).toBe(true)
    expect(statSync(at('huge.bin')).size).toBe(100 * MB + 1)
    expect(readFileSync(at('photo.png')).equals(BIN)).toBe(true)
    expect(existsSync(at('inner/repo/.git/refs/tags'))).toBe(true)
  })

  it('files past 500 MB in one discard, and past the space: no younger copy goes for them', async () => {
    for (const n of [1, 2, 3, 4, 5, 6]) {
      put(`f${n}.bin`, '')
      truncateSync(at(`f${n}.bin`), 90 * MB)
    }
    expect(reasons(await preview())).toEqual({ 'f6.bin': 'discard-full' })
    const seed = (id: string, path: string, ageDays: number, size: number): void => {
      const file = join(h.data, 'recovery/discarded', recoveryFileName(`${h.root}\n${id}`))
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file.replace('.json', '.bin'), 'x')
      const record = { id, path, reason: 'git-discard', size, mode: 0o644, workspace: h.root, discardedAt: Date.now() - ageDays * DAY, hash: 'x' }
      writeFileSync(file, JSON.stringify(record))
    }
    seed('young', 'young.bin', 6, DISCARD_SPACE_BYTES - 100 * MB)
    seed('old', 'old.bin', 8, DISCARD_SPACE_BYTES)
    expect(Object.values(reasons(await preview()))).toEqual(Array(5).fill('space-full'))
    expect(await discard(['f1.bin'])).toMatchObject({ ok: true })
    expect(existsSync(at('f1.bin'))).toBe(false)
    expect(existsSync(at('f2.bin'))).toBe(true)
    // The one past its time made room; the younger one is still there.
    expect((await listCopies()).map((c) => c.path)).toEqual(['f1.bin', 'young.bin'])
    expect(await discard(['f2.bin'])).toMatchObject({ ok: false, failure: { kind: 'blocked' } })
    // Deleting versions in Settings counts and frees it.
    expect(await measureDrafts(Date.now() - DAY)).toEqual({ versions: 1, bytes: DISCARD_SPACE_BYTES - 100 * MB })
    expect(await purgeDrafts(Date.now() - DAY)).toEqual({ versions: 1, bytes: DISCARD_SPACE_BYTES - 100 * MB })
    expect((await listCopies()).map((c) => c.path)).toEqual(['f1.bin'])
    expect((await preview()).skipped).toEqual([])
  })
})

describe('nothing is discarded that is not safely kept', () => {
  beforeEach(() => put('photo.png', Buffer.concat([PNG, BIN])))
  const NEW = Buffer.concat([PNG, PNG, PNG])
  const untouched = (bytes: Buffer): void => {
    expect(readFileSync(at('photo.png')).equals(bytes)).toBe(true)
    expect(copyFiles()).toEqual([])
    expect(drafts()).toEqual([])
  }

  it('a file written after the preview, with git status the same', async () => {
    const { token } = await preview()
    const sameSize = Buffer.from(readFileSync(at('photo.png')).map((b) => b ^ 1))
    put('photo.png', sameSize)
    expect(await runDiscard(state(), null, { token })).toMatchObject({ ok: false, failure: { kind: 'changed' } })
    untouched(sameSize)
  })

  it('a file written after its copy was made: the copies go, nothing else does', async () => {
    put('notes.md', 'edited\n')
    h.afterKeep = () => put('photo.png', NEW)
    const r = await discard()
    expect(r).toMatchObject({ ok: false, failure: { kind: 'changed' } })
    expect(!r.ok && r.failure.message).toContain('photo.png changed')
    untouched(NEW)
    expect(readFileSync(at('notes.md'), 'utf8')).toBe('edited\n')
  })

  it('the same size and time put back do not hide other bytes', async () => {
    const other = Buffer.from(readFileSync(at('photo.png')).map((b) => b ^ 1))
    h.afterKeep = () => {
      writeFileSync(at('photo.png'), other)
      execFileSync('touch', ['-r', at('ref'), at('photo.png')])
    }
    put('ref', '')
    execFileSync('touch', ['-r', at('photo.png'), at('ref')])
    expect(await discard(['photo.png'])).toMatchObject({ ok: false, failure: { kind: 'changed' } })
    untouched(other)
  })

  it('a file written at the very last moment stays and is named', async () => {
    unlinkSync(at('data.bin'))
    put('a.bin', BIN)
    put('b.bin', BIN)
    let checks = 0
    h.afterCheck = () => {
      if (++checks === 3) put('a.bin', NEW)
    }
    const r = await discard(['a.bin', 'b.bin', 'photo.png'])
    expect(r).toMatchObject({ ok: true })
    expect(r.ok && r.message).toContain('a.bin changed meanwhile and was not discarded.')
    expect(readFileSync(at('a.bin')).equals(NEW)).toBe(true)
    expect(existsSync(at('b.bin'))).toBe(false)
  })

  it('a copy that cannot be written', async () => {
    mkdirSync(join(h.data, 'recovery/discarded'), { recursive: true })
    chmodSync(join(h.data, 'recovery/discarded'), 0o500)
    const r = await discard()
    chmodSync(join(h.data, 'recovery/discarded'), 0o700)
    expect(r).toMatchObject({ ok: false, failure: { kind: 'other' } })
    untouched(Buffer.concat([PNG, BIN]))
  })

  it('a file Pomade may not read stays', async () => {
    chmodSync(at('photo.png'), 0o000)
    expect(reasons(await preview(['photo.png']))).toEqual({ 'photo.png': 'unreadable' })
    chmodSync(at('photo.png'), 0o644)
  })
})

describe('the kept copies', () => {
  it('a damaged copy is not written back', async () => {
    put('a.bin', BIN)
    await discard(['a.bin'])
    const bytes = copyFiles().find((n) => n.endsWith('.bin'))!
    writeFileSync(join(h.data, 'recovery/discarded', bytes), Buffer.from(BIN).reverse())
    await expect(back('a.bin')).rejects.toThrow('damaged')
    expect(existsSync(at('a.bin'))).toBe(false)
  })

  it('go after 7 days, not before; bytes without a record are swept only when they are old', async () => {
    put('a.bin', BIN)
    await discard(['a.bin'])
    writeFileSync(join(h.data, 'recovery/discarded/lost.bin'), 'x')
    await pruneCopies(Date.now() + 6.9 * DAY)
    expect(copyFiles()).toHaveLength(3)
    await pruneCopies(Date.now() + 7.1 * DAY)
    expect(copyFiles()).toEqual([])
  })

  it('belong to their workspace', async () => {
    put('a.bin', BIN)
    await discard(['a.bin'])
    const root = h.root
    h.root = `${root}-moved`
    renameSync(root, h.root)
    expect(await listCopies()).toEqual([])
    expect((await measureDrafts(Infinity)).versions).toBe(0)
  })
})
