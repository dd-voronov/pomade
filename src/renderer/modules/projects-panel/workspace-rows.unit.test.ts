import { beforeEach, describe, expect, it } from 'vitest'

import type { HostedApp } from '@shared/types'
import { useMarksStore, workspaceRowTarget } from '../../stores/marks-store'
import { useScreenStore } from '../../stores/screen-store'
import {
  openWorkspaceRow,
  setWorkspaceRowCount,
  workspaceRowApps,
  workspaceRowChanges,
  workspaceRowHidden,
  workspaceRowLabel,
  workspaceRowToggleLabel,
  type WorkspaceRowApp
} from './workspace-rows'

const app = (id: string, extra: Partial<HostedApp> = {}): WorkspaceRowApp =>
  ({
    id,
    name: id,
    entryUrl: `pomade-app://${id}/index.html`,
    unavailable: null,
    workspaceRow: { title: 'First Mate', screen: 'mate', iconUrl: null, iconTint: false },
    ...extra
  }) as WorkspaceRowApp

const crew = app('crew')

describe('workspace rows', () => {
  beforeEach(() => {
    useMarksStore.setState({ marks: {} })
    useScreenStore.setState({ frames: [], shown: null })
  })

  it('come from the available apps that declare one, in their order', () => {
    const rows = workspaceRowApps([
      app('board'),
      crew,
      app('plain', { workspaceRow: null }),
      app('gone', { unavailable: 'down' }),
      app('nourl', { entryUrl: null })
    ])
    expect(rows.map((a) => a.id)).toEqual(['board', 'crew'])
  })

  it('setCount puts a red number on the row, cleared by 0 and with the badges of the app', () => {
    const target = workspaceRowTarget('crew')
    setWorkspaceRowCount('crew', 3)
    expect(useMarksStore.getState().marks[target]).toEqual({ 'app:crew': { count: 3, urgent: true } })
    setWorkspaceRowCount('crew', 0)
    expect(useMarksStore.getState().marks[target]).toBeUndefined()
    setWorkspaceRowCount('crew', 2)
    useMarksStore.getState().clearSource('app:crew')
    expect(useMarksStore.getState().marks[target]).toBeUndefined()
  })

  it('a hidden row is a part of the placement of the app; only the rows that changed are told', () => {
    const hidden = { crew: { workspaceRow: 'hidden' as const } }
    expect(workspaceRowHidden({}, 'crew')).toBe(false)
    expect(workspaceRowHidden({ crew: { opens: 'tab' } }, 'crew')).toBe(false)
    expect(workspaceRowHidden(hidden, 'crew')).toBe(true)
    const apps = [app('board'), crew]
    expect(workspaceRowChanges({}, hidden, apps)).toEqual([{ appId: 'crew', hidden: true }])
    expect(workspaceRowChanges(hidden, { crew: { opens: 'tab' } }, apps)).toEqual([{ appId: 'crew', hidden: false }])
    expect(workspaceRowChanges(hidden, { ...hidden, board: { opens: 'tab' } }, apps)).toEqual([])
    expect(workspaceRowChanges({}, hidden, [app('board')])).toEqual([])
  })

  it('a click opens the screen without a key', () => {
    openWorkspaceRow(crew)
    expect(useScreenStore.getState().frames).toEqual([{ id: 'crew/mate/', appId: 'crew', screen: 'mate', route: '' }])
    expect(useScreenStore.getState().shown).toBe('crew/mate/')
  })

  it('is named by its title and number; the menu keeps the title as the app wrote it', () => {
    expect(workspaceRowLabel({ app: crew, count: 0, hidden: false })).toBe('First Mate')
    expect(workspaceRowLabel({ app: crew, count: 2, hidden: false })).toBe('First Mate, 2 awaiting attention')
    expect(workspaceRowToggleLabel({ app: crew, count: 0, hidden: false })).toBe('Hide First Mate completely')
    expect(workspaceRowToggleLabel({ app: crew, count: 0, hidden: true })).toBe('Show First Mate')
  })
})
