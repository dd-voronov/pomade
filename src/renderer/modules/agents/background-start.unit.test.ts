// Pomade — T-385: background agent tabs stand in the order their starts were made, whatever order
// the awaits inside a start come back in.

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentInfo, Project, Tab } from '@shared/types'

type Created = { termId: string }
const pending: Array<(r: Created) => void> = []

/** The preload API, answering every call: a subscription with its unsubscribe, anything else with
 *  nothing — but `pty.create`, which waits until the test resolves it. */
const api = (path: string): unknown =>
  new Proxy(() => undefined, {
    get: (_t, key: string) => (path === 'pomade.pty' && key === 'create' ? create : api(`${path}.${key}`)),
    apply: () => (/\.on[A-Z]/.test(path) ? () => undefined : Promise.resolve(undefined))
  })
const create = (): Promise<Created> => new Promise<Created>((resolve) => pending.push(resolve))

vi.stubGlobal('window', { pomade: api('pomade') })

const { useTabsStore } = await import('../../stores/tabs-store')
const { useTerminalsStore } = await import('../../stores/terminals-store')
const { useWorkspaceStore } = await import('../../stores/workspace-store')

const project = { id: 'p-beta', name: 'Beta', rootPath: 'beta', visibleAgents: ['*'], order: 0 } as Project
const agent: AgentInfo = { id: 'claude-test', name: 'Claude', command: 'claude', kind: 'claude', resolved: true, modes: [] }
const doc = { id: 'notes', projectId: project.id, kind: 'doc', title: 'notes.md', path: 'beta/notes.md' } as Tab
const later = { id: 'later', projectId: project.id, kind: 'doc', title: 'later.md', path: 'beta/later.md' } as Tab

const ids = (): string[] => (useTabsStore.getState().tabsByProject[project.id] ?? []).map((t) => t.id)

/** Let the awaits after a resolved `pty.create` run. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('background starts', () => {
  beforeEach(() => {
    pending.length = 0
    useWorkspaceStore.setState({ activeProjectId: 'p-alpha' })
    useTabsStore.setState({
      tabsByProject: { [project.id]: [doc, later] },
      activeTabByProject: { [project.id]: doc.id }
    })
  })

  it('stand right of the active tab in the order they were started, when the second PTY comes back first', async () => {
    const first = useTerminalsStore.getState().startAgent(project, agent, undefined, { background: true })
    const second = useTerminalsStore.getState().startAgent(project, agent, undefined, { background: true })
    expect(pending).toHaveLength(2)
    pending[1]({ termId: 't-second' })
    const secondId = await second
    pending[0]({ termId: 't-first' })
    const firstId = await first
    pending.length = 0
    await settle()
    expect(ids()).toEqual(['notes', firstId, secondId, 'later'])
    expect(useTabsStore.getState().activeTabByProject[project.id]).toBe('notes')
  })

  it('a resume started after them follows the row, though it opens before them', async () => {
    const first = useTerminalsStore.getState().startAgent(project, agent, undefined, { background: true })
    const second = useTerminalsStore.getState().startAgent(project, agent, undefined, { background: true })
    const resumed = useTerminalsStore.getState().startAgent(project, agent, '0b9c3a4e-1111-4222-8333-944455556666', { background: true })
    pending[2]({ termId: 't-resumed' })
    pending[0]({ termId: 't-first' })
    pending[1]({ termId: 't-second' })
    pending.length = 0
    const [firstId, secondId, resumedId] = await Promise.all([first, second, resumed])
    await settle()
    expect(ids()).toEqual(['notes', firstId, secondId, resumedId, 'later'])
  })
})
