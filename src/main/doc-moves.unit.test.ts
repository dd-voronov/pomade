import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { cp, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { contentHash } from '@shared/recovery'

import { bringAsset, ownAssets, relocate, trashAssets, type DocMovesEnv } from './doc-moves'

const PNG = 'note-2026-12-24-131042.png'
const PDF = 'price-2026-12-24-131042.pdf'

let base: string
let root: string
let env: DocMovesEnv
let notes: string[]
let trashed: string[]

const at = (rel: string): string => join(root, rel)
const put = (rel: string, text = 'x'): void => {
  mkdirSync(dirname(at(rel)), { recursive: true })
  writeFileSync(at(rel), text)
}
const read = (rel: string): string => readFileSync(at(rel), 'utf8')
const has = (rel: string): boolean => existsSync(at(rel))
const move = (from: string, to: string) => relocate(env, 'move', [{ from: at(from), to: at(to) }])
const copy = (from: string, to: string) => relocate(env, 'copy', [{ from: at(from), to: at(to) }])

beforeEach(() => {
  // `/var` is a symbolic link on a Mac: the workspace's path and its real path differ.
  base = mkdtempSync(join(tmpdir(), 'pomade-doc-moves-'))
  root = join(base, 'ws')
  mkdirSync(root)
  notes = []
  trashed = []
  env = {
    root,
    project: join(root, 'docs'),
    outside: [],
    place: 'document',
    unsaved: [],
    searchMs: 10_000,
    move: async (from, to) => {
      if (existsSync(to)) throw new Error('already exists')
      mkdirSync(dirname(to), { recursive: true })
      await rename(from, to)
      return to
    },
    copy: async (from, to) => {
      await cp(from, to, { recursive: true, errorOnExist: true, force: false })
      return to
    },
    trash: async (path) => {
      trashed.push(path.slice(path.indexOf('/ws/') + 4))
      rmSync(path)
    },
    noteMoved: async (from, to) => void notes.push(`${from.slice(root.length + 1)} > ${to.slice(root.length + 1)}`),
    noteWritten: async (path) => void notes.push(`wrote ${path.slice(root.length + 1)}`)
  }
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

describe('a document that moves', () => {
  it('brings its own assets along and keeps its text', async () => {
    const text = `![a](${PNG})\n![b](assets/${PDF})\n![gone](gone.png)\n`
    put('docs/note.md', text)
    put(`docs/${PNG}`)
    put(`docs/assets/${PDF}`)
    const got = await move('docs/note.md', 'other/deep/note.md')
    expect(got).toMatchObject({ failed: [], docs: [], problems: [], done: [{ from: at('docs/note.md'), to: at('other/deep/note.md') }] })
    expect(got.along).toEqual([
      { from: at(`docs/${PNG}`), to: at(`other/deep/${PNG}`) },
      { from: at(`docs/assets/${PDF}`), to: at(`other/deep/assets/${PDF}`) }
    ])
    expect(read('other/deep/note.md')).toBe(text)
    expect([has(`other/deep/${PNG}`), has(`other/deep/assets/${PDF}`), has(`docs/${PNG}`)]).toEqual([true, true, false])
    expect(notes).toEqual(['docs/note.md > other/deep/note.md', `docs/${PNG} > other/deep/${PNG}`, `docs/assets/${PDF} > other/deep/assets/${PDF}`])
  })

  it('leaves what another document uses, and what is not its own, and writes those links anew', async () => {
    put('docs/note.md', `![a](${PNG} "T")\r\n![c](chart.png) [c](chart.png)\r\n`)
    chmodSync(at('docs/note.md'), 0o640)
    put(`docs/${PNG}`)
    put('docs/chart.png')
    put('far/build/log.md', `see ${encodeURIComponent(PNG)}`)
    const got = await move('docs/note.md', 'other/note.md')
    const text = `![a](../docs/${PNG} "T")\r\n![c](../docs/chart.png) [c](chart.png)\r\n`
    expect(read('other/note.md')).toBe(text)
    expect(statSync(at('other/note.md')).mode & 0o777).toBe(0o640)
    expect(has(`docs/${PNG}`) && has('docs/chart.png')).toBe(true)
    expect(got.docs).toEqual([
      {
        path: at('other/note.md'),
        relinks: { [PNG]: `../docs/${PNG}`, 'chart.png': '../docs/chart.png' },
        disk: { beforeHash: contentHash(`![a](${PNG} "T")\r\n![c](chart.png) [c](chart.png)\r\n`), text, mtimeMs: statSync(at('other/note.md')).mtimeMs }
      }
    ])
    expect(notes).toContain('wrote other/note.md')
  })

  it.each([
    ['an unsaved text', () => (env.unsaved = [{ path: at('else.md'), text: `![a](docs/${PNG})`, live: true }])],
    ['an untitled one', () => (env.unsaved = [{ path: '', text: PNG, live: false }])],
    ['a search out of time', () => (env.searchMs = -1)],
    ['the one-folder setting', () => (env.place = 'folder')],
    ['a file of that name there', () => put(`other/${PNG}`, 'theirs')]
  ])('leaves its asset with %s', async (_why, make) => {
    put('docs/note.md', `![a](${PNG})`)
    put(`docs/${PNG}`, 'mine')
    make()
    await move('docs/note.md', 'other/note.md')
    expect(read(`docs/${PNG}`)).toBe('mine')
    expect(read('other/note.md')).toBe(`![a](../docs/${PNG})`)
  })

  it('leaves its asset when a folder cannot be read', async () => {
    put('docs/note.md', `![a](${PNG})`)
    put(`docs/${PNG}`)
    put('locked/x.md')
    chmodSync(at('locked'), 0)
    try {
      await move('docs/note.md', 'other/note.md')
      expect(has(`docs/${PNG}`)).toBe(true)
    } finally {
      chmodSync(at('locked'), 0o755)
    }
  })

  it('counts the links of its unsaved text, and answers them for its tab', async () => {
    put('docs/note.md', 'old')
    put(`docs/${PNG}`)
    put('docs/chart.png')
    env.unsaved = [{ path: at('docs/note.md'), text: `![a](${PNG}) ![b](chart.png)`, live: true }]
    const got = await move('docs/note.md', 'other/note.md')
    expect(has(`other/${PNG}`)).toBe(true)
    expect(got.docs).toEqual([{ path: at('other/note.md'), relinks: { 'chart.png': '../docs/chart.png' }, disk: null }])
    expect(read('other/note.md')).toBe('old')
  })

  it('changes nothing in a rename, and nothing for links that work from anywhere', async () => {
    put('docs/note.md', `![a](${PNG})`)
    put(`docs/${PNG}`)
    expect(await move('docs/note.md', 'docs/plan.md')).toMatchObject({ along: [], docs: [] })
    expect(read('docs/plan.md')).toBe(`![a](${PNG})`)
    put('docs/a.md', '![c](/docs-none.png) ![d](docs/chart.png) ![w](https://x.test/a.png)')
    put('docs/chart.png')
    expect((await move('docs/a.md', 'b/a.md')).docs).toEqual([])
  })

  it('takes a link through its project along when it leaves the project', async () => {
    put('docs/in/note.md', '![c](pics/chart.png)')
    put('docs/pics/chart.png')
    await move('docs/in/note.md', 'note.md')
    expect(read('note.md')).toBe('![c](docs/pics/chart.png)')
  })

  it('takes a shared asset along when all its documents move, and follows one that is moved itself', async () => {
    put('docs/a.md', `![a](${PNG})`)
    put('docs/b.md', `![a](${PNG}) ![b](sub/chart.png)`)
    put(`docs/${PNG}`)
    put('docs/sub/chart.png')
    const entries = ['a.md', 'b.md', 'sub/chart.png'].map((n) => ({ from: at(`docs/${n}`), to: at(`o/${n.replace('sub/', '')}`) }))
    await relocate(env, 'move', entries)
    expect(has(`o/${PNG}`)).toBe(true)
    expect(read('o/a.md')).toBe(`![a](${PNG})`)
    expect(read('o/b.md')).toBe(`![a](${PNG}) ![b](chart.png)`)
  })

  it('goes on past an entry that fails, whose assets stay', async () => {
    put('docs/a.md', `![a](${PNG})`)
    put(`docs/${PNG}`)
    put('docs/b.md', 'b')
    put('o/a.md', 'theirs')
    const got = await relocate(env, 'move', ['a.md', 'b.md'].map((n) => ({ from: at(`docs/${n}`), to: at(`o/${n}`) })))
    expect(got.failed).toEqual([{ from: at('docs/a.md'), message: 'already exists' }])
    expect(got.done).toHaveLength(1)
    expect(has(`docs/${PNG}`)).toBe(true)
  })

  it('leaves the file of a symbolic link, and a document that is one', async () => {
    put('real/pic.png')
    put('docs/note.md', `![a](${PNG})`)
    symlinkSync(at('real/pic.png'), at(`docs/${PNG}`))
    symlinkSync(at('docs/note.md'), at('docs/link.md'))
    await move('docs/link.md', 'o/link.md')
    expect(read('docs/note.md')).toBe(`![a](${PNG})`)
    await move('docs/note.md', 'o/note.md')
    expect(read('o/note.md')).toBe(`![a](../docs/${PNG})`)
  })

  it('says so when a document cannot be written', async () => {
    put('docs/note.md', '![a](chart.png)')
    put('docs/chart.png')
    chmodSync(at('docs/note.md'), 0o444)
    const got = await move('docs/note.md', 'o/note.md')
    expect(got.problems).toHaveLength(1)
    expect(got.docs).toEqual([])
    expect(read('o/note.md')).toBe('![a](chart.png)')
  })
})

describe('a folder that moves', () => {
  it('needs nothing for the links inside it, and new ones to files outside it', async () => {
    put('docs/a/note.md', `![a](${PNG}) ![b](../chart.png) ![c](../${PDF})`)
    put(`docs/a/${PNG}`)
    put('docs/chart.png')
    put(`docs/${PDF}`)
    await move('docs/a', 'x/y/a')
    expect(read('x/y/a/note.md')).toBe(`![a](${PNG}) ![b](../../../docs/chart.png) ![c](../../../docs/${PDF})`)
    expect(has(`x/y/a/${PNG}`) && has(`docs/${PDF}`)).toBe(true)
  })
})

describe('a copy', () => {
  it('shows the files of the original, which keeps them', async () => {
    put('docs/note.md', `![a](${PNG})`)
    put(`docs/${PNG}`)
    await copy('docs/note.md', 'o/note.md')
    expect(read('o/note.md')).toBe(`![a](../docs/${PNG})`)
    expect(read('docs/note.md')).toBe(`![a](${PNG})`)
    expect(has(`docs/${PNG}`)).toBe(true)
  })

  it('of a folder shows its own copies', async () => {
    put('docs/a/note.md', `![a](${PNG}) ![b](../chart.png)`)
    put(`docs/a/${PNG}`)
    put('docs/chart.png')
    await copy('docs/a', 'a')
    expect(read('a/note.md')).toBe(`![a](${PNG}) ![b](../docs/chart.png)`)
  })
})

describe('bringAsset', () => {
  const bring = (mode: 'move' | 'copy', target: string, found: string) => bringAsset(env, { doc: at('docs/note.md'), target, found: at(found), mode })

  it('puts the file at the link’s own path, so the text stays', async () => {
    put('docs/note.md', `![a](pics/${PNG})`)
    put(`old/${PNG}`, 'pic')
    expect(await bring('copy', `pics/${PNG}`, `old/${PNG}`)).toEqual({ relinks: {}, moved: null, docs: [], problems: [] })
    rmSync(at('docs/pics'), { recursive: true })
    expect(await bring('move', `pics/${PNG}`, `old/${PNG}`)).toMatchObject({ relinks: {}, moved: { from: at(`old/${PNG}`), to: at(`docs/pics/${PNG}`) } })
    expect(read(`docs/pics/${PNG}`)).toBe('pic')
    expect(has(`old/${PNG}`)).toBe(false)
  })

  it('puts it where the setting says when the link leads elsewhere, and never over a file', async () => {
    env.place = 'subfolder'
    put('docs/note.md', `![a](../gone/${PNG})`)
    put(`old/${PNG}`, 'pic')
    expect((await bring('copy', `../gone/${PNG}`, `old/${PNG}`)).relinks).toEqual({ [`../gone/${PNG}`]: `assets/${PNG}` })
    writeFileSync(at(`docs/assets/${PNG}`), 'theirs')
    await expect(bring('move', `../gone/${PNG}`, `old/${PNG}`)).rejects.toThrow('another file named')
    expect([read(`docs/assets/${PNG}`), read(`old/${PNG}`)]).toEqual(['theirs', 'pic'])
  })

  it('writes the links of the other documents that show it', async () => {
    put('docs/note.md', `![a](${PNG})`)
    put('old/b.md', `![a](${PNG})`)
    put(`old/${PNG}`)
    const got = await bring('move', PNG, `old/${PNG}`)
    expect(read('old/b.md')).toBe(`![a](../docs/${PNG})`)
    expect(got.docs).toMatchObject([{ path: at('old/b.md'), relinks: { [PNG]: `../docs/${PNG}` } }])
    expect(read('docs/note.md')).toBe(`![a](${PNG})`)
  })

  it('does not move what another document mentions in another way, nor a file Pomade did not name', async () => {
    put('docs/note.md', `![a](${PNG})`)
    put('old/b.md', `[a](${PNG})`)
    put(`old/${PNG}`)
    put('old/chart.png')
    await expect(bring('move', PNG, `old/${PNG}`)).rejects.toThrow('b.md mentions')
    await expect(bring('move', 'chart.png', 'old/chart.png')).rejects.toThrow('not a file Pomade added')
    put('old/b.md', `![a](${PNG})`)
    env.unsaved = [{ path: at('old/b.md'), text: `![a](${PNG}) more`, live: false }]
    await expect(bring('move', PNG, `old/${PNG}`)).rejects.toThrow('b.md has unsaved edits')
    env.searchMs = -1
    await expect(bring('move', PNG, `old/${PNG}`)).rejects.toThrow('could not check')
    expect(has(`old/${PNG}`)).toBe(true)
    await bring('copy', PNG, `old/${PNG}`)
    expect(has(`old/${PNG}`) && has(`docs/${PNG}`)).toBe(true)
  })
})

describe('the assets of deleted documents', () => {
  it('are those nobody else uses, outside what is deleted', async () => {
    put('docs/note.md', `![a](${PNG}) ![b](assets/${PDF}) ![c](chart.png)`)
    put('docs/b.md', `[b](assets/${PDF})`)
    put(`docs/${PNG}`)
    put(`docs/assets/${PDF}`)
    put('docs/chart.png')
    const real = async (paths: string[]) => (await ownAssets(env, paths.map(at))).map((a) => [a.path.slice(a.path.indexOf('/ws/') + 4), a.kind])
    expect(await real(['docs/note.md'])).toEqual([[`docs/${PNG}`, 'picture']])
    expect(await real(['docs/note.md', 'docs/b.md'])).toEqual([[`docs/${PNG}`, 'picture'], [`docs/assets/${PDF}`, 'file']])
    expect(await real(['docs'])).toEqual([])
    expect(await real(['docs/b.md'])).toEqual([])
    env.searchMs = -1
    expect(await real(['docs/note.md'])).toEqual([])
  })

  it('are not looked for in a folder of packages', async () => {
    put('node_modules/x/readme.md', `![a](../../${PNG})`)
    put(PNG)
    expect(await ownAssets(env, [at('node_modules')])).toEqual([])
  })

  it('are not known where the search passes by', async () => {
    put('docs/.venv/x/note.md', `![a](${PNG})`)
    put(`docs/.venv/x/${PNG}`)
    expect(await ownAssets(env, [at('docs/.venv/x/note.md')])).toEqual([])
  })

  it('are looked at once more before they go', async () => {
    put(`docs/${PNG}`)
    put(`docs/${PDF}`)
    put('docs/chart.png')
    put('else.md', `docs/${PDF}`)
    // The deleted document is still open, with its text.
    env.unsaved = [{ path: at('docs/note.md'), text: `![a](${PNG})`, live: true }]
    const kept = await trashAssets(env, [PNG, PDF, 'chart.png', 'gone.png'].map((n) => at(`docs/${n}`)), [at('docs/note.md')])
    expect(trashed).toEqual([`docs/${PNG}`])
    expect(kept).toEqual(['chart.png is not a file Pomade added', `${PDF} is used by else.md`])
  })

  it('stay with a word when they cannot be deleted', async () => {
    put(`docs/${PNG}`)
    env.trash = async () => {
      throw new Error('no Trash here')
    }
    expect(await trashAssets(env, [at(`docs/${PNG}`)], [at('docs/note.md')])).toEqual([`${PNG}: no Trash here`])
  })
})

it('searches the outside folders for a document in one', async () => {
  const mount = join(base, 'mount')
  mkdirSync(join(mount, 'a'), { recursive: true })
  writeFileSync(join(mount, 'a/note.md'), `![a](${PNG})`)
  writeFileSync(join(mount, `a/${PNG}`), 'x')
  expect(await ownAssets(env, [join(mount, 'a/note.md')])).toEqual([])
  env.outside = [mount]
  expect(await ownAssets(env, [join(mount, 'a/note.md')])).toHaveLength(1)
  writeFileSync(join(mount, 'b.md'), PNG)
  expect(await ownAssets(env, [join(mount, 'a/note.md')])).toEqual([])
})
