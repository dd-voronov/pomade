import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ root: '' }))
vi.mock('./config-store', () => ({ configStore: { getRoot: () => h.root } }))

import { fmIndex } from './fm-index'

const doc = (fields: Record<string, string>): string =>
  `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n\nBody.\n`

async function put(rel: string, fields: Record<string, string>): Promise<void> {
  const path = join(h.root, rel)
  await fs.mkdir(dirname(path), { recursive: true })
  await fs.writeFile(path, doc(fields))
}

const offer = (rel: string, key: string): Promise<string[]> => fmIndex.valuesFor(h.root, rel, key)

beforeEach(async () => {
  h.root = await fs.mkdtemp(join(tmpdir(), 'pomade-fm-index-'))
  await put('tickets/T-1.md', { id: 'T-1', title: 'One', status: 'backlog', priority: 'P1' })
  await put('tickets/T-2.md', { id: 'T-2', title: 'Two', status: 'done', priority: 'P2' })
  await put('tickets/T-3.md', { id: 'T-3', title: 'Three', status: 'done', priority: 'P2' })
  await put('wiki/a.md', { title: 'A', status: 'active' })
  await put('wiki/b.md', { title: 'B', status: 'active' })
})

afterEach(async () => {
  vi.useRealTimers()
  await fs.rm(h.root, { recursive: true, force: true })
})

describe('fmIndex.valuesFor', () => {
  it('gives each property its own values, the folder first', async () => {
    expect(await offer('tickets/T-1.md', 'status')).toEqual(['done', 'active'])
    expect(await offer('tickets/T-1.md', 'priority')).toEqual(['P2'])
    expect(await offer('wiki/a.md', 'status')).toEqual(['active', 'done', 'backlog'])
  })

  it('offers nothing for ids, titles and unknown properties', async () => {
    expect(await offer('tickets/T-1.md', 'id')).toEqual([])
    expect(await offer('tickets/T-1.md', 'title')).toEqual([])
    expect(await offer('tickets/T-1.md', 'constructor')).toEqual([])
  })

  it('reads the folder anew on each call', async () => {
    await offer('tickets/T-1.md', 'status')
    await put('tickets/T-2.md', { status: 'review' })
    await put('tickets/T-3.md', { status: 'review' })
    expect(await offer('tickets/T-1.md', 'status')).toEqual(['review', 'active'])
  })

  it('counts copies of a document once', async () => {
    for (const tree of ['wt-1', 'wt-2', 'wt-3']) {
      await put(`${tree}/notes/x.md`, { title: 'Long walk' })
      await put(`${tree}/notes/y.md`, { title: 'Short walk' })
    }
    expect(await offer('tickets/T-1.md', 'title')).toEqual([])
  })

  it('gives a document outside the workspace the values of the workspace', async () => {
    // Four of the five documents share their status, two by two.
    expect(await offer('/elsewhere/note.md', 'status')).toEqual(['active', 'done', 'backlog'])
  })

  it('refuses a path that leaves the workspace', async () => {
    await expect(offer('../x/note.md', 'status')).rejects.toThrow('escapes')
  })
})

describe('the cached index', () => {
  it('answers from an old index and rebuilds it behind the answer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const active = async (): Promise<number> => (await fmIndex.get(h.root)).values.status.active
    expect(await active()).toBe(2)
    await put('wiki/c.md', { status: 'active' })
    expect(await active()).toBe(2)
    vi.setSystemTime(Date.now() + 11 * 60_000)
    expect(await active()).toBe(2)
    await vi.waitFor(async () => expect(await active()).toBe(3))
  })

  it('builds once for requests that come together', async () => {
    const readdir = vi.spyOn(fs, 'readdir')
    await Promise.all([fmIndex.get(h.root), fmIndex.get(h.root)])
    expect(readdir.mock.calls.filter(([dir]) => dir === h.root)).toHaveLength(1)
    readdir.mockRestore()
  })
})
