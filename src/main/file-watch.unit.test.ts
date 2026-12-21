// T-367 — watching single files, on real folders: writes, replacing by rename, a folder made anew.

import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { FileWatch } from './file-watch'

let dir: string
let seen: string[]
let watch: FileWatch

const settled = (ms = 300): Promise<void> => new Promise((r) => setTimeout(r, ms))
const waitFor = (path: string): Promise<void> => vi.waitFor(() => expect(seen).toContain(path), { timeout: 5000 })

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'pomade-file-watch-')))
  seen = []
  watch = new FileWatch((path) => seen.push(path), 2)
})
afterEach(() => {
  watch.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('FileWatch', () => {
  it('reports a watched file written or replaced, and no other file', async () => {
    const [a, b] = [join(dir, 'a.css'), join(dir, 'b.css')]
    for (const path of [a, b]) writeFileSync(path, '1')
    await settled()
    watch.add(a)
    await settled()
    seen = []
    writeFileSync(b, '2')
    writeFileSync(join(dir, 'a.tmp'), '2')
    renameSync(join(dir, 'a.tmp'), a)
    await waitFor(a)
    expect(new Set(seen)).toEqual(new Set([a]))
  })

  it('reports a file in a folder that is deleted and made again', async () => {
    const css = join(dir, 'dist/site.css')
    mkdirSync(join(dir, 'dist'))
    writeFileSync(css, '1')
    await settled()
    watch.add(css)
    await settled()
    rmSync(join(dir, 'dist'), { recursive: true })
    await settled()
    watch.set([css])
    mkdirSync(join(dir, 'dist'))
    await settled()
    watch.set([css])
    seen = []
    writeFileSync(css, '2')
    await waitFor(css)
  })

  it('set drops the folders no longer wanted; the folder limit holds', () => {
    for (const d of ['x', 'y', 'z']) mkdirSync(join(dir, d))
    watch.set(['x', 'y', 'z'].map((d) => join(dir, d, 'f')))
    expect(watch.size).toBe(2)
    watch.set([join(dir, 'z/f'), join(dir, 'none/f')])
    expect(watch.size).toBe(1)
    watch.close()
    expect(watch.size).toBe(0)
  })
})
