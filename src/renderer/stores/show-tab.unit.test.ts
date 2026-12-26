// Pomade — T-430: which tabs remember the place they took the user from, and when closing one goes back.

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { HostedApp, Id, Project, Tab } from '@shared/types'

/** The preload API, answering every call: a subscription with its unsubscribe, anything else with nothing. */
const api = (path: string): unknown =>
  new Proxy(() => undefined, {
    get: (_t, key: string) => api(`${path}.${key}`),
    apply: () => (/\.on[A-Z]/.test(path) ? () => undefined : Promise.resolve(undefined))
  })
vi.stubGlobal('window', { pomade: api('pomade') })

const { useAppSettingsStore } = await import('./app-settings-store')
const { useAppsStore } = await import('./apps-store')
const { useScreenStore } = await import('./screen-store')
const { moveForTab, openTabIn, showTab, startTabReturns } = await import('./show-tab')
const { useTabsStore } = await import('./tabs-store')
const { useWorkspaceStore } = await import('./workspace-store')
const { pickProject } = await import('../modules/projects-panel/useRevealActiveProject')
const { openGroupRow } = await import('../modules/projects-panel/group-rows')

const crew = { id: 'crew', unavailable: null, groupRow: { screen: 'mate' } } as unknown as HostedApp
const project = (id: Id): Project => ({ id, name: id, rootPath: id, visibleAgents: ['*'], order: 0 })
const doc = (projectId: Id, id: Id): Tab => ({ id, projectId, kind: 'doc', title: id, path: `${projectId}/${id}.md`, mode: 'raw', dirty: false })

const tabs = () => useTabsStore.getState()
/** What is in front: `screen:<id>`, or `<project>/<active tab>`. */
const front = (): string => {
  const { shown } = useScreenStore.getState()
  const pid = useWorkspaceStore.getState().activeProjectId
  return shown !== null ? `screen:${shown}` : `${pid}/${tabs().activeTabByProject[pid] ?? ''}`
}
const openScreen = (key: string): void => useScreenStore.getState().open('crew', 'mate', key, undefined)
/** Open a new tab in `projectId`, moving the user there. */
const openMoving = (projectId: Id, id: Id): Promise<Id> =>
  openTabIn(projectId, false, () => {
    tabs().openTab(doc(projectId, id))
    return id
  })

const stop = startTabReturns()
afterAll(stop)

beforeEach(() => {
  pickProject('alpha')
  useScreenStore.setState({ frames: [], shown: null })
  useAppsStore.setState({ apps: [crew] })
  useAppSettingsStore.setState({ afterClosingTab: 'origin' })
  useWorkspaceStore.setState({ projects: ['alpha', 'beta', 'gamma'].map(project), activeProjectId: 'alpha' })
  const ids = ['alpha', 'beta', 'gamma']
  useTabsStore.setState({
    tabsByProject: Object.fromEntries(ids.map((p) => [p, [doc(p, `${p}1`), doc(p, `${p}2`)]])),
    activeTabByProject: Object.fromEntries(ids.map((p) => [p, `${p}1`])),
    activationHistoryByProject: {},
    reopenStackByProject: {},
    hydratedProjects: Object.fromEntries(ids.map((p) => [p, true]))
  })
})

describe('closing the tab in front', () => {
  it('goes back to the project and its tab, for a tab opened and for one that was open', async () => {
    await openMoving('beta', 'new')
    expect(front()).toBe('beta/new')
    tabs().closeTab('beta', 'new')
    expect(front()).toBe('alpha/alpha1')
    expect(tabs().activeTabByProject.beta).toBe('beta1')

    showTab('beta', 'beta2')
    tabs().closeTab('beta', 'beta2')
    expect(front()).toBe('alpha/alpha1')
    // The tab that was active in its project already.
    showTab('beta', 'beta1')
    tabs().closeTab('beta', 'beta1')
    expect(front()).toBe('alpha/alpha1')
  })

  it('goes back when the tab was opened before its project came in front', () => {
    tabs().openTab(doc('beta', 'new'))
    moveForTab('beta')('new')
    tabs().closeTab('beta', 'new')
    expect(front()).toBe('alpha/alpha1')
  })

  it('goes back to the screen, with the project that was behind it', async () => {
    openScreen('g1')
    await openMoving('beta', 'new')
    expect(front()).toBe('beta/new')
    tabs().closeTab('beta', 'new')
    expect(front()).toBe('screen:crew/mate/g1')
    expect(useWorkspaceStore.getState().activeProjectId).toBe('alpha')
    // A tab of the very project behind the screen left the screen too.
    await openMoving('alpha', 'over')
    tabs().closeTab('alpha', 'over')
    expect(front()).toBe('screen:crew/mate/g1')
  })

  it('with the default, shows the previous tab of the project', async () => {
    useAppSettingsStore.setState({ afterClosingTab: 'previous' })
    await openMoving('beta', 'new')
    tabs().closeTab('beta', 'new')
    expect(front()).toBe('beta/beta1')
  })

  it('chains: each tab goes back to its own place', async () => {
    await openMoving('beta', 'b')
    await openMoving('gamma', 'c')
    tabs().closeTab('gamma', 'c')
    expect(front()).toBe('beta/b')
    tabs().closeTab('beta', 'b')
    expect(front()).toBe('alpha/alpha1')
  })

  it('stays when opening the tab moved nobody', async () => {
    await openMoving('alpha', 'new')
    showTab('alpha', 'alpha2')
    tabs().closeTab('alpha', 'alpha2')
    expect(front()).toBe('alpha/new')
    // In its own project, whichever is in front.
    await openTabIn('beta', true, () => {
      tabs().openTab(doc('beta', 'quiet'))
      return 'quiet'
    })
    expect(front()).toBe('alpha/new')
    useWorkspaceStore.getState().setActiveProject('beta')
    tabs().closeTab('beta', 'quiet')
    expect(front()).toBe('beta/beta1')
  })
})

describe('no place from before the user’s own move', () => {
  it('a project they picked, the same one included', async () => {
    await openMoving('beta', 'new')
    pickProject('gamma')
    pickProject('beta')
    tabs().closeTab('beta', 'new')
    expect(front()).toBe('beta/beta1')

    pickProject('alpha')
    await openMoving('beta', 'again')
    pickProject('beta')
    tabs().closeTab('beta', 'again')
    expect(front()).toBe('beta/beta1')
  })

  it('a group row’s screen', async () => {
    await openMoving('beta', 'new')
    openGroupRow(crew as Parameters<typeof openGroupRow>[0], 'g1')
    useWorkspaceStore.getState().setActiveProject('beta')
    tabs().closeTab('beta', 'new')
    expect(front()).toBe('beta/beta1')
  })

  it('a pick made while the tab was still opening', async () => {
    let started = (_: Id): void => {}
    const opening = openTabIn('beta', false, () => new Promise<Id>((r) => (started = r)))
    await vi.waitFor(() => expect(front()).toBe('beta/beta1'))
    pickProject('beta')
    tabs().openTab(doc('beta', 'slow'))
    started('slow')
    await opening
    tabs().closeTab('beta', 'slow')
    expect(front()).toBe('beta/beta1')
  })
})

describe('a close that moves nobody', () => {
  it('a tab that is not in front: another is active, another project is, a screen is', async () => {
    await openMoving('beta', 'new')
    tabs().setActive('beta', 'beta1')
    tabs().closeTab('beta', 'new')
    expect(front()).toBe('beta/beta1')

    await openMoving('gamma', 'c')
    useWorkspaceStore.getState().setActiveProject('beta')
    tabs().closeTab('gamma', 'c')
    expect(front()).toBe('beta/beta1')

    await openMoving('gamma', 'd')
    openScreen('g1')
    tabs().closeTab('gamma', 'd')
    expect(front()).toBe('screen:crew/mate/g1')
  })

  it('a background tab whose question made it active; after Cancel it closes as any other', async () => {
    await openMoving('beta', 'new')
    tabs().setActive('beta', 'beta1')
    let done: ((outcome?: 'proceed' | 'cancel') => void) | undefined
    tabs().registerCloseGuard('new', (d) => {
      done = d
      tabs().setActive('beta', 'new')
    })
    tabs().requestClose('beta', 'new')
    done?.('cancel')
    expect(front()).toBe('beta/new')

    tabs().setActive('beta', 'beta1')
    tabs().requestClose('beta', 'new')
    tabs().closeTab('beta', 'new')
    done?.('proceed')
    tabs().unregisterCloseGuard('new')
    expect(front()).toBe('beta/beta1')
  })

  it('Cancel on the tab in front keeps it there, and its place', async () => {
    await openMoving('beta', 'new')
    tabs().registerCloseGuard('new', (d) => d?.('cancel'))
    tabs().requestClose('beta', 'new')
    expect(front()).toBe('beta/new')
    tabs().unregisterCloseGuard('new')
    tabs().requestClose('beta', 'new')
    expect(front()).toBe('alpha/alpha1')
  })

  it('several at once, and a deleted project', async () => {
    await openMoving('beta', 'new')
    tabs().requestCloseMany('beta', ['new', 'beta2'])
    expect(front()).toBe('beta/beta1')

    pickProject('alpha')
    await openMoving('beta', 'again')
    useWorkspaceStore.getState().deleteProject('beta')
    expect(front()).toBe('__workspace__/')
  })
})

describe('a place that is gone', () => {
  it('its tab: the project comes back as it is', async () => {
    await openMoving('beta', 'new')
    tabs().closeTab('alpha', 'alpha1')
    tabs().closeTab('beta', 'new')
    expect(front()).toBe('alpha/alpha2')
  })

  it('its project, its screen, its app: as today', async () => {
    await openMoving('beta', 'new')
    useWorkspaceStore.setState({ projects: ['beta', 'gamma'].map(project) })
    tabs().closeTab('beta', 'new')
    expect(front()).toBe('beta/beta1')

    openScreen('g1')
    await openMoving('beta', 'b')
    useScreenStore.getState().close('crew/mate/g1')
    tabs().closeTab('beta', 'b')
    expect(front()).toBe('beta/beta1')

    openScreen('g2')
    await openMoving('beta', 'c')
    useAppsStore.setState({ apps: [{ ...crew, unavailable: 'gone' }] })
    tabs().closeTab('beta', 'c')
    expect(front()).toBe('beta/beta1')
  })
})
