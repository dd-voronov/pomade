// Pomade — T-421: a watch of an agent's page asks for the next picture only once the last one is on the
// screen, and for nothing at all after it ended.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentPageFrame } from '@shared/agent-pages'
import { watchPage, type WatchApi } from './page-watch'

const ref = { appId: 'a', key: 'k' }

function setUp(draw: (frame: AgentPageFrame) => Promise<void> = async () => undefined) {
  const calls: string[] = []
  let onFrame: ((frame: AgentPageFrame) => void) | null = null
  const paints: (() => void)[] = []
  const api: WatchApi = {
    watch: async (id, r) => void calls.push(`watch ${id} ${r.key}`),
    unwatch: async (id) => void calls.push(`unwatch ${id}`),
    drawn: async (id) => void calls.push(`drawn ${id}`),
    size: async (_id, size) => void calls.push(`size ${size ? `${size.width}x${size.height}` : 'own'}`),
    onFrame: (_id, cb) => {
      onFrame = cb
      return () => (onFrame = null)
    }
  }
  const drawn: number[] = []
  const watch = watchPage({ id: 'w', ref, draw, onDrawn: (f) => drawn.push(f.width), api, shown: (then) => paints.push(then) })
  return {
    calls,
    drawn,
    watch,
    listening: () => onFrame !== null,
    frame: (width: number) => onFrame?.({ watchId: 'w', data: new Uint8Array(), width, height: 800 }),
    paint: () => paints.splice(0).forEach((then) => then())
  }
}

const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0)

describe('a watch', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('says a picture is drawn once it is on the screen', async () => {
    const w = setUp()
    await settle()
    w.frame(1280)
    await settle()
    expect(w.drawn).toEqual([1280])
    expect(w.calls).toEqual(['watch w k'])
    w.paint()
    expect(w.calls).toEqual(['watch w k', 'drawn w'])
  })

  it('goes on after a picture that does not decode', async () => {
    const w = setUp(() => Promise.reject(new Error('no picture')))
    w.frame(1280)
    await settle()
    w.paint()
    expect(w.drawn).toEqual([])
    expect(w.calls).toContain('drawn w')
  })

  it('asks for nothing after its end, a picture on its way included', async () => {
    const w = setUp()
    await settle()
    w.frame(1280)
    w.watch.size({ width: 900, height: 700 })
    w.watch.size({ width: 950, height: 700 })
    w.watch.stop()
    await vi.advanceTimersByTimeAsync(1_000)
    w.paint()
    expect(w.drawn).toEqual([])
    expect(w.listening()).toBe(false)
    expect(w.calls).toEqual(['watch w k', 'size 900x700', 'unwatch w'])
  })

  it('gives the page the first size at once, a moving one once it rests, and its own back at once', async () => {
    const w = setUp()
    w.watch.size({ width: 900, height: 700 })
    // Main does not know the watch yet.
    expect(w.calls).toEqual(['watch w k'])
    await settle()
    expect(w.calls.at(-1)).toBe('size 900x700')
    w.watch.size({ width: 910, height: 700 })
    w.watch.size({ width: 920, height: 700 })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(w.calls.slice(1)).toEqual(['size 900x700', 'size 920x700'])
    w.watch.size(null)
    w.watch.size(null)
    expect(w.calls.slice(3)).toEqual(['size own'])
  })
})
