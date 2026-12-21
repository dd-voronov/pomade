// Pomade — E-054: the icon each browser tab's page shows now, as a data URL. Runtime only: a page
// brings its icon again when it loads.

import { create } from 'zustand'

import type { Id } from '@shared/types'

interface PageIconsState {
  icons: Record<Id, string>
  set: (tabId: Id, icon: string | null) => void
}

export const usePageIconsStore = create<PageIconsState>((set) => ({
  icons: {},
  set: (tabId, icon) =>
    set((s) => {
      if ((s.icons[tabId] ?? null) === icon) return s
      const { [tabId]: _, ...rest } = s.icons
      return { icons: icon ? { ...rest, [tabId]: icon } : rest }
    })
}))
