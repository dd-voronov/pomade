import { beforeEach, describe, expect, it } from 'vitest'

import type { Group, HostedApp } from '@shared/types'
import { groupRowTarget, useMarksStore, withMark, type Marks } from '../../stores/marks-store'
import { useScreenStore } from '../../stores/screen-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import {
  groupRowApps,
  groupRowCounts,
  groupRowScreenId,
  groupRowShownFor,
  groupRowToggleLabel,
  openGroupRow,
  setGroupRowCount,
  takesGroupRows,
  withoutStaleGroupRows,
  type GroupRowApp
} from './group-rows'

function app(id: string, extra: Partial<HostedApp> = {}): HostedApp {
  return {
    id,
    name: id,
    version: '0.1.0',
    source: 'dev-link',
    location: '/x',
    entryUrl: `pomade-app://${id}/index.html`,
    iconUrl: null,
    iconTint: false,
    revision: 0,
    unavailable: null,
    strip: [],
    tabViews: [],
    quickActions: [],
    tabKinds: {},
    screens: { 'first-mate': { title: 'First mate' } },
    groupRow: { title: 'First mate', screen: 'first-mate', iconUrl: null, iconTint: false },
    workspaceRow: null,
    launchPanel: null,
    shortcuts: [],
    shortcutConflicts: [],
    backend: null,
    disabled: false,
    calls: [],
    ...extra
  }
}

const top: Group = { id: 'top', name: 'Pomade', order: 0 }
const other: Group = { id: '_other', name: 'Job search', order: 1 }
const sub: Group = { id: 'sub', name: 'Tools', parentId: 'top', order: 0 }

describe('group rows', () => {
  beforeEach(() => {
    useMarksStore.setState({ marks: {} })
    useWorkspaceStore.setState({ groups: [top, other, sub] })
    useScreenStore.setState({ frames: [], shown: null })
  })

  it('come from the available apps that declare one', () => {
    const crew = app('crew')
    const rows = groupRowApps([crew, app('plain', { groupRow: null }), app('gone', { unavailable: 'down' }), app('nourl', { entryUrl: null })])
    expect(rows.map((a) => a.id)).toEqual(['crew'])
    expect(rows[0]).toBe(crew)
  })

  it('only a top-level group takes them', () => {
    expect([top, other, sub].map(takesGroupRows)).toEqual([true, true, false])
  })

  it('setGroupRowCount marks the row from the app; 0 clears it; a sub-group or no group is refused', () => {
    expect(setGroupRowCount('crew', 'top', 3)).toEqual({ ok: true, value: {} })
    expect(useMarksStore.getState().marks).toEqual({ [groupRowTarget('top', 'crew')]: { 'app:crew': { count: 3, urgent: true } } })
    expect(setGroupRowCount('crew', 'sub', 1)).toMatchObject({ ok: false, error: { code: 'invalid-params' } })
    expect(setGroupRowCount('crew', 'gone', 1)).toMatchObject({ ok: false, error: { code: 'not-found' } })
    expect(setGroupRowCount('crew', 'top', 0)).toEqual({ ok: true, value: {} })
    expect(useMarksStore.getState().marks).toEqual({})
  })

  it('groupRowCounts: per top-level group, per app; nothing for none', () => {
    const apps = groupRowApps([app('crew'), app('mates')])
    let marks: Marks = {}
    marks = withMark(marks, groupRowTarget('top', 'crew'), 'app:crew', { count: 2, urgent: true })
    marks = withMark(marks, groupRowTarget('top', 'mates'), 'app:mates', { count: 1, urgent: true })
    marks = withMark(marks, groupRowTarget('sub', 'crew'), 'app:crew', { count: 9, urgent: true })
    marks = withMark(marks, groupRowTarget('top', 'gone'), 'app:gone', { count: 4, urgent: true })
    expect(groupRowCounts(marks, [top, other, sub], apps)).toEqual({ top: { crew: 2, mates: 1 } })
  })

  it('withoutStaleGroupRows drops the numbers of groups that take no row any more, and nothing else', () => {
    let marks: Marks = {}
    marks = withMark(marks, groupRowTarget('top', 'crew'), 'app:crew', { count: 2, urgent: true })
    marks = withMark(marks, groupRowTarget('_other', 'crew'), 'app:crew', { count: 1, urgent: true })
    marks = withMark(marks, 'row:project:p1', 'app:crew', { count: 1, urgent: true })
    expect(withoutStaleGroupRows(marks, [top, other])).toBe(marks)
    const moved = withoutStaleGroupRows(marks, [top, { ...other, parentId: 'top' }])
    expect(Object.keys(moved).sort()).toEqual(['row:group-app:top/crew', 'row:project:p1'])
  })

  it('a click opens the app screen keyed by the group, and the row knows it is in front', () => {
    const [crew] = groupRowApps([app('crew')]) as [GroupRowApp]
    openGroupRow(crew, '_other')
    expect(useScreenStore.getState().shown).toBe('crew/first-mate/_other')
    expect(groupRowScreenId(crew, '_other')).toBe('crew/first-mate/_other')
    expect(useScreenStore.getState().frames).toEqual([{ id: 'crew/first-mate/_other', appId: 'crew', screen: 'first-mate', key: '_other', route: '' }])
  })

  it('a screen belongs to a shown row when its key is a top-level group that does not hide it', () => {
    const crew = app('crew')
    expect(groupRowShownFor(crew, 'first-mate', 'top')).toBe(true)
    expect(groupRowShownFor(crew, 'board', 'top')).toBe(false)
    expect(groupRowShownFor(crew, 'first-mate', 'sub')).toBe(false)
    expect(groupRowShownFor(crew, 'first-mate', 'card:7')).toBe(false)
    expect(groupRowShownFor(app('plain', { groupRow: null }), 'first-mate', 'top')).toBe(false)
    useWorkspaceStore.setState({ groups: [{ ...top, hiddenAppRows: ['crew'] }] })
    expect(groupRowShownFor(crew, 'first-mate', 'top')).toBe(false)
  })

  it('the menu label names what a click does, the title lowered but for its acronyms', () => {
    expect(groupRowToggleLabel('First mate', false)).toBe('Hide first mate')
    expect(groupRowToggleLabel('First mate', true)).toBe('Show first mate')
    expect(groupRowToggleLabel('Group Leader', false)).toBe('Hide group leader')
    expect(groupRowToggleLabel('Nightly CI Runs', true)).toBe('Show nightly CI runs')
    expect(groupRowToggleLabel('CI runs', false)).toBe('Hide CI runs')
    expect(groupRowToggleLabel('X', true)).toBe('Show X')
  })
})
