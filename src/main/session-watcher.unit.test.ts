// Pomade — which session the watcher binds to a tab: a new session after a clear or a fork, however long the
// pause before the next message, and never one that another tab, another agent or an earlier run made.
// The stores are in memory and the clock is made up, so every case runs at the real 30 s window.

import { basename } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface StoredFile {
  bornAt: number
  changedAt: number
  size: number
  cwd: string
  forkedFrom: string | null
  background: boolean
  subagent: boolean
}
const disk = vi.hoisted(() => new Map<string, StoredFile>())

vi.mock('node:fs', () => {
  const absent = (): Error => Object.assign(new Error('absent'), { code: 'ENOENT' })
  return {
    promises: {
      readdir: (dir: string) => {
        const names = [...disk.keys()].filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1))
        if (names.length === 0) return Promise.reject(absent())
        return Promise.resolve(names.map((name) => ({ name, isFile: () => true, isDirectory: () => false })))
      },
      stat: (file: string) => {
        const f = disk.get(file)
        return f ? Promise.resolve({ size: f.size, birthtimeMs: f.bornAt, mtimeMs: f.changedAt }) : Promise.reject(absent())
      },
      access: (file: string) => (disk.has(file) ? Promise.resolve() : Promise.reject(absent()))
    }
  }
})
vi.mock('./claude-transcript', () => ({
  readClaudeHead: (file: string) => {
    const f = disk.get(file)
    return Promise.resolve({ decided: true, forkedFrom: f?.forkedFrom ?? null, background: f?.background ?? false })
  }
}))
vi.mock('./codex-rollout', () => ({
  readCodexMeta: (file: string) => {
    const f = disk.get(file)!
    return Promise.resolve({ sessionId: basename(file, '.jsonl'), cwd: f.cwd, subagent: f.subagent, ...(f.forkedFrom ? { forkedFrom: f.forkedFrom } : {}) })
  }
}))
vi.mock('./agent-service', () => ({
  agentSessionStore: (id: string) => Promise.resolve({ kind: id === 'codex' ? 'codex' : 'claude', configDir: `/stores/${id}` }),
  encodeCwd: (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-')
}))

const { sessionWatcher } = await import('./session-watcher')

const CWD = '/Users/me/quizlab'
const START = Date.UTC(2026, 0, 5, 9)
const SECOND = 1000
const MINUTE = 60 * SECOND

let bound: { termId: string; sessionId: string; forkedFrom?: string }[] = []
let unbound: string[] = []

const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
const fileOf = (id: string, agentId: string): string =>
  agentId === 'codex' ? `/stores/codex/sessions/${id}.jsonl` : `/stores/${agentId}/projects/-Users-me-quizlab/${id}.jsonl`

/** The agent creates a session's file now. */
function born(id: string, agentId = 'claude', more: Partial<StoredFile> = {}): void {
  const now = Date.now()
  disk.set(fileOf(id, agentId), { bornAt: now, changedAt: now, size: 100, cwd: CWD, forkedFrom: null, background: false, subagent: false, ...more })
}
/** The agent writes to a session's file now. */
function writes(id: string, agentId = 'claude'): void {
  const f = disk.get(fileOf(id, agentId))!
  f.size += 100
  f.changedAt = Date.now()
}
async function launch(termId: string, agentId = 'claude', resumeId?: string): Promise<void> {
  sessionWatcher.start(termId, agentId, CWD, Date.now(), resumeId)
  await pass(SECOND)
}
const submit = (termId: string): void => sessionWatcher.armWindow(termId, { mode: 'await-new', submitAt: Date.now() })
const command = (termId: string): void => sessionWatcher.expectNewSession(termId, Date.now())

/** A message the agent takes into `id`: into its file, or into a new one at the first message. */
async function message(termId: string, id: string, agentId = 'claude'): Promise<void> {
  submit(termId)
  await pass(700)
  if (disk.has(fileOf(id, agentId))) writes(id, agentId)
  else born(id, agentId)
  await pass(3 * SECOND)
}
/** `/clear` in the tab, as Claude Code runs it: the new file is there 0.6 s later. */
async function clear(termId: string, id: string): Promise<void> {
  command(termId)
  await pass(600)
  born(id)
}
const lastOf = (termId: string): string | undefined => bound.filter((b) => b.termId === termId).at(-1)?.sessionId

beforeEach(() => {
  vi.useFakeTimers({ now: START })
  disk.clear()
  bound = []
  unbound = []
  sessionWatcher.disposeAll()
  sessionWatcher.setEmitter((b) => bound.push(b))
  sessionWatcher.setUnboundEmitter(({ termId }) => unbound.push(termId))
})
afterEach(() => {
  sessionWatcher.disposeAll()
  vi.useRealTimers()
})

describe('a new session after a clear or a fork', () => {
  beforeEach(async () => {
    await launch('a')
    await message('a', 'a1')
    expect(lastOf('a')).toBe('a1')
    await pass(MINUTE)
  })

  it.each([1, 20, 31, 45 * 60, 8 * 3600])('is bound at the first message, %i s after the clear', async (pause) => {
    await clear('a', 'a2')
    await pass(pause * SECOND)
    expect(lastOf('a')).toBe('a1')
    await message('a', 'a2')
    expect(bound.at(-1)).toEqual({ termId: 'a', sessionId: 'a2' })
    expect(unbound).toEqual([])
  })

  it('a fork names its parent after a pause too', async () => {
    command('a')
    await pass(600)
    born('a2', 'claude', { forkedFrom: 'a1' })
    await pass(5 * MINUTE)
    await message('a', 'a2')
    expect(bound.at(-1)).toEqual({ termId: 'a', sessionId: 'a2', forkedFrom: 'a1' })
  })

  it('two clears: the second one\'s session, and the first one\'s goes to nobody', async () => {
    await clear('a', 'a2')
    await pass(10 * SECOND)
    await clear('a', 'a3')
    await launch('b')
    await pass(2 * SECOND)
    await message('b', 'b1')
    await pass(5 * MINUTE)
    await message('a', 'a3')
    expect([lastOf('a'), lastOf('b')]).toEqual(['a3', 'b1'])
  })

  it('a clear with no message after it says nothing, and its session goes to no other tab', async () => {
    await clear('a', 'a2')
    await launch('b')
    submit('b') // its agent writes nothing
    await pass(5 * MINUTE)
    expect(lastOf('a')).toBe('a1')
    expect(lastOf('b')).toBeUndefined()
    expect(unbound).toEqual(['b'])
  })

  it('a clear that did not run: the message goes to the old session, and no other is taken', async () => {
    command('a')
    await pass(10 * SECOND)
    born('outside') // a session run outside Pomade in the same folder, which goes on working
    await pass(5 * MINUTE)
    submit('a')
    await pass(100)
    writes('outside')
    await pass(600)
    writes('a1')
    await pass(MINUTE)
    expect(lastOf('a')).toBe('a1')
    expect(unbound).toEqual(['a'])
  })

  it('a clear that did not run does not take the session a new tab starts meanwhile', async () => {
    await launch('b')
    command('a')
    await pass(MINUTE)
    submit('a')
    await pass(700)
    writes('a1')
    await pass(3 * SECOND)
    await message('b', 'b1')
    await pass(MINUTE)
    expect([lastOf('a'), lastOf('b')]).toEqual(['a1', 'b1'])
  })

  it('refuses when two sessions made after the clear both go on', async () => {
    await clear('a', 'a2')
    await pass(5 * SECOND)
    born('outside')
    await pass(5 * MINUTE)
    submit('a')
    await pass(500)
    writes('outside')
    writes('a2')
    await pass(MINUTE)
    expect(lastOf('a')).toBe('a1')
    expect(unbound).toEqual(['a'])
  })

  it('takes its own when another session made after the clear is quiet', async () => {
    await clear('a', 'a2')
    await pass(5 * SECOND)
    born('outside')
    await pass(5 * MINUTE)
    await message('a', 'a2')
    expect(lastOf('a')).toBe('a2')
  })

  it('never takes a background session', async () => {
    command('a')
    await pass(600)
    born('copy', 'claude', { background: true })
    await pass(5 * MINUTE)
    submit('a')
    await pass(500)
    writes('copy')
    await pass(MINUTE)
    expect(lastOf('a')).toBe('a1')
  })

  it('a message right after the clear, taken while the agent is still making the file', async () => {
    command('a')
    await pass(200)
    submit('a')
    await pass(500)
    born('a2')
    await pass(3 * SECOND)
    expect(lastOf('a')).toBe('a2')
  })

  it('a message with no answer in time is Unbound, and the next one binds', async () => {
    await clear('a', 'a2')
    await pass(5 * MINUTE)
    submit('a')
    await pass(MINUTE)
    expect(unbound).toEqual(['a'])
    await message('a', 'a2')
    expect(lastOf('a')).toBe('a2')
  })

  it('a clear and a message held back until the turn ends: Unbound, and the next message binds', async () => {
    command('a')
    await pass(3 * SECOND)
    submit('a')
    await pass(5 * SECOND)
    writes('a1') // the turn goes on
    await pass(5 * SECOND)
    born('a2')
    await pass(MINUTE)
    expect([lastOf('a'), ...unbound]).toEqual(['a1', 'a'])
    await message('a', 'a2')
    expect(lastOf('a')).toBe('a2')
  })

  it('a clear, then `/resume <id>`: the named session', async () => {
    await clear('a', 'a2')
    await pass(MINUTE)
    sessionWatcher.armWindow('a', { mode: 'adopt-existing', submitAt: Date.now(), resumeId: 'a1' })
    await pass(3 * SECOND)
    expect(sessionWatcher.sessionOf('a')).toBe('a1')
  })

  it('a clear, then a picked session', async () => {
    born('picked')
    await pass(MINUTE)
    await clear('a', 'a2')
    await pass(MINUTE)
    sessionWatcher.armWindow('a', { mode: 'adopt-existing', submitAt: Date.now() })
    await pass(700)
    writes('picked')
    await pass(3 * SECOND)
    expect(lastOf('a')).toBe('picked')
  })

  it('the agent quit after a clear and started again in the tab: only its own session', async () => {
    await clear('a', 'a2')
    await pass(3 * SECOND)
    sessionWatcher.stop('a')
    await launch('a')
    await message('a', 'a3')
    expect(lastOf('a')).toBe('a3')
  })

  it('a clock set back during the pause never binds another session', async () => {
    await clear('a', 'a2')
    vi.setSystemTime(Date.now() - 10 * MINUTE)
    submit('a')
    await pass(700)
    born('outside')
    writes('a2')
    await pass(MINUTE)
    expect(lastOf('a')).toBe('a1')
    expect(unbound).toEqual(['a'])
  })
})

describe('several tabs in one folder', () => {
  beforeEach(async () => {
    for (const t of ['a', 'b']) {
      await launch(t)
      await message(t, `${t}1`)
    }
    await pass(MINUTE)
  })

  it.each([
    [5, ['a', 'b']],
    [5, ['b', 'a']],
    [120, ['a', 'b']],
    [120, ['b', 'a']]
  ])('cleared %i s apart, each takes its own, messages in the order %j', async (apart, order) => {
    await clear('a', 'a2')
    await pass(apart * SECOND)
    await clear('b', 'b2')
    await pass(10 * MINUTE)
    for (const t of order) await message(t, `${t}2`)
    expect([lastOf('a'), lastOf('b')]).toEqual(['a2', 'b2'])
    expect(unbound).toEqual([])
  })

  it('cleared at one moment: refused, since either file may be either tab\'s', async () => {
    command('a')
    await pass(300)
    command('b')
    await pass(400)
    born('b2')
    await pass(100)
    born('a2')
    await pass(5 * MINUTE)
    await message('a', 'a2')
    await message('b', 'b2')
    await pass(MINUTE)
    expect([lastOf('a'), lastOf('b')]).toEqual(['a1', 'b1'])
    expect(unbound.sort()).toEqual(['a', 'b'])
  })

  it('a clear that did not run never takes the session of the other tab\'s later clear', async () => {
    command('a')
    await pass(20 * SECOND)
    await clear('b', 'b2')
    await pass(5 * MINUTE)
    submit('a')
    await pass(100)
    submit('b')
    await pass(600)
    writes('b2')
    writes('a1')
    await pass(MINUTE)
    expect(lastOf('a')).toBe('a1')
    expect(lastOf('b')).toBe('b2')
  })

  it('a new tab\'s first message soon after the other tab\'s clear', async () => {
    await launch('c')
    await clear('a', 'a2')
    await pass(8 * SECOND)
    await message('c', 'c1')
    await pass(5 * MINUTE)
    await message('a', 'a2')
    expect([lastOf('a'), lastOf('c')]).toEqual(['a2', 'c1'])
  })

  it('a new tab\'s first message in the moment of the other tab\'s clear is refused', async () => {
    await launch('c')
    command('a')
    await pass(SECOND)
    submit('c')
    await pass(200)
    born('a2') // late: it could as well be c's
    await pass(500)
    born('c1')
    await pass(MINUTE)
    expect(lastOf('c')).toBeUndefined()
    expect(unbound).toEqual(['c'])
    await message('a', 'a2')
    expect(lastOf('a')).toBe('a2')
  })

  it('a new tab\'s first message a second after a cleared tab\'s', async () => {
    await launch('c')
    await clear('a', 'a2')
    await pass(5 * MINUTE)
    submit('a')
    await pass(700)
    writes('a2')
    await pass(100)
    submit('c')
    await pass(600)
    born('c1')
    await pass(5 * SECOND)
    expect([lastOf('a'), lastOf('c')]).toEqual(['a2', 'c1'])
  })
})

describe('codex: one store, a file born at the first message', () => {
  beforeEach(async () => {
    await launch('a', 'codex')
    await message('a', 'a1', 'codex')
    expect(lastOf('a')).toBe('a1')
    await pass(MINUTE)
  })

  it('after a clear and a pause', async () => {
    command('a')
    await pass(5 * MINUTE)
    await message('a', 'a2', 'codex')
    expect(lastOf('a')).toBe('a2')
  })

  it('a file written at the command itself is taken too, but not another folder\'s, nor a sub-agent\'s', async () => {
    command('a')
    await pass(600)
    born('a2', 'codex', { forkedFrom: 'a1' })
    born('elsewhere', 'codex', { cwd: '/Users/me/other' })
    born('helper', 'codex', { subagent: true })
    await pass(5 * MINUTE)
    submit('a')
    await pass(700)
    for (const id of ['elsewhere', 'helper', 'a2']) writes(id, 'codex')
    await pass(3 * SECOND)
    expect(bound.at(-1)).toEqual({ termId: 'a', sessionId: 'a2', forkedFrom: 'a1' })
  })
})

describe('a new agent', () => {
  it.each(['claude', 'codex'])('never takes a %s session that was there before it started', async (agentId) => {
    // An earlier run of Pomade left it: nothing in this run knows it.
    born('before', agentId)
    await pass(3 * SECOND)
    await launch('a', agentId)
    submit('a')
    await pass(500)
    expect(bound).toEqual([])
    born('a1', agentId)
    await pass(3 * SECOND)
    expect(lastOf('a')).toBe('a1')
  })

  it('takes the session of a first message Pomade did not see, at the next one', async () => {
    await launch('a')
    born('a1')
    await pass(10 * SECOND)
    await message('a', 'a1')
    expect(lastOf('a')).toBe('a1')
  })
})
