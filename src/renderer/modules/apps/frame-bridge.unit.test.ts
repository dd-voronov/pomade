import type { HostToAppMessage, KeyMessage } from 'pomade-kit/protocol'
import { describe, expect, it, vi } from 'vitest'

import type { AppFrameOpen } from '@shared/types'
import { FrameBridge, isForwardedKey, isOverlayEscape } from './frame-bridge'

describe('isForwardedKey', () => {
  const key: KeyMessage = {
    channel: 'pomade',
    type: 'key',
    key: 'y',
    code: 'KeyY',
    metaKey: true,
    ctrlKey: false,
    altKey: false,
    shiftKey: true
  }
  it('accepts a Cmd or Ctrl chord', () => {
    expect(isForwardedKey(key)).toBe(true)
    expect(isForwardedKey({ ...key, metaKey: false, ctrlKey: true })).toBe(true)
  })
  it('refuses a key without Cmd or Ctrl', () => {
    expect(isForwardedKey({ ...key, metaKey: false })).toBe(false)
  })
  it('refuses a modifier key pressed alone', () => {
    expect(isForwardedKey({ ...key, key: 'Meta', code: 'MetaLeft' })).toBe(false)
  })
  it('refuses a chord main runs natively (a menu accelerator, Cmd+Shift+B), on the physical key', () => {
    expect(isForwardedKey({ ...key, key: 'b', code: 'KeyB' })).toBe(false)
    expect(isForwardedKey({ ...key, key: 'И', code: 'KeyB' })).toBe(false)
    expect(isForwardedKey({ ...key, key: 'w', code: 'KeyW', shiftKey: false })).toBe(false)
    expect(isForwardedKey({ ...key, key: 'b', code: 'KeyB', shiftKey: false })).toBe(false)
  })
  it('relays a renderer chord (quick peek, document history)', () => {
    expect(isForwardedKey({ ...key, key: 'g', code: 'KeyG' })).toBe(true)
    expect(isForwardedKey({ ...key, key: 'h', code: 'KeyH' })).toBe(true)
  })
})

describe('isOverlayEscape', () => {
  const esc = { channel: 'pomade', type: 'key', key: 'Escape', code: 'Escape', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false } as const
  it('is a plain Escape only', () => {
    expect(isOverlayEscape(esc)).toBe(true)
    expect(isOverlayEscape({ ...esc, shiftKey: true })).toBe(false)
    expect(isOverlayEscape({ ...esc, metaKey: true })).toBe(false)
    expect(isOverlayEscape({ ...esc, altKey: true })).toBe(false)
    expect(isOverlayEscape({ ...esc, key: 'Enter', code: 'Enter' })).toBe(false)
  })
})

describe('FrameBridge — a tab navigated while its frame handshakes', () => {
  it('welcomes the frame at the route it asked for, then sends it the new one', async () => {
    let welcome: ((open: AppFrameOpen) => void) | null = null
    const setRoute = vi.fn(() => Promise.resolve())
    const off = (): (() => void) => () => undefined
    vi.stubGlobal('window', {
      pomade: {
        apps: {
          openFrame: () => new Promise<AppFrameOpen>((resolve) => (welcome = resolve)),
          closeFrame: () => Promise.resolve(),
          setRoute,
          onFilesChanged: off,
          onStateChanged: off,
          onEvent: off,
          onApiRequest: off
        }
      }
    })
    const posted: HostToAppMessage[] = []
    const frame = { postMessage: (msg: HostToAppMessage) => posted.push(msg) }
    const iframe = { contentWindow: frame } as unknown as HTMLIFrameElement
    const project = { id: 'p-alpha', kind: 'project', name: 'Alpha', root: 'alpha' } as const
    const bridge = new FrameBridge(iframe, 'hello', { surface: 'tab', route: 'roadmap/T-001' }, () => project, () => undefined)

    bridge.handleMessage({ source: frame, data: { channel: 'pomade', type: 'hello', hostApi: 0 } } as unknown as MessageEvent)
    await vi.waitFor(() => expect(welcome).not.toBe(null))
    bridge.setRoute('roadmap/T-002')
    welcome!({ status: 'welcome', pomadeVersion: '1.0.0', hostApi: 0, target: { surface: 'tab', route: 'roadmap/T-001' }, theme: 'light', themeInfo: { id: 'diamond-light', name: 'Diamond light', base: 'light', tokens: { '--bg': '#fafbfc' } } })

    await vi.waitFor(() => expect(posted.map((m) => m.type)).toEqual(['welcome', 'event']))
    expect(posted[0]).toMatchObject({ type: 'welcome', route: 'roadmap/T-001' })
    expect(posted[1]).toEqual({ channel: 'pomade', type: 'event', name: 'route.changed', payload: { route: 'roadmap/T-002' } })
    expect(setRoute).toHaveBeenCalledWith(expect.any(String), 'roadmap/T-002')
    vi.unstubAllGlobals()
  })
})
