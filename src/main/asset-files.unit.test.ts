import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { saveAssets, type SaveAssetsRequest } from './asset-files'

const STAMP = '2026-12-24-131042'
const at = new Date(2026, 11, 24, 13, 10, 42)

let base: string
let root: string
let away: string

beforeEach(async () => {
  base = await fs.mkdtemp(join(tmpdir(), 'pomade-assets-'))
  root = join(base, 'ws')
  away = join(base, 'away')
  await fs.mkdir(join(root, 'docs'), { recursive: true })
  await fs.mkdir(away)
  await fs.writeFile(join(root, 'docs/note.md'), '# Note\n')
  await fs.writeFile(join(away, 'price list.pdf'), 'pdf')
})
afterEach(async () => {
  await fs.chmod(join(root, 'docs'), 0o755).catch(() => undefined)
  await fs.rm(base, { recursive: true, force: true })
})

const save = (over: Partial<SaveAssetsRequest>): ReturnType<typeof saveAssets> =>
  saveAssets({ root, doc: join(root, 'docs/note.md'), docName: 'T-066', place: 'document', folder: null, sources: [], at, ...over })
const bytes = (text: string): ArrayBuffer => new Uint8Array(Buffer.from(text)).buffer
const pasted = (text: string) => ({ bytes: bytes(text), name: 'image.png', pasted: true })
const listed = async (dir: string): Promise<string[]> => (await fs.readdir(dir)).sort()

describe('saveAssets', () => {
  it('names a pasted picture after the document and parts the names of one second', async () => {
    const links = await save({ sources: [pasted('one'), pasted('two')] })
    expect(links.map((l) => l.path)).toEqual([`T-066-${STAMP}.png`, `T-066-${STAMP}-2.png`])
    expect(await fs.readFile(join(root, 'docs', links[0].path), 'utf8')).toBe('one')
    expect(await fs.readFile(join(root, 'docs', links[1].path), 'utf8')).toBe('two')
  })

  it('never writes to a file that is there', async () => {
    const taken = join(root, 'docs', `T-066-${STAMP}.png`)
    await fs.writeFile(taken, 'mine')
    expect((await save({ sources: [pasted('new')] }))[0].name).toBe(`T-066-${STAMP}-2.png`)
    expect(await fs.readFile(taken, 'utf8')).toBe('mine')
  })

  it('copies a file from elsewhere under its own name, and leaves the original', async () => {
    const source = join(away, 'price list.pdf')
    const links = await save({ sources: [{ path: source }, { bytes: bytes('x'), name: 'cat.jpg', pasted: false }] })
    expect(links.map((l) => l.name)).toEqual([`price-list-${STAMP}.pdf`, `cat-${STAMP}.jpg`])
    expect(await fs.readFile(join(root, 'docs', links[0].path), 'utf8')).toBe('pdf')
    expect(await fs.readFile(source, 'utf8')).toBe('pdf')
  })

  it('makes the assets folder', async () => {
    expect((await save({ place: 'subfolder', sources: [pasted('one')] }))[0].path).toBe(`assets/T-066-${STAMP}.png`)
  })

  it('saves in the one folder, in the workspace or outside it', async () => {
    await fs.mkdir(join(root, 'media'))
    const inside = await save({ place: 'folder', folder: join(root, 'media'), sources: [pasted('one')] })
    expect(inside[0].path).toBe(`../media/T-066-${STAMP}.png`)
    const outside = await save({ place: 'folder', folder: away, sources: [pasted('one')] })
    expect(outside[0].path).toBe(`../../away/T-066-${STAMP}.png`)
  })

  it('links a file of the workspace, or of the one folder, where it is', async () => {
    await fs.writeFile(join(root, 'chart one.png'), 'chart')
    const links = await save({
      place: 'folder',
      folder: away,
      sources: [{ path: join(root, 'chart one.png') }, { path: join(away, 'price list.pdf') }]
    })
    expect(links.map((l) => l.path)).toEqual(['../chart one.png', '../../away/price list.pdf'])
    expect(await listed(away)).toEqual(['price list.pdf'])
  })

  it('links a file from elsewhere where it is when asked to', async () => {
    const links = await save({ sources: [{ path: join(away, 'price list.pdf'), inPlace: true }] })
    expect(links).toEqual([{ name: 'price list.pdf', path: '../../away/price list.pdf' }])
    expect(await listed(join(root, 'docs'))).toEqual(['note.md'])
  })

  it('knows a file of the workspace by another spelling of its path', async () => {
    await fs.writeFile(join(root, 'chart.png'), 'chart')
    await fs.symlink(root, join(base, 'alias'))
    expect((await save({ sources: [{ path: join(base, 'alias/chart.png') }] }))[0].path).toBe('../chart.png')
  })

  it('links a file beside a document that is outside the workspace', async () => {
    const links = await save({ doc: join(away, 'note.md'), sources: [{ path: join(away, 'price list.pdf') }] })
    expect(links[0].path).toBe('price list.pdf')
  })

  it('saves nothing when one of the files is a folder or is gone', async () => {
    await expect(save({ sources: [pasted('one'), { path: away }] })).rejects.toThrow('away is a folder')
    await expect(save({ sources: [pasted('one'), { path: join(away, 'no.pdf') }] })).rejects.toThrow('no.pdf is no longer there')
    expect(await listed(join(root, 'docs'))).toEqual(['note.md'])
  })

  it('takes back what it saved when a later file fails', async () => {
    const closed = join(away, 'closed.pdf')
    await fs.writeFile(closed, 'x', { mode: 0o000 })
    await expect(save({ sources: [pasted('one'), { path: closed }] })).rejects.toThrow()
    expect(await listed(join(root, 'docs'))).toEqual(['note.md'])
  })

  it('says why the folder cannot be used', async () => {
    const sources = [pasted('one')]
    await expect(save({ place: 'folder', sources })).rejects.toThrow('No folder for assets is chosen')
    await expect(save({ place: 'folder', folder: join(base, 'gone'), sources })).rejects.toThrow('The folder for assets is missing')
    await fs.chmod(join(root, 'docs'), 0o555)
    await expect(save({ sources })).rejects.toThrow('Pomade cannot save files in')
    await expect(save({ place: 'subfolder', sources })).rejects.toThrow('Pomade cannot save files in')
  })
})
