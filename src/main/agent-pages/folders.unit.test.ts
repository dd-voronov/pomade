// Pomade — T-420: the folders an app names with a step, on their real paths.

import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { BrowserFolderScope } from 'pomade-kit/protocol'
import { describe, expect, it } from 'vitest'

import { saveFolder, uploadFolder } from './folders'
import { scratchDir } from './ported/tests/helpers/scratchDirs'

const APP = 'shop-app'

function place(filesRead = true): { root: string; state: string; own: string; scope: BrowserFolderScope } {
  const top = realpathSync(scratchDir('agent-pages-folders-'))
  const root = join(top, 'ws')
  const state = join(top, 'data', 'app-state', APP)
  const own = join(root, 'Apps', APP)
  for (const dir of [own, state, join(root, 'Projects', 'one'), join(root, '.pomade', 'worktrees', 'tasks', 't1'), join(root, 'Apps', 'other')]) {
    mkdirSync(dir, { recursive: true })
  }
  return { root, state, own, scope: { workspaceRoot: root, appId: APP, appState: state, filesRead } }
}

const code = (p: Promise<unknown>): Promise<string> => p.then(() => 'none', (e: { code?: string }) => e.code ?? String(e))

describe('saveTo', () => {
  it('is made in the app’s own folder or its state folder, below a .pomade of its own too', async () => {
    const { own, state, scope } = place()
    for (const path of [
      join(own, 'engine', 'one', '.pomade', 'data', 'crewmates', 't1', 'evidence'),
      join(state, 'pictures')
    ]) {
      expect(await saveFolder(path, scope)).toBe(path)
      expect(existsSync(path)).toBe(true)
    }
  })

  it('is nowhere else, also not by a link, and nothing is made there', async () => {
    const { root, own, scope } = place()
    symlinkSync(join(root, 'Projects', 'one'), join(own, 'out'))
    symlinkSync(join(root, 'nowhere'), join(own, 'gone'))
    for (const path of [
      join(root, 'Projects', 'one', 'new'),
      join(root, 'Apps', 'other', 'new'),
      join(root, 'Apps', `${APP}-2`),
      join(root, '.pomade', 'new'),
      join(own, '..', 'other', 'new'),
      join(own, 'out', 'new')
    ]) {
      expect(await code(saveFolder(path, scope)), path).toBe('capability-denied')
      expect(existsSync(path)).toBe(false)
    }
    expect(await code(saveFolder(join(own, 'gone', 'new'), scope))).not.toBe('none')
    expect(existsSync(join(root, 'nowhere'))).toBe(false)
  })

  it('is no file', async () => {
    const { own, scope } = place()
    writeFileSync(join(own, 'note'), '')
    expect(await code(saveFolder(join(own, 'note'), scope))).toBe('not-found')
    expect(await code(saveFolder(join(own, 'note', 'new'), scope))).toBe('not-found')
  })
})

describe('uploadFrom', () => {
  it('is a folder of the workspace, its worktrees and the app’s own .pomade included', async () => {
    const { root, own, scope } = place()
    const copy = join(own, 'engine', 'one', '.pomade', 'worktrees', 'tasks', 't1')
    mkdirSync(copy, { recursive: true })
    symlinkSync(copy, join(root, 'Projects', 'copy'))
    for (const path of [join(root, 'Projects', 'one'), join(root, '.pomade', 'worktrees', 'tasks', 't1'), copy]) {
      expect(await uploadFolder(path, scope)).toBe(path)
    }
    expect(await uploadFolder(join(root, 'Projects', 'copy'), scope)).toBe(copy)
  })

  it('is not outside, not in .pomade, and in the workspace only for an app that may read files', async () => {
    const { root, own, scope } = place()
    symlinkSync(join(root, '..'), join(root, 'Projects', 'up'))
    symlinkSync(join(root, '.pomade'), join(root, 'Projects', 'hidden'))
    expect(await code(uploadFolder('/etc', scope))).toBe('outside-workspace')
    expect(await code(uploadFolder(join(root, 'Projects', 'up'), scope))).toBe('outside-workspace')
    expect(await code(uploadFolder('/no/such/place', scope))).toBe('outside-workspace')
    expect(await code(uploadFolder(join(root, '.pomade'), scope))).toBe('capability-denied')
    expect(await code(uploadFolder(join(root, 'Projects', 'hidden'), scope))).toBe('capability-denied')
    const blind = { ...scope, filesRead: false }
    expect(await code(uploadFolder(join(root, 'Projects', 'one'), blind))).toBe('capability-denied')
    expect(await uploadFolder(own, blind)).toBe(own)
  })

  it('has to be there, as a folder', async () => {
    const { root, scope } = place()
    writeFileSync(join(root, 'Projects', 'note'), '')
    expect(await code(uploadFolder(join(root, 'Projects', 'gone'), scope))).toBe('not-found')
    expect(await code(uploadFolder(join(root, 'Projects', 'note'), scope))).toBe('not-found')
  })
})
