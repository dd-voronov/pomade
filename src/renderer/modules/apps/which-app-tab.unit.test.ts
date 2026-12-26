import { describe, expect, it } from 'vitest'

import type { AppTab, HostedApp, Tab } from '@shared/types'
import { iconForRoute, lastMainTab, recordedRoute, tabForPage, tabsOfApp, usedLast, type PageTarget } from './which-app-tab'

const app = {
  id: 'planner',
  tabKinds: {},
  tabViews: [
    { id: 'plain', title: 'Plain', route: 'c' },
    { id: 'week', title: 'Week', route: 'week', tab: { key: 'week' } }
  ],
  strip: [
    { id: 'panel', title: 'Planner', action: 'panel', route: 'today', iconUrl: null },
    { id: 'board', title: 'Board', action: 'both', route: 'board', panelRoute: 'needs-you', iconUrl: null },
    { id: 'log', title: 'Log', action: 'tab', route: 'log', iconUrl: null },
    { id: 'log2', title: 'Log 2', action: 'tab', route: 'log', iconUrl: null }
  ]
} as unknown as HostedApp

const t = (id: string, extra: Partial<AppTab> = {}): AppTab => ({ id, projectId: 'p', kind: 'app', appId: 'planner', title: id, ...extra })
const doc = { id: 'doc', projectId: 'p', kind: 'doc', title: 'a.md', path: 'a.md', mode: 'raw', dirty: false } as Tab

describe('iconForRoute', () => {
  it('is the first tab-opening icon whose route matches', () => {
    expect(iconForRoute(app, 'board')).toBe('board')
    expect(iconForRoute(app, 'log')).toBe('log')
  })
  it('never a panel-only icon, never a panelRoute', () => {
    expect(iconForRoute(app, 'today')).toBeUndefined()
    expect(iconForRoute(app, 'needs-you')).toBeUndefined()
  })
  it('none for other routes, "" included when no icon declares it', () => {
    expect(iconForRoute(app, 'planner/today')).toBeUndefined()
    expect(iconForRoute(app, '')).toBeUndefined()
  })
})

describe('recordedRoute', () => {
  it("T-269 — the tab's recorded route, else its icon's, else the default view", () => {
    expect(recordedRoute(app, { icon: 'board', route: 'board/card/3' })).toBe('board/card/3')
    expect(recordedRoute(app, { icon: 'board', route: '' })).toBe('')
    expect(recordedRoute(app, { icon: 'board' })).toBe('board')
    expect(recordedRoute(app, { route: 'card/1' })).toBe('card/1')
    expect(recordedRoute(app, {})).toBe('')
    expect(recordedRoute(app, { icon: 'gone' })).toBe('')
  })
})

describe('tabsOfApp', () => {
  it('is every tab of the app, main, icon and keyed, and none of another', () => {
    const tabs = [t('a'), doc, t('b', { icon: 'board' }), t('x', { appId: 'runner' }), t('c', { key: 'k' })]
    expect(tabsOfApp(tabs, 'planner').map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(tabsOfApp([doc], 'planner')).toEqual([])
  })
})

describe('usedLast', () => {
  const [a, b, c] = [t('a'), t('b'), t('c')]
  it.each([
    ['the active one, over the stack', 'a', ['b', 'c'], 'a'],
    ['the latest in the stack when another tab is active', 'doc', ['c', 'a', 'b', 'doc'], 'b'],
    ['ids of closed tabs are passed over', 'doc', ['c', 'gone', 'doc'], 'c'],
    ['nothing known (a restart): the active one', 'b', [], 'b'],
    ['nothing known and another tab active: the last in the strip', 'doc', [], 'c'],
    ['no active tab at all', undefined, [], 'c']
  ] as const)('%s', (_what, activeId, history, expected) => {
    expect(usedLast([a, b, c], { activeId, history })?.id).toBe(expected)
  })
  it('none of none', () => expect(usedLast([], { activeId: 'a', history: ['a'] })).toBeUndefined())
})

describe('lastMainTab', () => {
  it("passes over icon tabs, keyed tabs and other apps' tabs", () => {
    const tabs = [t('m1'), t('m2'), t('icon', { icon: 'board' }), t('keyed', { key: 'k' }), t('x', { appId: 'runner' })]
    expect(lastMainTab('planner', { tabs, activeId: 'keyed', history: ['m2', 'm1', 'icon', 'x', 'keyed'] })?.id).toBe('m1')
    expect(lastMainTab('planner', { tabs: tabs.slice(2), activeId: 'keyed', history: [] })).toBeUndefined()
  })
})

describe('tabForPage', () => {
  const m1 = t('m1', { route: 'a' })
  const m2 = t('m2', { route: 'b' })
  const keyed = t('keyed', { key: 'k', route: 'a' })
  const bare = t('bare', { key: 'k2' })
  const board = t('board', { icon: 'board' })
  const moved = t('moved', { icon: 'board', route: 'board/card/3' })
  const other = t('other', { appId: 'runner', route: 'c' })
  type Case = [what: string, tabs: AppTab[], activeId: string | undefined, history: string[], page: PageTarget, expected: string | null]
  const cases: Case[] = [
    // 1 — a tab that shows the page
    ['a main tab at the page comes in front, the active one stays', [m1, m2], 'm1', ['m2', 'm1'], { route: 'b' }, 'm2'],
    ['a keyed tab at the page counts', [keyed, m2], 'm2', ['keyed', 'm2'], { route: 'a' }, 'keyed'],
    ["an icon's tab counts at its icon's route", [m1, board], 'm1', [], { route: 'board' }, 'board'],
    ["an icon's tab counts where the app moved it", [m1, moved], 'm1', [], { route: 'board/card/3' }, 'moved'],
    ['a tab without a route shows the default view', [m1, bare], 'm1', [], { route: '' }, 'bare'],
    ['several at the page: the one used last', [m1, keyed, m2], 'm2', ['m1', 'keyed', 'm2'], { route: 'a' }, 'keyed'],
    ['several at the page, nothing known: the last in the strip', [m1, keyed, m2], 'm2', [], { route: 'a' }, 'keyed'],
    ['a tab at the page wins over the calling tab', [m1, m2], 'm1', [], { route: 'b', callerTabId: 'm1' }, 'm2'],
    ["a tab at an icon's page wins over the icon's tab the app moved", [t('m3', { route: 'board' }), moved], 'moved', [], { route: 'board', icon: 'board' }, 'm3'],
    // the page of an icon with a tab of its own
    ["an icon's page takes the icon's tab back", [m1, moved], 'm1', [], { route: 'board', icon: 'board' }, 'moved →'],
    ["an icon's page with no tab of the icon: a new one, no main tab is taken", [m1], 'm1', [], { route: 'board', icon: 'board', callerTabId: 'm1' }, null],
    // the page of a view with a tab of its own
    ["a view's own tab, and no main tab is taken", [m1], 'm1', [], { route: 'week', callerTabId: 'm1' }, 'own week'],
    ["the own tab before the icon's", [m1, moved], 'm1', [], { route: 'week', icon: 'board' }, 'own week'],
    ['a tab at the page wins over the own tab', [t('m3', { route: 'week' }), t('w', { key: 'week', route: 'week/2' })], 'w', [], { route: 'week' }, 'm3'],
    // 2 — the main tab used last
    ['no tab at the page: the main tab used last', [m1, m2], 'doc', ['m2', 'm1', 'doc'], { route: 'c' }, 'm1 →'],
    ['the active main tab', [m1, m2], 'm2', [], { route: 'c' }, 'm2 →'],
    ['nothing known: the last main tab in the strip', [m1, m2, keyed], 'keyed', [], { route: 'c' }, 'm2 →'],
    ['the calling main tab over the one used last', [m1, m2], 'm2', ['m1', 'm2'], { route: 'c', callerTabId: 'm1' }, 'm1 →'],
    ['a calling keyed tab is not taken', [m1, keyed], 'keyed', [], { route: 'c', callerTabId: 'keyed' }, 'm1 →'],
    ["a calling icon's tab is not taken", [m1, moved], 'moved', [], { route: 'c', callerTabId: 'moved' }, 'm1 →'],
    ['a calling tab of another app or project is not taken', [m1, m2, other], 'm1', [], { route: 'd', callerTabId: 'other' }, 'm1 →'],
    // 3 — none
    ['no tab of the app', [other], 'other', ['other'], { route: 'c' }, null],
    ["only keyed and icon tabs, elsewhere", [keyed, moved], 'keyed', [], { route: 'c' }, null]
  ]
  it.each(cases)('%s', (_what, tabs, activeId, history, page, expected) => {
    const target = tabForPage(app, page, { tabs: [doc, ...tabs], activeId, history })
    expect(target && ('own' in target ? `own ${target.own.key}` : `${target.tab.id}${target.navigate ? ' →' : ''}`)).toBe(expected)
  })
  it('`shows` replaces the equal route', () => {
    const open = { tabs: [m1, m2], activeId: 'm1', history: [] }
    expect(tabForPage(app, { route: 'z', shows: (x) => x.id === 'm2' }, open)).toEqual({ tab: m2, navigate: false })
    expect(tabForPage(app, { route: 'b', shows: () => false }, open)).toEqual({ tab: m1, navigate: true })
  })
})
