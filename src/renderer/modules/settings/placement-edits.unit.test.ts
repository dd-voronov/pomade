import { describe, expect, it } from 'vitest'

import { WORKSPACE_PROJECT_ID, type AppPlacement, type Group, type HostedApp, type Project } from '@shared/types'
import {
  coveringGroup,
  disableMessage,
  groupPath,
  iconExceptions,
  manifestOpens,
  opensChoices,
  placeGroups,
  shownOpens,
  shownTabView,
  tabViewChoices,
  withException,
  withIconDefault,
  withInPlusMenu,
  withWorkspaceRow,
  withOpens,
  withTabView,
  type PlaceTree
} from './placement-edits'

const group = (id: string, order: number, parentId?: string): Group => ({ id, name: id.toUpperCase(), order, parentId })
const project = (id: string, order: number, groupId?: string): Project => ({ id, name: id, rootPath: id, groupId, visibleAgents: [], order })

const tree: PlaceTree = {
  groups: [group('games', 2), group('work', 0), group('client', 0, 'work')],
  projects: [project('site', 1, 'work'), project('quiz', 0, 'games'), project('shop', 0, 'client'), project('loose', 0), project('api', 0, 'work')],
  ungroupedOrder: 1
}

const app = (id: string, actions: ('panel' | 'tab' | 'both')[], extra: Partial<HostedApp> = {}): HostedApp =>
  ({
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
    strip: actions.map((action, i) => ({ id: `i${i}`, title: id, action, route: `r${i}`, iconUrl: null, iconTint: false })),
    tabViews: [
      { id: 'list', title: 'List', route: 'list' },
      { id: 'first', title: 'First', route: 'r0' }
    ],
    calls: [],
    disabled: false,
    ...extra
  }) as unknown as HostedApp

describe('exceptions', () => {
  it('are the opposite of the default, and the last one removed leaves nothing stored', () => {
    const one = withException(undefined, { kind: 'project', id: 'shop' }, true, tree)
    expect(one).toEqual({ icon: { projects: { shop: 'hidden' } } })
    expect(withException(one, { kind: 'project', id: 'shop' }, false, tree)).toBeUndefined()
    const hidden: AppPlacement = { icon: { default: 'hidden' } }
    expect(withException(hidden, { kind: 'group', id: 'work' }, true, tree)).toEqual({
      icon: { default: 'hidden', groups: { work: 'shown' } }
    })
  })

  it('show in the order of the Projects panel, Workspace first', () => {
    const p: AppPlacement = {
      icon: { groups: { games: 'hidden', client: 'hidden' }, projects: { loose: 'hidden', api: 'hidden', [WORKSPACE_PROJECT_ID]: 'hidden' } }
    }
    expect(iconExceptions(p, tree).map((x) => x.id)).toEqual([WORKSPACE_PROJECT_ID, 'api', 'client', 'loose', 'games'])
  })

  it('of a deleted group or project are not shown, and go at the next edit', () => {
    const p: AppPlacement = { icon: { groups: { gone: 'hidden', work: 'hidden' }, projects: { lost: 'hidden' } } }
    expect(iconExceptions(p, tree)).toEqual([{ kind: 'group', id: 'work' }])
    expect(withException(p, { kind: 'project', id: 'quiz' }, true, tree)).toEqual({
      icon: { groups: { work: 'hidden' }, projects: { quiz: 'hidden' } }
    })
  })

  it('that still differ from a new default stay, the rest go', () => {
    const p: AppPlacement = { icon: { groups: { work: 'hidden' }, projects: { shop: 'shown' } }, inPlusMenu: false }
    expect(withIconDefault(p, 'hidden', tree)).toEqual({ icon: { default: 'hidden', projects: { shop: 'shown' } }, inPlusMenu: false })
    expect(withIconDefault({ icon: { default: 'hidden', projects: { shop: 'shown' } } }, 'shown', tree)).toBeUndefined()
  })
})

describe('what an icon opens', () => {
  it('offers a panel only when the manifest gives an icon one', () => {
    expect(opensChoices(app('a', ['both']))).toEqual(['panel', 'tab', 'both'])
    expect(opensChoices(app('a', ['tab', 'tab']))).toEqual(['tab'])
    expect(shownOpens({ opens: 'both' }, app('a', ['tab']))).toBe('tab')
  })

  it('is the manifest’s until chosen; icons that differ have no one answer', () => {
    expect(shownOpens(undefined, app('a', ['both']))).toBe('both')
    expect(manifestOpens(app('a', ['panel', 'tab']))).toBeNull()
    expect(shownOpens({ opens: 'panel' }, app('a', ['panel', 'tab']))).toBe('panel')
  })

  it('keeps the tab view on screen when the choice changes', () => {
    const a = app('a', ['both'])
    expect(shownTabView(undefined, a)).toBe('first')
    expect(withOpens(undefined, a, 'tab')).toEqual({ opens: 'tab', tabView: 'first' })
    expect(withOpens({ opens: 'both', tabView: 'list' }, a, 'panel')).toEqual({ opens: 'panel', tabView: 'list' })
  })

  it('stores nothing for the panel of a panel app or for "Set by the app"', () => {
    expect(withOpens({ opens: 'tab' }, app('a', ['panel']), 'panel')).toBeUndefined()
    expect(withOpens({ opens: 'tab', tabView: 'list', inPlusMenu: false }, app('a', ['panel', 'tab']), null)).toEqual({ inPlusMenu: false })
  })

  it('a tab view is stored beside an explicit choice; the main tab is no view; an unknown one reads as the main tab', () => {
    const a = app('a', ['both'])
    expect(withTabView(undefined, a, 'list')).toEqual({ opens: 'both', tabView: 'list' })
    expect(withTabView({ opens: 'both', tabView: 'list' }, a, undefined)).toEqual({ opens: 'both' })
    expect(shownTabView({ opens: 'tab', tabView: 'old' }, a)).toBeUndefined()
  })
})

describe('the tab views offered', () => {
  const withViews = (...routes: string[]): HostedApp =>
    app('a', ['both'], { tabViews: routes.map((route) => ({ id: `v-${route || 'default'}`, title: route || 'Sessions', route })) })

  it('start with Main tab, unless the app names its default view, which stands where the app put it', () => {
    expect(tabViewChoices(withViews('roster', 'numbers'))).toEqual([
      { id: undefined, title: 'Main tab' },
      { id: 'v-roster', title: 'roster' },
      { id: 'v-numbers', title: 'numbers' }
    ])
    expect(tabViewChoices(withViews('roster', '', 'numbers')).map((v) => v.title)).toEqual(['roster', 'Sessions', 'numbers'])
  })

  it('are none without a view other than the default', () => {
    expect(tabViewChoices(withViews())).toEqual([])
    expect(tabViewChoices(withViews(''))).toEqual([])
  })

  it('the default view reads as no view, by whichever name', () => {
    expect(tabViewChoices(withViews('', 'roster'))[0]).toEqual({ id: undefined, title: 'Sessions' })
    expect(shownTabView({ opens: 'tab', tabView: 'v-default' }, withViews('', 'roster'))).toBeUndefined()
    expect(withTabView({ opens: 'tab', tabView: 'v-roster' }, withViews('', 'roster'), undefined)).toEqual({ opens: 'tab' })
  })
})

it('T-449 — a hidden row under Workspace is kept by every other edit; shown again it leaves no key', () => {
  const hidden = withWorkspaceRow({ opens: 'tab' }, 'hidden')
  expect(hidden).toEqual({ opens: 'tab', workspaceRow: 'hidden' })
  expect(withInPlusMenu(hidden, false)).toEqual({ opens: 'tab', inPlusMenu: false, workspaceRow: 'hidden' })
  expect(withWorkspaceRow(hidden, 'shown')).toEqual({ opens: 'tab' })
  expect(withWorkspaceRow({ workspaceRow: 'hidden' }, 'shown')).toBeUndefined()
})

it('the + menu is stored only when it leaves the app out', () => {
  expect(withInPlusMenu(undefined, false)).toEqual({ inPlusMenu: false })
  expect(withInPlusMenu({ inPlusMenu: false }, true)).toBeUndefined()
})

describe('the places', () => {
  it('are Workspace, then the tree in the panel’s order, with No group in its place', () => {
    const rows = placeGroups(tree).map((r) => (r.kind === 'group' ? `${r.depth} ${r.group.id}` : r.kind))
    expect(rows).toEqual(['workspace', '0 work', '1 client', 'ungrouped', '0 games'])
    const grouped = { ...tree, projects: tree.projects.filter((p) => p.groupId) }
    expect(placeGroups(grouped).some((r) => r.kind === 'ungrouped')).toBe(false)
  })

  it('a group is covered by an exception of its own or of a group around it', () => {
    expect(coveringGroup([{ kind: 'group', id: 'work' }], tree, 'client')).toBe('work')
    expect(coveringGroup([{ kind: 'project', id: 'shop' }], tree, 'client')).toBeUndefined()
    expect(groupPath(tree, 'client')).toEqual(['WORK', 'CLIENT'])
  })
})

describe('disableMessage', () => {
  const agents = app('agents', ['panel'])
  const caller = (id: string, disabled = false): HostedApp => app(id, [], { calls: ['agents'], disabled })
  const base = 
    'Agents stops now, also in the background. What it runs itself ends: its jobs, its services and the agents in its own sessions. Its data is kept.'
  it('names the enabled apps that call the app', () => {
    expect(disableMessage(agents, [agents, app('board', [])])).toBe(base)
    expect(disableMessage(agents, [agents, caller('crew')])).toBe(`${base} Crew uses Agents and may work less well without it.`)
    expect(disableMessage(agents, [agents, caller('board'), caller('runner'), caller('crew'), caller('old', true)])).toBe(
      `${base} Board, Runner and Crew use Agents and may work less well without it.`
    )
  })
})
