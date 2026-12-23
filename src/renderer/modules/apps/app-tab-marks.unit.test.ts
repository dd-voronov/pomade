import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppTab, HostedApp } from '@shared/types'

const api = (path: string): unknown =>
  new Proxy(() => undefined, {
    get: (_t, key: string) => api(`${path}.${key}`),
    apply: () => (/\.on[A-Z]/.test(path) ? () => undefined : Promise.resolve(undefined))
  })
vi.stubGlobal('window', { pomade: api('pomade') })

const { useTabsStore } = await import('../../stores/tabs-store')
const { useWorkspaceStore } = await import('../../stores/workspace-store')
const { useScreenStore } = await import('../../stores/screen-store')
const { openKeyedAppTab } = await import('./open-app')
const { startAppTabMarks, updateAppTab, useAppTabStates } = await import('./app-tab-marks')

const A = 'p-alpha'
const B = 'p-beta'
const tab = (id: string, extra: Partial<AppTab> = {}): AppTab => ({
  id, projectId: A, kind: 'app', appId: 'crewish', key: id, title: 'Session', ...extra
})
const get = (id: string, projectId = A): AppTab => useTabsStore.getState().tabsFor(projectId).find((t) => t.id === id) as AppTab
const app = { id: 'crewish', name: 'Crewish', tabKinds: {}, strip: [] } as unknown as HostedApp

beforeEach(() => {
  useAppTabStates.setState({ states: {} })
  useScreenStore.setState({ shown: null, frames: [] })
  useWorkspaceStore.setState({ activeProjectId: A })
  useTabsStore.setState({ tabsByProject: { [A]: [tab('one'), tab('two')], [B]: [] }, activeTabByProject: { [A]: 'one' } })
})

describe('updateAppTab', () => {
  it('changes only what is given; false for a key no tab of the app has', () => {
    expect(updateAppTab(A, 'crewish', { key: 'two', title: 'Theme toggle', unread: true, quiet: true, state: 'working' })).toBe(true)
    expect(get('two')).toMatchObject({ title: 'Theme toggle', appTitled: true, attention: true, quiet: true })
    expect(useAppTabStates.getState().states).toEqual({ two: 'working' })
    updateAppTab(A, 'crewish', { key: 'two', quiet: false })
    expect(get('two')).toMatchObject({ title: 'Theme toggle', attention: true, quiet: undefined })
    updateAppTab(A, 'crewish', { key: 'two', unread: false, state: null })
    expect(get('two').attention).toBeUndefined()
    expect(useAppTabStates.getState().states).toEqual({})
    expect(updateAppTab(A, 'crewish', { key: 'gone' })).toBe(false)
    expect(updateAppTab(A, 'other', { key: 'two' })).toBe(false)
    expect(updateAppTab(B, 'crewish', { key: 'two' })).toBe(false)
  })

  it("keeps the user's own name", () => {
    useTabsStore.getState().updateTab(A, 'two', { title: 'Mine', renamed: true })
    updateAppTab(A, 'crewish', { key: 'two', title: 'Theirs', unread: true })
    expect(get('two')).toMatchObject({ title: 'Mine', attention: true })
    expect(get('two').appTitled).toBeUndefined()
  })

  it('the tab in front is never unread; behind a screen or another project it is', () => {
    updateAppTab(A, 'crewish', { key: 'one', unread: true })
    expect(get('one').attention).toBeUndefined()
    useScreenStore.setState({ shown: 'crewish/crew/x' })
    updateAppTab(A, 'crewish', { key: 'one', unread: true })
    expect(get('one').attention).toBe(true)
  })
})

describe('startAppTabMarks', () => {
  const settled = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

  it('a tab that comes in front with its project or from behind a screen is seen', async () => {
    const stop = startAppTabMarks()
    await settled()
    useScreenStore.setState({ shown: 'crewish/crew/x' })
    await settled()
    updateAppTab(A, 'crewish', { key: 'one', unread: true })
    useScreenStore.setState({ shown: null })
    await settled()
    expect(get('one').attention).toBeUndefined()
    useWorkspaceStore.setState({ activeProjectId: B })
    await settled()
    updateAppTab(A, 'crewish', { key: 'one', unread: true })
    useWorkspaceStore.setState({ activeProjectId: A })
    await settled()
    expect(get('one').attention).toBeUndefined()
    // "Mark unread" on the tab in front holds until it is left.
    useTabsStore.getState().markUnread(A, 'one')
    await settled()
    expect(get('one').attention).toBe(true)
    stop()
  })

  it('a project and another of its tabs brought in front together leave the tab passed by unread', async () => {
    useWorkspaceStore.setState({ activeProjectId: B })
    const stop = startAppTabMarks()
    await settled()
    updateAppTab(A, 'crewish', { key: 'one', unread: true })
    useWorkspaceStore.setState({ activeProjectId: A })
    useTabsStore.getState().setActive(A, 'two')
    await settled()
    expect(get('one').attention).toBe(true)
    stop()
  })

  it('a closed tab takes its state along', () => {
    const stop = startAppTabMarks()
    updateAppTab(A, 'crewish', { key: 'two', state: 'needs-you' })
    useTabsStore.setState({ tabsByProject: { [A]: [tab('one')] } })
    expect(useAppTabStates.getState().states).toEqual({})
    stop()
  })
})

describe('openKeyedAppTab — how far the tab comes in front', () => {
  it('in the background: the active tab stays, a new tab opens right of it, an unread one stays unread', () => {
    openKeyedAppTab(A, app, { key: 'three', route: 'r', title: 'Three' }, 'background')
    expect(useTabsStore.getState().tabsFor(A).map((t) => (t as AppTab).key)).toEqual(['one', 'three', 'two'])
    updateAppTab(A, 'crewish', { key: 'two', unread: true })
    openKeyedAppTab(A, app, { key: 'two', route: 'r2' }, 'background')
    expect(get('two')).toMatchObject({ route: 'r2', attention: true })
    expect(useTabsStore.getState().activeTabByProject[A]).toBe('one')
  })

  it('in its own project behind another one: active there, still unread', () => {
    useWorkspaceStore.setState({ activeProjectId: B })
    updateAppTab(A, 'crewish', { key: 'two', unread: true })
    openKeyedAppTab(A, app, { key: 'two', route: '' }, 'in-project')
    expect(useTabsStore.getState().activeTabByProject[A]).toBe('two')
    expect(get('two').attention).toBe(true)
    expect(useWorkspaceStore.getState().activeProjectId).toBe(B)
  })
})
