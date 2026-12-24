import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PathProbe } from '@shared/types'
import type { LinkContext } from '../editor-links'
import { AssetStore, lookUp, type AssetDisk } from './asset-store'

const ctx: LinkContext = {
  cwdAbs: '/ws/quiz/notes',
  projectRootAbs: '/ws/quiz',
  wsRootAbs: '/ws',
  scope: { project: 'quiz', group: [] }
}

/** A disk of files given by absolute path, with their bytes. */
class FakeDisk implements AssetDisk {
  probes = 0
  constructor(readonly files: Map<string, number>) {}
  private isFolder(abs: string): boolean {
    return [...this.files.keys()].some((f) => f.startsWith(`${abs}/`))
  }
  probe(path: string, base = '/'): Promise<PathProbe | null> {
    this.probes++
    const abs = new URL(path.startsWith('/') ? path : `${base}/${path}`, 'file:///').pathname
    const isFile = this.files.has(abs)
    if (!isFile && !this.isFolder(abs)) return Promise.resolve(null)
    return Promise.resolve({ abs, wsRel: abs.startsWith('/ws/') ? abs.slice(4) : null, isFile, isSymbolicLink: false })
  }
  findByName(name: string): Promise<string[]> {
    return Promise.resolve([...this.files.keys()].filter((f) => f.startsWith('/ws/') && f.endsWith(`/${name}`)).map((f) => f.slice(4)))
  }
  pictureAddress(path: string): Promise<{ src: string }> {
    return Promise.resolve({ src: `${path}?v=${this.files.get(path.startsWith('/') ? path : `/ws/${path}`)}` })
  }
  size(path: string): Promise<number> {
    return Promise.resolve(this.files.get(path.startsWith('/') ? path : `/ws/${path}`)!)
  }
}
const diskOf = (...paths: string[]): FakeDisk => new FakeDisk(new Map(paths.map((p) => [p, 10])))

describe('what a link names', () => {
  it.each([
    ['a.png', '/ws/quiz/notes/a.png'],
    ['./a.png', '/ws/quiz/notes/a.png'],
    ['../img/a.png', '/ws/quiz/img/a.png'],
    ['img/a.png', '/ws/quiz/img/a.png'],
    ['quiz/img/a.png', '/ws/quiz/img/a.png'],
    ['/out/a.png', '/out/a.png']
  ])('%s works', async (target, abs) => {
    expect(await lookUp(target, ctx, diskOf(abs))).toMatchObject({ kind: 'picture', probe: { abs } })
  })
  it('the document’s folder comes first', async () => {
    const disk = diskOf('/ws/a.png', '/ws/quiz/a.png', '/ws/quiz/notes/a.png')
    expect(await lookUp('a.png', ctx, disk)).toMatchObject({ probe: { abs: '/ws/quiz/notes/a.png' } })
  })
  it('a file found only by its name does not make the link work', async () => {
    expect(await lookUp('a.png', ctx, diskOf('/ws/quiz/old/a.png'))).toEqual({ kind: 'moved', match: 'quiz/old/a.png' })
    expect(await lookUp('x/a.png', ctx, diskOf('/ws/quiz/old/a.png'))).toEqual({ kind: 'moved', match: 'quiz/old/a.png' })
    expect(await lookUp('a.png', ctx, diskOf('/ws/quiz/old/a.png', '/ws/b/a.png'))).toEqual({
      kind: 'several',
      name: 'a.png',
      matches: ['quiz/old/a.png', 'b/a.png']
    })
    expect(await lookUp('a.png', ctx, diskOf('/ws/quiz/b.png'))).toEqual({ kind: 'missing' })
  })
  it('a folder of that name is no match', async () => {
    const disk = diskOf('/ws/old/a.png/readme.md')
    disk.findByName = () => Promise.resolve(['old/a.png'])
    expect(await lookUp('a.png', ctx, disk)).toEqual({ kind: 'missing' })
  })
  it('other files, and what is no file', async () => {
    expect(await lookUp('plan.pdf', ctx, diskOf('/ws/quiz/notes/plan.pdf'))).toMatchObject({ kind: 'file', bytes: 10 })
    const disk = diskOf('/ws/quiz/notes/img/a.png')
    for (const target of ['https://example.com/a.png', 'data:image/png;base64,AA', '', '#top', 'img']) {
      expect(await lookUp(target, ctx, disk)).toEqual({ kind: 'other' })
    }
  })
})

describe('the store', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const settled = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0)

  it('looks a link up once for all its views, and again only when its file changes', async () => {
    const disk = diskOf('/ws/quiz/notes/a.png')
    const store = new AssetStore(() => ctx, disk)
    const seen = vi.fn()
    store.watch('a.png', () => seen())
    store.watch('a.png', () => seen())
    await settled()
    expect(seen).toHaveBeenCalledTimes(2)
    expect(store.peek('a.png')).toMatchObject({ kind: 'picture', src: 'quiz/notes/a.png?v=10' })
    const before = disk.probes
    store.filesChanged([{ path: 'quiz/notes/b.png', exists: true }])
    await vi.advanceTimersByTimeAsync(5000)
    expect(disk.probes).toBe(before)

    disk.files.set('/ws/quiz/notes/a.png', 11)
    store.filesChanged([{ path: 'quiz/notes/a.png', exists: true }])
    await settled()
    expect(store.peek('a.png')).toMatchObject({ src: 'quiz/notes/a.png?v=11' })
    expect(seen).toHaveBeenCalledTimes(4)
  })

  it('finds a moved file once the name index knows it, and the file when it is back', async () => {
    const disk = diskOf('/ws/quiz/notes/a.png')
    const byName = disk.findByName.bind(disk)
    const store = new AssetStore(() => ctx, disk)
    store.watch('a.png', () => {})
    await settled()
    disk.files.clear()
    disk.files.set('/ws/quiz/done/a.png', 10)
    disk.findByName = () => Promise.resolve([])
    store.filesChanged([{ path: 'quiz/notes/a.png', exists: false }])
    await settled()
    expect(store.peek('a.png')).toEqual({ kind: 'missing' })
    disk.findByName = byName
    await vi.advanceTimersByTimeAsync(2000)
    expect(store.peek('a.png')).toEqual({ kind: 'moved', match: 'quiz/done/a.png' })
    disk.files.set('/ws/quiz/notes/a.png', 10)
    store.filesChanged(null)
    await settled()
    expect(store.peek('a.png')).toMatchObject({ kind: 'picture' })
  })

  it('goes quiet, and forgets a link nobody shows when its file changes', async () => {
    const disk = diskOf('/ws/quiz/notes/a.png')
    const store = new AssetStore(() => ctx, disk)
    const stop = store.watch('a.png', () => {})
    await settled()
    store.filesChanged(null)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(vi.getTimerCount()).toBe(0)
    stop()
    expect(store.peek('a.png')).toBeDefined()
    store.checkAll()
    expect(store.peek('a.png')).toBeUndefined()
  })

  it('looks from the document’s new place', async () => {
    let at = ctx
    const disk = diskOf('/ws/quiz/notes/a.png')
    const store = new AssetStore(() => at, disk)
    store.watch('a.png', () => {})
    await settled()
    at = { ...ctx, cwdAbs: '/ws/quiz/done' }
    store.checkAll()
    await settled()
    expect(store.peek('a.png')).toEqual({ kind: 'moved', match: 'quiz/notes/a.png' })
  })
})
