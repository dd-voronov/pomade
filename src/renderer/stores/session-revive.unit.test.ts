// Pomade — S-071: an agent tab of an earlier run comes back once, whatever else asks for it while its
// revive is under way: a resume of its session waits for that revive and gets the tab, and a pane check
// that lands meanwhile leaves it alone. `pty.create` is held until the test resolves it.

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentInfo, TerminalTab } from '@shared/types'

type Created = { termId: string }
const pending: Array<(r: Created) => void> = []

const agent: AgentInfo = { id: 'claude-test', name: 'Claude', command: 'claude', kind: 'claude', resolved: true, modes: [] }

/** What the preload API answers, by path; any other call answers nothing, a subscription its unsubscribe. */
const answers: Record<string, () => unknown> = {
  'pomade.pty.create': () => new Promise<Created>((resolve) => pending.push(resolve)),
  'pomade.pty.list': () => Promise.resolve([]),
  'pomade.agents.roster': () => Promise.resolve([agent]),
  'pomade.agents.validateSession': () => Promise.resolve(true)
}
const api = (path: string): unknown =>
  new Proxy(() => undefined, {
    get: (_t, key: string) => api(`${path}.${key}`),
    apply: () => answers[path]?.() ?? (/\.on[A-Z]/.test(path) ? () => undefined : Promise.resolve(undefined))
  })

vi.stubGlobal('window', { pomade: api('pomade') })

const { useTabsStore } = await import('./tabs-store')
const { reviveSessionTab, useTerminalsStore, waitsToComeBack } = await import('./terminals-store')
const { useWorkspaceStore } = await import('./workspace-store')

const BETA = 'p-beta'
const SESSION = '0b9c3a4e-1111-4222-8333-944455556666'

/** An agent tab restored from an earlier run, on SESSION, its term gone. */
function restored(id: string): TerminalTab {
  return {
    id,
    projectId: BETA,
    kind: 'agent',
    title: 'Claude',
    termId: `old-${id}`,
    status: 'live',
    agentId: agent.id,
    resumeSessionId: SESSION,
    cwd: 'beta'
  } as TerminalTab
}

const tabOf = (id: string): TerminalTab | undefined =>
  (useTabsStore.getState().tabsByProject[BETA] ?? []).find((t): t is TerminalTab => t.id === id && t.kind !== 'doc')

/** Let pending awaits run until the revive asks for its PTY. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0))
}

describe('a session tab of an earlier run comes back once', () => {
  beforeEach(() => {
    pending.length = 0
    useWorkspaceStore.setState({ activeProjectId: 'p-alpha', root: '/Users/me/ws' })
  })

  it('a resume of its session while its project brings it back waits for that revive and gets the tab', async () => {
    const tab = restored('mate-1')
    useTabsStore.setState({ tabsByProject: { [BETA]: [tab] }, activeTabByProject: { [BETA]: tab.id } })
    await useTerminalsStore.getState().reconcile(BETA, tab)
    expect(waitsToComeBack(tab.id)).toBe(true)

    const opened = useTerminalsStore.getState().reviveProject(BETA)
    await settle()
    expect(pending).toHaveLength(1)
    const resumed = reviveSessionTab(agent.id, SESSION)
    await settle()
    expect(pending).toHaveLength(1)

    pending[0]({ termId: 'new-mate-1' })
    await opened
    expect(await resumed).toEqual({ tabId: tab.id, projectId: BETA })
    expect(pending).toHaveLength(1)
    expect(tabOf(tab.id)).toMatchObject({ termId: 'new-mate-1', status: 'live' })
  })

  it('a pane check that lands while its revive runs leaves it alone', async () => {
    const tab = restored('mate-2')
    useTabsStore.setState({ tabsByProject: { [BETA]: [tab] }, activeTabByProject: { [BETA]: tab.id } })
    useWorkspaceStore.setState({ activeProjectId: BETA })
    const first = useTerminalsStore.getState().reconcile(BETA, tab)
    await settle()
    expect(pending).toHaveLength(1)

    // The same restored tab checked again (a pane mounted a second time), with its old term.
    const second = useTerminalsStore.getState().reconcile(BETA, tab)
    await settle()
    expect(pending).toHaveLength(1)
    expect(waitsToComeBack(tab.id)).toBe(false)

    pending[0]({ termId: 'new-mate-2' })
    await Promise.all([first, second])
    expect(tabOf(tab.id)).toMatchObject({ termId: 'new-mate-2', status: 'live' })
    expect(pending).toHaveLength(1)
  })
})
