import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { LiveAgent } from '@shared/git-branches'

// T-339 — which agents hold the repository's own checkout: busy ones (not idle) whose folder is in
// that checkout — not inside one of its worktrees, not inside a repository nested in it.

vi.mock('./git-state', () => ({ gitState: {}, operationOf: async () => null }))
vi.mock('./ws-path', () => ({ abs: (p: string) => p }))

const { agentsWorkingInCheckout, setLiveAgentsCheck } = await import('./git-branches')
const { agentBlock } = await import('../git-core/branches')

const root = realpathSync(mkdtempSync(join(tmpdir(), 'pomade-t339-')))
const repo = join(root, 'alpha')
const nested = join(repo, 'vendor', 'lib')
const worktree = join(repo, '.claude', 'worktrees', 'fix')

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=Nora', '-c', 'user.email=user@example.com', ...args], { cwd, stdio: 'ignore' })
}

beforeAll(() => {
  mkdirSync(join(repo, 'src'), { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, '.gitignore'), '.claude/\nvendor/\n')
  writeFileSync(join(repo, 'src', 'a.txt'), 'a\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'first')
  git(repo, 'worktree', 'add', '-q', '-b', 'fix', worktree)
  mkdirSync(nested, { recursive: true })
  git(nested, 'init', '-q', '-b', 'main')
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

const agent = (cwd: string, state?: LiveAgent['state'], agentId = 'claude'): LiveAgent => ({ agentId, cwd, ...(state ? { state } : {}) })

describe('agentsWorkingInCheckout (T-339)', () => {
  it('a busy agent in the checkout or a folder of it holds it: working, waiting, or not known', async () => {
    const live = [agent(repo, 'working'), agent(join(repo, 'src'), 'needs-you', 'codex'), agent(repo, undefined, 'gemini')]
    setLiveAgentsCheck(async () => live)
    expect(await agentsWorkingInCheckout(repo)).toEqual(live)
  })

  it('an idle agent at its prompt does not', async () => {
    setLiveAgentsCheck(async () => [agent(repo, 'idle')])
    expect(await agentsWorkingInCheckout(repo)).toEqual([])
  })

  it('an agent inside one of its worktrees or in a repository nested in it does not', async () => {
    setLiveAgentsCheck(async () => [agent(worktree, 'working'), agent(nested, 'working', 'codex'), agent(join(repo, 'vendor'), 'working', 'gemini')])
    // `vendor/` itself is an ignored folder of this checkout, not another repository: it counts.
    expect(await agentsWorkingInCheckout(repo)).toEqual([agent(join(repo, 'vendor'), 'working', 'gemini')])
  })

  it('asked about a worktree inside the repository: an agent in it holds it, though the main checkout holds them both', async () => {
    setLiveAgentsCheck(async () => [agent(worktree, 'working')])
    expect(await agentsWorkingInCheckout(worktree)).toEqual([agent(worktree, 'working')])
  })

  it('the block names each agent once and where it works', () => {
    expect(agentBlock([agent(repo, 'working'), agent(join(repo, 'src'), 'working')], repo).message).toBe(
      `An agent is working here (claude in ${repo}) — this waits until it ends, so nothing changes under its feet.`
    )
  })
})
