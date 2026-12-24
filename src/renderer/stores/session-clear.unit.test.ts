// Pomade — what the terminals store tells main and apps at a clear or a fork: the command's moment at once, the
// bind window at the next message, and the command as the cause, also when the first window found nothing.

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { TerminalTab } from '@shared/types'

const calls: [string, ...unknown[]][] = []
const api = (path: string): unknown =>
  new Proxy(() => undefined, {
    get: (_t, key: string) => api(path ? `${path}.${key}` : key),
    apply: (_t, _this, args: unknown[]) => {
      if (/\.on[A-Z]/.test(path)) return () => undefined
      calls.push([path, ...args])
      return Promise.resolve(undefined)
    }
  })
vi.stubGlobal('window', { pomade: api('') })

const { useTabsStore } = await import('./tabs-store')
const { useTerminalsStore } = await import('./terminals-store')
const { takeSessionCause } = await import('../modules/agents/session-cause')

const PROJECT = 'p-beta'
const tab = { id: 't1', projectId: PROJECT, kind: 'agent', title: 'Claude', termId: 'term-1', status: 'live', agentId: 'claude-test', resumeSessionId: 'old', bindState: 'bound' } as TerminalTab
const store = useTerminalsStore.getState()
const ptyCalls = (): string[] => calls.map(([path]) => path).filter((p) => p === 'pty.expectNewSession' || p === 'pty.armSessionWindow')

describe('a clear or a fork in an agent tab', () => {
  beforeEach(() => {
    useTabsStore.setState({ tabsByProject: { [PROJECT]: [tab] } })
    calls.length = 0
  })

  it.each([
    ['/clear', 'clear'],
    ['/branch', 'fork']
  ])('%s is told to main at once; the message after it opens the window', (line, cause) => {
    store.handleSubmit(PROJECT, tab.id, line)
    expect(ptyCalls()).toEqual(['pty.expectNewSession'])
    store.handleSubmit(PROJECT, tab.id, 'a message')
    expect(ptyCalls()).toEqual(['pty.expectNewSession', 'pty.armSessionWindow'])
    store.handleSessionId(PROJECT, tab.id, 'new')
    expect(takeSessionCause(tab.id, 'new')).toBe(cause)
  })

  it('a session found only at a later message still has the command as its cause', () => {
    store.handleSubmit(PROJECT, tab.id, '/clear')
    store.handleSubmit(PROJECT, tab.id, 'a message')
    store.handleSessionUnbound(PROJECT, tab.id)
    store.handleSubmit(PROJECT, tab.id, 'another message')
    store.handleSessionId(PROJECT, tab.id, 'new')
    expect(takeSessionCause(tab.id, 'new')).toBe('clear')
  })

  it('a message in a bound tab tells main nothing', () => {
    store.handleSubmit(PROJECT, tab.id, 'a message')
    expect(ptyCalls()).toEqual([])
  })
})
