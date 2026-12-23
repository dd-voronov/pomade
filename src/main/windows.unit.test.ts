import { beforeEach, describe, expect, it, vi } from 'vitest'

import { markAgentPageWindow } from './agent-pages/window-mark'

interface FakeWindow {
  sent: string[]
  isDestroyed: () => boolean
  webContents: { send: (channel: string) => void }
}
const windows: FakeWindow[] = []
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => windows, getFocusedWindow: () => null },
  dialog: {}
}))
const { appWindows, focusedOrFirstWindow, safeBroadcast } = await import('./windows')

function fakeWindow(): FakeWindow {
  const sent: string[] = []
  return { sent, isDestroyed: () => false, webContents: { send: (channel) => void sent.push(channel) } }
}

describe('T-419 the windows agents’ pages live in are not Pomade’s', () => {
  const agent = fakeWindow()
  const own = fakeWindow()
  beforeEach(() => {
    windows.splice(0, windows.length, agent, own)
    markAgentPageWindow(agent as never)
  })

  it('leaves them out of the app’s windows, though they came first', () => {
    expect(appWindows()).toEqual([own])
    expect(focusedOrFirstWindow()).toBe(own)
  })

  it('sends them no broadcast', () => {
    safeBroadcast('app:wake')
    expect(agent.sent).toEqual([])
    expect(own.sent).toEqual(['app:wake'])
  })
})
