// Pomade — E-029 side-panel-store (renderer). Which strip icon's panel the side panel shows. Each
// project has its own choice, persisted per project as `ProjectState.sidePanel` through the shared per-project
// persistence (T-157: immediate partial saves, quit flush, workspace-switch reset). The stored
// key is resolved against the live strip at render time (`resolvePanel`), so it is never
// rewritten just because an app is momentarily unavailable.
//
// T-429 — with the setting `sidePanelAcrossProjects` at `same`, every project shows one panel,
// `AppSettings.sharedSidePanel`, and the projects' own choices wait untouched. `select` writes and
// `useChosenPanel` reads whichever holds: nothing else looks at `selectedByProject`.

import { create } from 'zustand'

import type { Id } from '@shared/types'
import { useAppSettingsStore } from './app-settings-store'
import { createProjectStatePersistence } from './project-state-persistence'

interface SidePanelState {
  /** Each project's own choice; absent = Files. Read through `useChosenPanel`. */
  selectedByProject: Record<Id, string | undefined>
  hydratedProjects: Record<Id, boolean>
  hydrateProject: (projectId: Id) => Promise<void>
  /** Show `key`'s panel in the project — in every project while they share one. */
  select: (projectId: Id, key: string) => void
  /** T-156 project teardown. */
  dropProject: (projectId: Id) => void
}

export const useSidePanelStore = create<SidePanelState>((set, get) => {
  const persistence = createProjectStatePersistence({
    isHydrated: (projectId) => get().hydratedProjects[projectId] === true,
    payload: (projectId) => ({ sidePanel: get().selectedByProject[projectId] }),
    hydrate: async (projectId, isCurrent) => {
      const loaded = await window.pomade.state.load(projectId)
      if (!isCurrent()) return
      set((s) => ({
        selectedByProject: { ...s.selectedByProject, [projectId]: loaded?.sidePanel },
        hydratedProjects: { ...s.hydratedProjects, [projectId]: true }
      }))
    },
    reset: () => set({ selectedByProject: {}, hydratedProjects: {} })
  })

  return {
    selectedByProject: {},
    hydratedProjects: {},
    hydrateProject: (projectId) => persistence.hydrateProject(projectId),
    select: (projectId, key) => {
      const settings = useAppSettingsStore.getState()
      if (settings.sidePanelAcrossProjects === 'same') {
        if (settings.sharedSidePanel === key) return
        settings.setSharedSidePanel(key).catch((err: unknown) => {
          console.error('[side-panel] save failed', err)
        })
        return
      }
      if (get().selectedByProject[projectId] === key) return
      set((s) => ({ selectedByProject: { ...s.selectedByProject, [projectId]: key } }))
      persistence.persist(projectId)
    },
    dropProject: (projectId) => {
      set((s) => {
        const selectedByProject = { ...s.selectedByProject }
        const hydratedProjects = { ...s.hydratedProjects }
        delete selectedByProject[projectId]
        delete hydratedProjects[projectId]
        return { selectedByProject, hydratedProjects }
      })
      persistence.dropProject(projectId)
    }
  }
})

/** The strip key of the panel chosen for a project — its own, or the one all projects share; undefined = none
 *  chosen or not loaded yet, which shows Files. */
export function useChosenPanel(projectId: Id): string | undefined {
  const own = useSidePanelStore((s) => (s.hydratedProjects[projectId] ? s.selectedByProject[projectId] : undefined))
  const settingsLoaded = useAppSettingsStore((s) => s.hydrated)
  const across = useAppSettingsStore((s) => s.sidePanelAcrossProjects)
  const shared = useAppSettingsStore((s) => s.sharedSidePanel)
  if (!settingsLoaded) return undefined
  return across === 'same' ? shared : own
}
