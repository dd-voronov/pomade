// Pomade E-006 (T-026) — unified Settings surface: UI state only.
// A single open/section store drives ONE sectioned Settings modal. Every scattered entry
// point (Projects panel footer gear, Cmd+, , file-tree gear, git sync) routes through this store
// so there is exactly one surface for a given setting. `openSettings(sectionId?)` deep-links
// to a section; an unknown/omitted id falls back to the first registered section.

import { create } from 'zustand'

import { SETTINGS_SECTIONS, type SettingsSectionId } from './sections'

interface SettingsUiState {
  open: boolean
  sectionId: SettingsSectionId
  /** What the section opens unfolded: a quick action's id (`quickactions`). */
  itemId: string | null
  openSettings: (sectionId?: SettingsSectionId, itemId?: string) => void
  closeSettings: () => void
  setSection: (sectionId: SettingsSectionId) => void
}

const DEFAULT_SECTION: SettingsSectionId = SETTINGS_SECTIONS[0].id

export const useSettingsStore = create<SettingsUiState>((set) => ({
  open: false,
  sectionId: DEFAULT_SECTION,
  itemId: null,
  openSettings: (sectionId, itemId) =>
    set({
      open: true,
      itemId: itemId ?? null,
      sectionId:
        sectionId && SETTINGS_SECTIONS.some((s) => s.id === sectionId) ? sectionId : DEFAULT_SECTION
    }),
  closeSettings: () => set({ open: false }),
  setSection: (sectionId) => set({ sectionId, itemId: null })
}))
