// Preload broadcast events (makeEvent): ONE ipcRenderer listener per channel, dispatched over a
// callback set. Run against the REAL preload module with `ipcRenderer` mocked as a real
// EventEmitter (default limit of 10), so the test sees the listener count and the
// MaxListenersExceededWarning exactly as Electron's ipcRenderer would. `app:wake` is the case in
// point: every mounted terminal pane subscribes to it, so a window with many terminals has many
// subscribers.

import { EventEmitter } from 'node:events'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EV, type PomadeApi } from '@shared/ipc-api'

const mocks = vi.hoisted(() => ({
  ipc: { current: null as EventEmitter | null },
  exposeInMainWorld: vi.fn()
}))

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  const ipc = new Emitter()
  mocks.ipc.current = ipc
  return {
    contextBridge: { exposeInMainWorld: mocks.exposeInMainWorld },
    ipcRenderer: Object.assign(ipc, {
      invoke: vi.fn(() => Promise.resolve()),
      send: vi.fn(),
      sendSync: vi.fn()
    })
  }
})

// The page itself is not here: there is no document to paint.
vi.mock('./first-frame', () => ({ paintFirstFrame: vi.fn() }))

import '../preload/index'

function api(): PomadeApi {
  const call = mocks.exposeInMainWorld.mock.calls.find((c) => c[0] === 'pomade')
  if (!call) throw new Error('preload never exposed the `pomade` bridge')
  return call[1] as PomadeApi
}

function ipc(): EventEmitter {
  if (!mocks.ipc.current) throw new Error('electron mock not built')
  return mocks.ipc.current
}

/** Lets process.emitWarning's deferred 'warning' event fire. */
const nextTick = (): Promise<void> => new Promise((resolve) => process.nextTick(resolve))

describe('preload broadcast event dispatch', () => {
  const warnings: Error[] = []
  const onWarning = (w: Error): void => {
    warnings.push(w)
  }
  beforeEach(() => {
    warnings.length = 0
    process.on('warning', onWarning)
  })
  afterEach(() => {
    process.off('warning', onWarning)
  })

  it('keeps one ipcRenderer listener on app:wake as owners come and go, and never warns', async () => {
    const baseline = ipc().listenerCount(EV.appWake)

    // 25 terminal panes in one window — more than twice EventEmitter's default limit of 10.
    const calls = Array.from({ length: 25 }, () => vi.fn())
    const offs = calls.map((cb) => api().app.onWake(cb))
    expect.soft(ipc().listenerCount(EV.appWake)).toBe(baseline)

    ipc().emit(EV.appWake, {})
    for (const cb of calls) expect(cb).toHaveBeenCalledTimes(1)

    for (const off of offs) off()
    expect(ipc().listenerCount(EV.appWake)).toBe(baseline)
    ipc().emit(EV.appWake, {})
    for (const cb of calls) expect(cb).toHaveBeenCalledTimes(1)

    await nextTick()
    expect.soft(baseline).toBe(1)
    expect.soft(warnings.filter((w) => w.name === 'MaxListenersExceededWarning')).toEqual([])
  })

  it('passes the payload args through and unsubscribes exactly its own callback', () => {
    const first = vi.fn()
    const second = vi.fn()
    const offFirst = api().fs.onDocChanged(first)
    const offSecond = api().fs.onDocChanged(second)

    ipc().emit(EV.fsDocChanged, {}, '/Users/me/notes.md')
    expect(first).toHaveBeenCalledWith('/Users/me/notes.md')
    expect(second).toHaveBeenCalledWith('/Users/me/notes.md')

    offFirst()
    ipc().emit(EV.fsDocChanged, {}, '/Users/me/todo.md')
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(2)
    expect(second).toHaveBeenLastCalledWith('/Users/me/todo.md')
    offSecond()
  })

  it('the same function subscribed twice fires twice, and one unsubscribe leaves the other', () => {
    const cb = vi.fn()
    const offA = api().app.onWake(cb)
    const offB = api().app.onWake(cb)
    ipc().emit(EV.appWake, {})
    expect(cb).toHaveBeenCalledTimes(2)
    offA()
    ipc().emit(EV.appWake, {})
    expect(cb).toHaveBeenCalledTimes(3)
    offB()
  })

  it('a callback that unsubscribes mid-dispatch does not perturb this emit', () => {
    const calls: string[] = []
    let offSelf = (): void => {}
    offSelf = api().app.onWake(() => {
      calls.push('self')
      offSelf()
    })
    const offSibling = api().app.onWake(() => calls.push('sibling'))
    ipc().emit(EV.appWake, {})
    expect(calls).toEqual(['self', 'sibling'])
    ipc().emit(EV.appWake, {})
    expect(calls).toEqual(['self', 'sibling', 'sibling'])
    offSibling()
  })
})
