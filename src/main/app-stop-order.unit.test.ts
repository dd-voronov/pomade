import { describe, expect, it } from 'vitest'

import { stopCallersFirst } from './app-stop-order'

const NEVER = new Promise<void>(() => undefined)
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

/** Stop `calls`' apps by hand: `told` lists who was told, `exit(id)` lets one end. */
function stand(calls: Record<string, string[]>, hurry: Promise<void> = NEVER) {
  const told: string[] = []
  const exits = new Map<string, () => void>()
  let done = false
  void stopCallersFirst(
    new Map(Object.entries(calls)),
    (id) => {
      told.push(id)
      return new Promise((resolve) => exits.set(id, resolve))
    },
    hurry
  ).then(() => (done = true))
  return {
    told,
    done: () => done,
    exit: async (id: string) => {
      exits.get(id)!()
      await tick()
    }
  }
}

describe('stopCallersFirst', () => {
  it('tells an app to stop once every app that calls it has exited; the rest at once', async () => {
    const s = stand({ agents: [], crew: ['agents'], runner: ['agents'], notes: [] })
    await tick()
    expect([...s.told].sort()).toEqual(['crew', 'notes', 'runner'])
    await s.exit('crew')
    expect(s.told).not.toContain('agents')
    await s.exit('runner')
    expect(s.told).toContain('agents')
    await s.exit('notes')
    expect(s.done()).toBe(false)
    await s.exit('agents')
    expect(s.done()).toBe(true)
  })

  it('follows a chain, and leaves out called apps that do not run', async () => {
    const s = stand({ c: [], b: ['c', 'missing'], a: ['b'] })
    await tick()
    expect(s.told).toEqual(['a'])
    await s.exit('a')
    expect(s.told).toEqual(['a', 'b'])
    await s.exit('b')
    expect(s.told).toEqual(['a', 'b', 'c'])
  })

  it('stops a circle together: after the app that calls into it, before the one it calls', async () => {
    const s = stand({ after: [], x: ['y'], y: ['x', 'after'], before: ['x'] })
    await tick()
    expect(s.told).toEqual(['before'])
    await s.exit('before')
    expect([...s.told].sort()).toEqual(['before', 'x', 'y'])
    await s.exit('x')
    await s.exit('y')
    expect(s.told).toHaveLength(4)
  })

  it('tells everyone once there is no more time to wait, each once', async () => {
    let hurry = (): void => undefined
    const s = stand({ c: [], b: ['c'], a: ['b'] }, new Promise((r) => (hurry = r)))
    await tick()
    expect(s.told).toEqual(['a'])
    hurry()
    await tick()
    expect([...s.told].sort()).toEqual(['a', 'b', 'c'])
    for (const id of ['a', 'b', 'c']) await s.exit(id)
    expect(s.told).toHaveLength(3)
    expect(s.done()).toBe(true)
  })

  it('is done at once with nothing to stop', async () => {
    const s = stand({})
    await tick()
    expect(s.done()).toBe(true)
  })
})
