import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_APP_SETTINGS, type AppSettings } from '@shared/types'

/** Main's side: it applies the patches in order; the test hands out each answer when it likes. */
let onDisk: AppSettings
let answers: (() => void)[]
const answer = (settings: AppSettings): Promise<AppSettings> =>
  new Promise((done) => {
    answers.push(() => done(settings))
  })
vi.stubGlobal('window', {
  pomade: {
    app: {
      getSettings: () => answer(onDisk),
      setSettings: (patch: Partial<AppSettings>) => answer((onDisk = { ...onDisk, ...patch }))
    }
  }
})
const { useAppSettingsStore } = await import('./app-settings-store')
const { useSidePanelStore } = await import('./side-panel-store')

const settings = () => useAppSettingsStore.getState()

beforeEach(() => {
  onDisk = { ...DEFAULT_APP_SETTINGS }
  answers = []
  useAppSettingsStore.setState({ ...DEFAULT_APP_SETTINGS, hydrated: true })
})

describe('overlapping saves', () => {
  it("an earlier save's answer never puts back what was set after it", async () => {
    const first = settings().setAppPlacement('planner', { opens: 'tab' })
    const second = settings().setAppPlacement('board', { inPlusMenu: false })
    const third = settings().setFileTreeCollapsed(true)
    answers[0]()
    await first
    expect(settings().appPlacement).toEqual({ planner: { opens: 'tab' }, board: { inPlusMenu: false } })
    expect(settings().layout.fileTreeCollapsed).toBe(true)
    answers[1]()
    answers[2]()
    await Promise.all([second, third])
    expect(settings().appPlacement).toEqual(onDisk.appPlacement)
  })

  it("a save's answer that arrives after the next workspace's settings were asked for is dropped", async () => {
    const save = settings().setSharedSidePanel('git')
    onDisk = { ...DEFAULT_APP_SETTINGS }
    const hydrate = settings().hydrate()
    answers[1]()
    await hydrate
    answers[0]()
    await save
    expect(settings().sharedSidePanel).toBeUndefined()
  })
})

describe('setAppPlacement', () => {
  it("replaces the app's entry; an empty one removes it", () => {
    void settings().setAppPlacement('planner', { opens: 'tab', inPlusMenu: false })
    void settings().setAppPlacement('planner', { opens: 'both' })
    expect(settings().appPlacement).toEqual({ planner: { opens: 'both' } })
    void settings().setAppPlacement('planner', {})
    expect(settings().appPlacement).toEqual({})
  })
})

describe('one side panel for all projects', () => {
  it("select changes the shared panel and leaves the project's own choice", () => {
    useSidePanelStore.setState({ selectedByProject: { alpha: 'git' }, hydratedProjects: { alpha: true } })
    void settings().setSidePanelAcrossProjects('same', 'git')
    expect(settings().sharedSidePanel).toBe('git')
    useSidePanelStore.getState().select('alpha', 'notices')
    expect(settings().sharedSidePanel).toBe('notices')
    expect(useSidePanelStore.getState().selectedByProject).toEqual({ alpha: 'git' })
    void settings().setSidePanelAcrossProjects('per-project', 'notices')
    expect(settings()).toMatchObject({ sidePanelAcrossProjects: 'per-project' })
  })
})
