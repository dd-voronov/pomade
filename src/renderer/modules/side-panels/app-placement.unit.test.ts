import { describe, expect, it } from 'vitest'

import { WORKSPACE_PROJECT_ID, type AppPlacement, type Group, type Project } from '@shared/types'
import { groupsOf, iconAction, iconShown, opensMainTab, tabViewRoute } from './app-placement'

const groups: Group[] = [
  { id: 'work', name: 'Work', order: 0 },
  { id: 'clients', name: 'Clients', parentId: 'work', order: 0 },
  { id: 'acme', name: 'Acme', parentId: 'clients', order: 0 },
  { id: 'home', name: 'Home', order: 1 }
]
const project = (id: string, groupId?: string): Project => ({ id, name: id, groupId, rootPath: id, visibleAgents: [], order: 0 })
const projects = [project('site', 'acme'), project('garden', 'home'), project('loose'), project('lost', 'deleted')]

describe('groupsOf', () => {
  it.each([
    ['site', ['acme', 'clients', 'work']],
    ['garden', ['home']],
    ['loose', []],
    ['lost', []],
    ['no-such', []],
    [WORKSPACE_PROJECT_ID, []]
  ])('%s is in %j, the nearest first', (id, expected) => {
    expect(groupsOf(id, projects, groups)).toEqual(expected)
  })
})

describe('iconShown', () => {
  const shown = (icon: AppPlacement['icon'], id: string): boolean => iconShown({ icon }, id, groupsOf(id, projects, groups))

  it('is shown without a placement, an icon entry or a default', () => {
    expect(iconShown(undefined, 'site', [])).toBe(true)
    expect(iconShown({}, 'site', [])).toBe(true)
    expect(shown({}, 'site')).toBe(true)
  })

  // Each row adds the next stronger entry, which turns the answer around.
  it.each([
    [{ default: 'hidden' }, false],
    [{ default: 'hidden', groups: { work: 'shown' } }, true],
    [{ default: 'hidden', groups: { work: 'shown', clients: 'hidden' } }, false],
    [{ default: 'hidden', groups: { work: 'shown', clients: 'hidden', acme: 'shown' } }, true],
    [{ default: 'hidden', groups: { work: 'shown', clients: 'hidden', acme: 'shown' }, projects: { site: 'hidden' } }, false],
    [{ default: 'shown', groups: { acme: 'hidden' } }, false],
    [{ groups: { acme: 'hidden' }, projects: { site: 'shown' } }, true],
    [{ groups: { home: 'hidden' }, projects: { garden: 'hidden' } }, true]
  ] satisfies [AppPlacement['icon'], boolean][])('a project in a sub-group: %j → %s', (icon, expected) => {
    expect(shown(icon, 'site')).toBe(expected)
  })

  it.each(['loose', WORKSPACE_PROJECT_ID])('%s takes its own entry and the default only', (id) => {
    const everyGroup = { work: 'hidden', clients: 'hidden', acme: 'hidden', home: 'hidden' } as const
    expect(shown({ groups: everyGroup }, id)).toBe(true)
    expect(shown({ default: 'hidden' }, id)).toBe(false)
    expect(shown({ default: 'hidden', projects: { [id]: 'shown' } }, id)).toBe(true)
    expect(shown({ projects: { [id]: 'hidden' } }, id)).toBe(false)
  })

  it('a value it does not know reads as absent', () => {
    const odd = { default: 'hidden', groups: { acme: 'maybe', clients: 'shown' }, projects: { site: true } }
    expect(shown(odd as unknown as AppPlacement['icon'], 'site')).toBe(true)
  })
})

describe('iconAction', () => {
  it.each([
    ['panel', undefined, 'panel'],
    ['panel', 'panel', 'panel'],
    ['panel', 'tab', 'tab'],
    ['panel', 'both', 'both'],
    ['both', undefined, 'both'],
    ['both', 'panel', 'panel'],
    ['both', 'tab', 'tab'],
    ['both', 'both', 'both'],
    ['tab', undefined, 'tab'],
    ['tab', 'panel', 'tab'],
    ['tab', 'tab', 'tab'],
    ['tab', 'both', 'tab']
  ] as const)('manifest %s, opens %s → %s', (manifest, opens, expected) => {
    expect(iconAction(manifest, opens)).toBe(expected)
  })
  it('a value it does not know leaves the manifest action', () => {
    expect(iconAction('both', 'window' as unknown as 'tab')).toBe('both')
  })
})

describe('opensMainTab', () => {
  it.each([
    [undefined, false],
    [{}, false],
    [{ opens: 'panel' }, false],
    [{ opens: 'tab' }, true],
    [{ opens: 'both' }, true]
  ] as const)('%j → %s', (placement, expected) => {
    expect(opensMainTab(placement)).toBe(expected)
  })
})

describe('tabViewRoute', () => {
  const app = {
    tabViews: [
      { id: 'home', title: 'Home', route: '' },
      { id: 'sessions', title: 'Sessions', route: 'sessions' },
      { id: 'old', title: 'Archive', route: 'sessions/archive' }
    ]
  }
  it.each([
    // not open yet: at the view
    ['sessions', undefined, 'sessions'],
    // inside the view: left where it is
    ['sessions', 'sessions', undefined],
    ['sessions', 'sessions/14', undefined],
    ['sessions', 'sessions?sort=name', undefined],
    ['old', 'sessions/archive/3', undefined],
    // elsewhere: taken to the view
    ['sessions', '', 'sessions'],
    ['sessions', 'sessions-old', 'sessions'],
    ['sessions', 'sessions/archive/3', 'sessions'],
    ['old', 'sessions/14', 'sessions/archive'],
    // the default view under its name is the main tab: as it is, wherever it is
    ['home', undefined, undefined],
    ['home', '', undefined],
    ['home', 'sessions/14', undefined],
    // no view chosen, or one the manifest no longer has: the main tab as it is
    [undefined, 'card/7', undefined],
    [undefined, undefined, undefined],
    ['gone', 'card/7', undefined],
    ['gone', undefined, undefined]
  ])('view %s with the tab at %j → %j', (tabView, current, expected) => {
    expect(tabViewRoute(app, { opens: 'tab', tabView }, current)).toBe(expected)
  })
})
