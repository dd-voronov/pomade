import { describe, expect, it } from 'vitest'

import { DEFAULT_APP_SETTINGS, DEFAULT_LAYOUT_SETTINGS, type AppSettings } from '@shared/types'
import {
  filesTouchedBy,
  mergeAppSettings,
  buildFlavor,
  preferencesOf,
  readAppSettings,
  viewStateOf
} from './app-settings-files'

const OLD: Partial<AppSettings> & Record<string, unknown> = {
  markdownDefaultMode: 'raw',
  terminalAutoCopy: false,
  mutedNoticeSources: ['pomade-git'],
  editorHeaderShowPath: true,
  docHistoryFolded: ['local'],
  compareChangesOnly: true,
  layout: { projectsPanelWidth: 300, fileTreeWidth: 280, projectsPanelCollapsed: true, fileTreeCollapsed: false }
}

describe('preferences and view state', () => {
  it('split every key into exactly one file', () => {
    const s = mergeAppSettings(OLD)
    const prefs = preferencesOf(s) as Record<string, unknown>
    const view = viewStateOf(s) as Record<string, unknown>
    expect(Object.keys(view).sort()).toEqual([
      'compareChangesOnly',
      'docHistoryFolded',
      'editorHeaderShowPath',
      'layout',
      'sharedSidePanel',
      'theme',
      'themeBackgrounds',
      'themeRotation'
    ])
    for (const k of Object.keys(view)) expect(prefs).not.toHaveProperty(k)
    expect({ ...prefs, ...view }).toEqual(s)
  })

  it('read back: each file contributes only its own keys; unknown keys dropped; gaps defaulted', () => {
    const s = readAppSettings(
      { markdownDefaultMode: 'raw', layout: { fileTreeWidth: 999 }, compareChangesOnly: true, bogus: 1 },
      { layout: { projectsPanelWidth: 300 }, terminalAutoCopy: false, docHistoryFolded: ['local'] }
    )
    expect(s.markdownDefaultMode).toBe('raw')
    expect(s.terminalAutoCopy).toBe(true)
    expect(s.compareChangesOnly).toBe(false)
    expect(s.docHistoryFolded).toEqual(['local'])
    expect(s.layout).toEqual({ ...DEFAULT_LAYOUT_SETTINGS, projectsPanelWidth: 300 })
    expect(s).not.toHaveProperty('bogus')
  })

  it('a settings file that still carries the dropped projectSwitchToast key loads, the key ignored', () => {
    const s = readAppSettings({ projectSwitchToast: false, terminalAutoCopy: false }, { projectSwitchToast: true })
    expect(s.terminalAutoCopy).toBe(false)
    expect(s).not.toHaveProperty('projectSwitchToast')
    expect(preferencesOf(s)).not.toHaveProperty('projectSwitchToast')
    expect(mergeAppSettings({ projectSwitchToast: false })).toEqual(DEFAULT_APP_SETTINGS)
  })

  it('missing or unreadable files read as the defaults', () => {
    expect(readAppSettings(null, null)).toEqual(DEFAULT_APP_SETTINGS)
    expect(readAppSettings('garbage', [1, 2])).toEqual(DEFAULT_APP_SETTINGS)
  })

  it('T-429 — the shared side panel is view state, absent by default; the rest are preferences', () => {
    const s = readAppSettings(
      { sidePanelAcrossProjects: 'same', sharedSidePanel: 'files', appPlacement: { planner: { opens: 'tab' } } },
      { sharedSidePanel: 'git', appPlacement: {} }
    )
    expect(s).toMatchObject({ sidePanelAcrossProjects: 'same', sharedSidePanel: 'git', appPlacement: { planner: { opens: 'tab' } } })
    expect(readAppSettings({}, {}).sharedSidePanel).toBeUndefined()
    expect(filesTouchedBy({ sharedSidePanel: 'git' })).toEqual({ preferences: false, viewState: true })
    expect(filesTouchedBy({ appPlacement: {} })).toEqual({ preferences: true, viewState: false })
  })

  it.each([null, [], 'x'])('T-429 — an appPlacement that is no object (%j) reads as none', (appPlacement) => {
    expect(readAppSettings({ appPlacement }, {}).appPlacement).toEqual({})
  })

  it("the theme is this Mac's: view state, Diamond light by default and for an id no theme has", () => {
    expect(readAppSettings({}, {}).theme).toBe('diamond-light')
    expect(readAppSettings({ theme: 'espresso' }, { theme: 'neon-club' }).theme).toBe('neon-club')
    expect(readAppSettings({}, { theme: 'midnight' }).theme).toBe('diamond-light')
    expect(filesTouchedBy({ theme: 'paper' })).toEqual({ preferences: false, viewState: true })
  })

  it("the themes' turns are this Mac's too, and a broken entry reads as the default", () => {
    const themeRotation = { ...DEFAULT_APP_SETTINGS.themeRotation, on: true, since: '2026-03-10' }
    expect(readAppSettings({ themeRotation }, {}).themeRotation).toEqual(DEFAULT_APP_SETTINGS.themeRotation)
    expect(readAppSettings({}, { themeRotation }).themeRotation).toEqual(themeRotation)
    expect(readAppSettings({}, { themeRotation: 'daily' }).themeRotation).toEqual(DEFAULT_APP_SETTINGS.themeRotation)
    expect(filesTouchedBy({ themeRotation })).toEqual({ preferences: false, viewState: true })
  })

  it('a patch touches only the file its keys live in', () => {
    expect(filesTouchedBy({ layout: DEFAULT_LAYOUT_SETTINGS })).toEqual({ preferences: false, viewState: true })
    expect(filesTouchedBy({ terminalAutoCopy: false })).toEqual({ preferences: true, viewState: false })
    expect(filesTouchedBy({ terminalAutoCopy: false, compareChangesOnly: true })).toEqual({ preferences: true, viewState: true })
    expect(filesTouchedBy({})).toEqual({ preferences: false, viewState: false })
  })

  it('a partial layout patch keeps sibling fields', () => {
    const s = mergeAppSettings(OLD, { layout: { fileTreeCollapsed: true } as AppSettings['layout'] })
    expect(s.layout).toEqual({ ...OLD.layout, fileTreeCollapsed: true })
  })
})

describe('buildFlavor', () => {
  it('packaged is stable, unpackaged dev; the test override applies only under test', () => {
    expect(buildFlavor({}, true)).toBe('stable')
    expect(buildFlavor({}, false)).toBe('dev')
    expect(buildFlavor({ NODE_ENV: 'test', POMADE_TEST_BUILD_FLAVOR: 'stable' }, false)).toBe('stable')
    expect(buildFlavor({ NODE_ENV: 'test', POMADE_TEST_BUILD_FLAVOR: 'dev' }, true)).toBe('dev')
    expect(buildFlavor({ NODE_ENV: 'test', POMADE_TEST_BUILD_FLAVOR: 'other' }, false)).toBe('dev')
    expect(buildFlavor({ POMADE_TEST_BUILD_FLAVOR: 'stable' }, false)).toBe('dev')
  })
})
