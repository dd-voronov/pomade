import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppPlacement, AppTab, HostedApp } from '@shared/types'

const api = (path: string): unknown =>
  new Proxy(() => undefined, {
    get: (_t, key: string) => api(`${path}.${key}`),
    apply: () => (/\.on[A-Z]/.test(path) ? () => undefined : Promise.resolve(undefined))
  })
vi.stubGlobal('window', { pomade: api('pomade') })

const { useTabsStore } = await import('../../stores/tabs-store')
const { useWorkspaceStore } = await import('../../stores/workspace-store')
const { useScreenStore } = await import('../../stores/screen-store')
const { useAppSettingsStore } = await import('../../stores/app-settings-store')
const { appTabRetitles, duplicateAppTab, openAppRoute, openAppView, openIconTab, openMainTab, openNewAppTab } = await import('./open-app')

const A = 'p-alpha'
const B = 'p-beta'
const app = {
  id: 'planner',
  name: 'Planner',
  unavailable: null,
  tabKinds: { output: { title: 'Output' } },
  tabViews: [
    { id: 'home', title: 'Home', route: '' },
    { id: 'list', title: 'List', route: 'list' }
  ],
  strip: [{ id: 'board', title: 'Board', action: 'tab', route: 'board' }]
} as unknown as HostedApp

const tab = (id: string, extra: Partial<AppTab> = {}): AppTab => ({ id, projectId: A, kind: 'app', appId: 'planner', title: 'Planner', ...extra })
const tabs = (projectId = A): AppTab[] => useTabsStore.getState().tabsFor(projectId) as AppTab[]
const routes = (): Record<string, string | undefined> => Object.fromEntries(tabs().map((t) => [t.id, t.route]))
const active = (projectId = A): string | undefined => useTabsStore.getState().activeTabFor(projectId)
const start = (open: AppTab[], activeId?: string, history: string[] = []): void =>
  useTabsStore.setState({ tabsByProject: { [A]: open, [B]: [] }, activeTabByProject: { [A]: activeId }, activationHistoryByProject: { [A]: history } })
const place = (placement: AppPlacement): void => useAppSettingsStore.setState({ appPlacement: { planner: placement } })

beforeEach(() => {
  useScreenStore.setState({ shown: null, frames: [] })
  useWorkspaceStore.setState({ activeProjectId: A })
  place({})
})

describe('openNewAppTab', () => {
  it('opens another tab right of the active one every time, at the default view', () => {
    start([tab('m1', { route: 'x' }), tab('m2')], 'm1')
    const first = openNewAppTab(A, app)
    const second = openNewAppTab(A, app)
    expect(tabs().map((t) => t.id)).toEqual(['m1', first, second, 'm2'])
    expect(tabs()[1]).toEqual({ id: first, projectId: A, kind: 'app', appId: 'planner', title: 'Planner' })
    expect(active()).toBe(second)
  })
})

describe('openAppView', () => {
  it('takes the main tab used last to the view, unless a tab is inside it already', () => {
    start([tab('m1', { route: 'list/3' }), tab('m2', { route: 'other' })], 'm2', ['m1', 'm2'])
    expect(openAppView(A, app, 'list')).toBe('m1')
    expect(routes()).toEqual({ m1: 'list/3', m2: 'other' })
    expect(openAppView(A, app, 'main')).toBe('m1')
    expect(routes()).toEqual({ m1: '', m2: 'other' })
    start([])
    openAppView(A, app, 'list')
    expect(tabs().map((t) => t.route)).toEqual(['list'])
  })

  it('brings a tab at the default view in front for main, and for a view that names it', () => {
    start([tab('m1'), tab('m2', { route: 'other' })], 'm2', ['m1', 'm2'])
    expect(openAppView(A, app, 'main')).toBe('m1')
    start([tab('m1'), tab('m2', { route: 'other' })], 'm2', ['m1', 'm2'])
    expect(openAppView(A, app, 'home')).toBe('m1')
  })

  it("goes to the tab of the icon that opens the view's page, unless the app's icon opens the main tabs", () => {
    const boards = { ...app, tabViews: [{ id: 'board', title: 'Board', route: 'board' }] }
    start([tab('m1')], 'm1')
    const own = openAppView(A, boards, 'board')
    expect(tabs().find((t) => t.id === own)?.icon).toBe('board')
    start([tab('m1')], 'm1')
    place({ opens: 'tab' })
    expect(openAppView(A, boards, 'board')).toBe('m1')
    expect(routes()).toEqual({ m1: 'board' })
  })
})

describe('openAppRoute', () => {
  it('brings the tab at the page in front and leaves the others; another page navigates the one used last', () => {
    start([tab('m1', { route: 'a' }), tab('m2', { route: 'b' })], 'm1', ['m2', 'm1'])
    openAppRoute(app, 'b', A)
    expect([active(), routes()]).toEqual(['m2', { m1: 'a', m2: 'b' }])
    openAppRoute(app, 'c', A)
    expect([active(), routes()]).toEqual(['m2', { m1: 'a', m2: 'c' }])
  })
  it('in the background: the same tab, nothing in front', () => {
    start([tab('m1', { route: 'a' }), tab('m2', { route: 'b' }), tab('k', { key: 'k', route: 'k' })], 'k', ['m2', 'm1', 'k'])
    openAppRoute(app, 'c', A, undefined, 'background')
    openAppRoute(app, 'b', A, undefined, 'background')
    expect([active(), routes()]).toEqual(['k', { m1: 'c', m2: 'b', k: 'k' }])
  })
  it("a tab frame's call takes the calling tab", () => {
    start([tab('m1', { route: 'a' }), tab('m2', { route: 'b' })], 'm2', ['m1', 'm2'])
    openAppRoute(app, 'c', A, undefined, 'front', 'm1')
    expect([active(), routes()]).toEqual(['m1', { m1: 'c', m2: 'b' }])
  })
  it('in another project the calling tab does not count: a new tab there', () => {
    start([tab('m1', { route: 'a' })], 'm1')
    openAppRoute(app, 'c', B, undefined, 'front', 'm1')
    expect(routes()).toEqual({ m1: 'a' })
    expect(tabs(B)).toEqual([expect.objectContaining({ route: 'c', title: 'Planner' })])
    expect(active(B)).toBe(tabs(B)[0].id)
    expect(useWorkspaceStore.getState().activeProjectId).toBe(B)
  })
  it("an icon's route opens the icon's own tab, once; a main tab when the user set the icon to open a tab", () => {
    start([tab('m1', { route: 'a' })], 'm1')
    openAppRoute(app, 'board', A)
    openAppRoute(app, 'board', A)
    expect(tabs().map((t) => [t.icon, t.title])).toEqual([[undefined, 'Planner'], ['board', 'Board']])
    start([tab('m1', { route: 'a' })], 'm1')
    place({ opens: 'tab' })
    openAppRoute(app, 'board', A)
    expect(routes()).toEqual({ m1: 'board' })
  })
  it('a call with a key has its own tab, whatever is at its route', () => {
    start([tab('m1', { route: 'a' })], 'm1')
    openAppRoute(app, 'a', A, { key: 'k' })
    expect(tabs().map((t) => t.key)).toEqual([undefined, 'k'])
  })
})

describe('a click on a strip icon', () => {
  it("its own tab: one per icon, focused where the app is, whatever main tab is at its route", () => {
    start([tab('m1', { route: 'board' })], 'm1')
    const own = openIconTab(A, app, 'board')
    expect(tabs()[1]).toMatchObject({ id: own, icon: 'board', title: 'Board' })
    useTabsStore.getState().updateTab(A, own, { route: 'board/3' })
    useTabsStore.getState().setActive(A, 'm1')
    expect(openIconTab(A, app, 'board')).toBe(own)
    expect([active(), routes()]).toEqual([own, { m1: 'board', [own]: 'board/3' }])
  })
  it.each([undefined, 'home', 'gone'])('with no view chosen (%s): the main tab used last, as it is; a new one when none is open', (tabView) => {
    place({ opens: 'tab', tabView })
    start([tab('m1', { route: 'a' }), tab('m2', { route: 'b' }), tab('k', { key: 'k' })], 'k', ['m2', 'm1', 'k'])
    expect(openMainTab(A, app)).toBe('m1')
    expect([active(), routes()]).toEqual(['m1', { m1: 'a', m2: 'b', k: undefined }])
    start([tab('k', { key: 'k' })], 'k')
    const opened = openMainTab(A, app)
    expect(tabs()[1]).toEqual({ id: opened, projectId: A, kind: 'app', appId: 'planner', title: 'Planner' })
  })
  it('with a view chosen: a tab inside it comes in front as it is, else the one used last goes there', () => {
    place({ opens: 'tab', tabView: 'list' })
    start([tab('m1', { route: 'a' }), tab('m2', { route: 'list/7' })], 'm1')
    openMainTab(A, app)
    expect([active(), routes()]).toEqual(['m2', { m1: 'a', m2: 'list/7' }])
    start([tab('m1', { route: 'a' }), tab('m2', { route: 'b' })], 'm1')
    openMainTab(A, app)
    expect([active(), routes()]).toEqual(['m1', { m1: 'list', m2: 'b' }])
    start([])
    openMainTab(A, app)
    expect(tabs().map((t) => t.route)).toEqual(['list'])
  })
  it("a keyed tab shows the view only at the view's own route", () => {
    place({ opens: 'tab', tabView: 'list' })
    start([tab('m1', { route: 'a' }), tab('k', { key: 'k', route: 'list/7' })], 'k')
    expect(openMainTab(A, app)).toBe('m1')
    start([tab('m1', { route: 'a' }), tab('k', { key: 'k', route: 'list' })], 'm1')
    expect(openMainTab(A, app)).toBe('k')
  })
})

describe('a view with a tab of its own', () => {
  const own = {
    ...app,
    tabViews: [
      { id: 'list', title: 'List', route: 'list' },
      { id: 'board', title: 'Board', route: 'board', tab: { key: 'board', kind: 'output' } }
    ]
  } as HostedApp
  const boardTab = { key: 'board', tabKind: 'output', title: 'Output', route: 'board' }
  const keys = (): (string | undefined)[] => tabs().map((t) => t.key)

  it.each<[string, () => unknown]>([
    ['a quick action', () => openAppView(A, own, 'board')],
    ['a link, a notice or a shortcut', () => openAppRoute(own, 'board', A)],
    ['a link in a main tab', () => openAppRoute(own, 'board', A, undefined, 'front', 'm1')],
    ["the icon's own click", () => openIconTab(A, own, 'board')],
    [
      'the icon the user set to open the view',
      () => {
        place({ opens: 'tab', tabView: 'board' })
        openMainTab(A, own)
      }
    ]
  ])('%s opens it once beside the main tab, and takes it back from another page', (_what, click) => {
    start([tab('m1', { route: 'a' })], 'm1')
    click()
    expect(tabs()[1]).toMatchObject(boardTab)
    const { id } = tabs()[1]
    useTabsStore.getState().updateTab(A, id, { route: 'list' })
    useTabsStore.getState().setActive(A, 'm1')
    click()
    expect(routes()).toEqual({ m1: 'a', [id]: 'board' })
    expect(active()).toBe(id)
  })

  it('is the very tab the app opened under the key, and the other way round', () => {
    start([tab('m1', { route: 'a' })], 'm1')
    openAppRoute(own, 'elsewhere', A, { key: 'board', title: 'Mine' })
    openAppView(A, own, 'board')
    openAppRoute(own, 'board', A, { key: 'board' })
    expect(keys()).toEqual([undefined, 'board'])
    expect(tabs()[1]).toMatchObject({ title: 'Mine', route: 'board' })
  })

  it('a tab that shows the page already is taken first', () => {
    start([tab('m1', { route: 'board' }), tab('k', boardTab)], 'm1', ['k', 'm1'])
    openAppView(A, own, 'board')
    expect(active()).toBe('m1')
  })

  it('a click on the view leaves its own tab where the app is inside it; a page asked for by its route does not', () => {
    start([tab('m1', { route: 'a' }), tab('k', { ...boardTab, route: 'board/3' })], 'm1')
    openAppView(A, own, 'board')
    openIconTab(A, own, 'board')
    expect([active(), routes()]).toEqual(['k', { m1: 'a', k: 'board/3' }])
    openAppRoute(own, 'board', A)
    expect(routes()).toEqual({ m1: 'a', k: 'board' })
  })

  it('in the background nothing comes in front', () => {
    start([tab('m1', { route: 'a' })], 'm1')
    openAppRoute(own, 'board', A, undefined, 'background')
    expect(keys()).toEqual([undefined, 'board'])
    expect(active()).toBe('m1')
  })

  it('may be the default view; the + menu still opens a main tab', () => {
    const home = { ...app, tabViews: [{ id: 'home', title: 'Home', route: '', tab: { key: 'home' } }] } as HostedApp
    start([tab('m1', { route: 'a' })], 'm1')
    openAppView(A, home, 'main')
    place({ opens: 'tab' })
    openMainTab(A, home)
    expect(tabs().map((t) => [t.key, t.route])).toEqual([[undefined, 'a'], ['home', undefined]])
    openNewAppTab(A, home)
    expect(keys()).toEqual([undefined, 'home', undefined])
  })
})

describe('duplicateAppTab', () => {
  it('a main tab right of the original, in front, at its page, with its colour and none of its marks', () => {
    start([tab('m1', { route: 'b', color: 'blue', attention: true }), tab('m2')], 'm2')
    const id = duplicateAppTab(A, app, tabs()[0])
    expect(tabs().map((t) => t.id)).toEqual(['m1', id, 'm2'])
    expect(tabs()[1]).toEqual({ id, projectId: A, kind: 'app', appId: 'planner', route: 'b', title: 'Planner', color: 'blue' })
    expect(active()).toBe(id)
    useTabsStore.getState().updateTab(A, id, { route: 'c' })
    expect(tabs()[0].route).toBe('b')
  })
  it.each([
    ["an icon's tab", { icon: 'board', title: 'Board' }, { route: 'board', title: 'Board', appTitled: true }],
    ["an icon's tab the app moved", { icon: 'board', title: 'Board', route: 'board/3' }, { route: 'board/3', title: 'Board', appTitled: true }],
    ['a keyed tab', { key: 'k', tabKind: 'output', title: 'Output', route: 'o/1', quiet: true }, { route: 'o/1', title: 'Output', appTitled: true }],
    ['a tab the app titled', { title: 'Sessions', appTitled: true, route: 's' }, { route: 's', title: 'Sessions', appTitled: true }],
    ['a tab the user named', { title: 'Mine', renamed: true, appTitled: true }, { title: 'Mine', renamed: true }]
  ] as const)('%s: no key, no icon, and the title stays', (_what, extra, expected) => {
    const original = tab('o', extra)
    start([original], 'o')
    const id = duplicateAppTab(A, app, original)
    expect(tabs()[1]).toEqual({ id, projectId: A, kind: 'app', appId: 'planner', ...expected })
    expect(appTabRetitles({ [A]: [tabs()[1]] }, [app])).toEqual([])
  })
})
