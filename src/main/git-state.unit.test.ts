// T-203 — git state follows working-tree changes in every discovered repo, not only in the folders
// the file tree or an app happens to watch. The service and the platform watcher run for real (real
// repos, real native watching); only the Electron and workspace plumbing is stubbed. Nothing else
// holds a watcher entry here: the service's own hold is the only thing that can hear the change.

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { GitSnapshot } from '@shared/git-state'

const h = vi.hoisted(() => ({ root: '' }))

vi.mock('electron', () => ({ app: { on: () => undefined, getPath: () => h.root, isPackaged: false } }))
vi.mock('./config-store', () => ({
  configStore: { getRoot: () => h.root },
  onWorkspaceReady: () => undefined,
  onWorkspaceTeardown: () => undefined
}))
vi.mock('./windows', () => ({ safeBroadcast: () => undefined }))

import { stopAllWatchers } from './fs-watch'
import { GitStateService } from './git-state'

function initRepo(dir: string): void {
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: dir })
  writeFileSync(join(dir, 'README.md'), 'hello\n')
  execFileSync('git', ['add', '.'], { cwd: dir })
  execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=Test', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init'], {
    cwd: dir
  })
}

const changesOf = (snap: GitSnapshot, root: string): number => snap.repos.find((r) => r.root === root)?.changes.length ?? -1

describe('git state — freshness without a watched tree root (T-203)', () => {
  let service: GitStateService

  beforeAll(() => {
    h.root = realpathSync(mkdtempSync(join(tmpdir(), 't203-ws-')))
    initRepo(join(h.root, 'Projects/beta'))
    service = new GitStateService()
  })
  afterAll(() => {
    service.stop()
    stopAllWatchers()
    rmSync(h.root, { recursive: true, force: true })
  })

  it('a file written in a repo no tree root covers refreshes that repo, with no focus refresh', async () => {
    const first = await service.current()
    expect(changesOf(first, 'Projects/beta')).toBe(0)
    // FSEvents opens its stream asynchronously: give it a moment before the write it must hear.
    await new Promise((r) => setTimeout(r, 300))

    const updated = new Promise<GitSnapshot>((resolve) => {
      const off = service.subscribe((snap) => {
        if (changesOf(snap, 'Projects/beta') > 0) {
          off()
          resolve(snap)
        }
      })
    })
    writeFileSync(join(h.root, 'Projects/beta/agent-note.md'), 'written by an agent\n')
    const timeout = new Promise<null>((r) => setTimeout(() => r(null), 4_000))

    const snap = await Promise.race([updated, timeout])
    expect(snap).not.toBeNull()
    expect(snap!.repos.find((r) => r.root === 'Projects/beta')!.changes.map((c) => c.path)).toContain('Projects/beta/agent-note.md')
  })
})
