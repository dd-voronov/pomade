// S-068 — which tabs `agentTabs.sendText` refuses before it types anything, and in what order: `exited`
// (no agent runs — a dead tab, a plain terminal, a tab of an earlier run still waiting to come back), then
// `other-session`.

import { describe, expect, it, vi } from 'vitest'

import type { TerminalTab } from '@shared/types'

vi.stubGlobal('window', {})

const { sendRefusal } = await import('./agent-tab-send')

const tab = (patch: Partial<TerminalTab> = {}): TerminalTab =>
  ({
    id: 'mate',
    projectId: 'p-beta',
    kind: 'agent',
    title: 'Claude',
    termId: 'term-1',
    status: 'live',
    agentId: 'claude-test',
    resumeSessionId: 'session-a',
    bindState: 'bound',
    ...patch
  }) as TerminalTab

const target = (patch: Partial<TerminalTab> = {}, waits = false, sessionUnsure = false) => ({ tab: tab(patch), waits, sessionUnsure })

describe('sendRefusal', () => {
  it('tries a live agent tab, with or without its session', () => {
    expect(sendRefusal(target(), undefined)).toBeNull()
    expect(sendRefusal(target(), 'session-a')).toBeNull()
  })

  it('refuses a tab waiting to come back as exited, though it is live as the last run left it', () => {
    expect(sendRefusal(target({}, true), undefined)).toBe('exited')
    expect(sendRefusal(target({}, true), 'session-a')).toBe('exited')
  })

  it('answers exited before other-session: a waiting tab asked for another session', () => {
    expect(sendRefusal(target({}, true), 'session-b')).toBe('exited')
    expect(sendRefusal(target({ bindState: 'unbound' }, true), 'session-a')).toBe('exited')
  })

  it('refuses a dead tab and a plain terminal as exited', () => {
    expect(sendRefusal(target({ status: 'dead' }), undefined)).toBe('exited')
    expect(sendRefusal(target({ kind: 'terminal' }), undefined)).toBe('exited')
  })

  it('refuses another session, an unbound tab and an unsure one as other-session', () => {
    expect(sendRefusal(target(), 'session-b')).toBe('other-session')
    expect(sendRefusal(target({ bindState: 'unbound' }), 'session-a')).toBe('other-session')
    expect(sendRefusal(target({}, false, true), 'session-a')).toBe('other-session')
    expect(sendRefusal(target({}, false, true), undefined)).toBeNull()
  })
})
