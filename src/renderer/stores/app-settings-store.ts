// Pomade E-002 (T-015) — app settings store.
// Hydrates from window.pomade.app.getSettings() at start and again when the workspace changes
// (settings live in the workspace: `.pomade/settings.json` + `.pomade/state/view.json`); every
// mutation persists via window.pomade.app.setSettings() and reflects the merged result.
//
// E-007 (T-029/T-030) — also owns the layout (column widths + Projects panel
// collapse). Width setters update state LIVE (no IPC) so dragging stays smooth; the caller
// persists once at drag end via persistLayout(). Collapse toggles persist immediately.

import { create } from 'zustand'

import { withGroupFolded } from '@shared/doc-history'
import {
  DEFAULT_APP_SETTINGS,
  LAYOUT_LIMITS,
  type AppPlacement,
  type AppSettings,
  type LayoutSettings,
  type MarkdownDefaultMode,
  type MarkdownFormatting,
  type QuickAction
} from '@shared/types'
import { defaultBackground, withBackground, type ThemeBackground } from '@shared/theme-backgrounds'
import { localDay, type ThemeRotation } from '@shared/theme-rotation'
import type { ThemeId } from '@shared/themes'

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

interface AppSettingsState extends AppSettings {
  hydrated: boolean
  hydrate: () => Promise<void>
  setMarkdownDefaultMode: (mode: MarkdownDefaultMode) => Promise<void>
  // E-024 — Keep formatting (Live) / Adjust formatting (Rendered) as the markdown rich view.
  setMarkdownFormatting: (value: MarkdownFormatting) => Promise<void>
  // E-006 (T-027) — launch behavior toggle.
  setConfirmWorkspaceOnStartup: (value: boolean) => Promise<void>
  // T-063 — file-tree preview-tab mode toggle.
  setPreviewTabMode: (value: boolean) => Promise<void>
  // T-084 — terminal auto-copy-on-select toggle.
  setTerminalAutoCopy: (value: boolean) => Promise<void>
  // T-090 — editor-header name field: name ⇄ informative path (one global, clicked in the header).
  setEditorHeaderShowPath: (value: boolean) => Promise<void>
  // T-152 — em-dash auto-replacement toggle (Settings ▸ Editor).
  setEmDashReplace: (value: boolean) => Promise<void>
  // E-036 — the file tree's "Show git status" toggle.
  setShowGitStatus: (value: boolean) => Promise<void>
  // E-032 — mute / unmute one notice source.
  setNoticeSourceMuted: (source: string, muted: boolean) => Promise<void>
  // T-223 — fold / unfold one Document history group (every document's).
  setDocHistoryGroupFolded: (group: string, folded: boolean) => Promise<void>
  // T-267 — the comparison tab's Changes only switch (every comparison tab's).
  setCompareChangesOnly: (value: boolean) => Promise<void>
  // T-274 — local history's two extension lists (Settings ▸ Local history).
  setLocalHistoryAlways: (value: string[]) => Promise<void>
  setLocalHistoryNever: (value: string[]) => Promise<void>
  setLocalHistoryCapMb: (value: number) => Promise<void>
  setLocalHistoryPicturesCapMb: (value: number) => Promise<void>
  setWebLinksOpenIn: (value: AppSettings['webLinksOpenIn']) => Promise<void>
  // T-430 — what closing the tab in front shows.
  setAfterClosingTab: (value: AppSettings['afterClosingTab']) => Promise<void>
  // E-060 — where files added to markdown documents are saved.
  setAssets: (patch: Partial<Pick<AppSettings, 'assetsPlace' | 'assetsFolder'>>) => Promise<void>
  // T-153 — per-surface font selections (font ids; see font-catalog.ts).
  setTerminalFont: (value: string) => Promise<void>
  setEditorRawFont: (value: string) => Promise<void>
  // T-429 — the side panel when switching projects. `shown` is the panel on screen now: turned to `same`,
  // every project starts with it.
  setSidePanelAcrossProjects: (value: AppSettings['sidePanelAcrossProjects'], shown: string) => Promise<void>
  // T-429 — the panel every project shows while they share one (`side-panel-store.select` calls it).
  setSharedSidePanel: (key: string) => Promise<void>
  // T-429 — one app's place in Pomade, whole; an empty one removes its entry.
  setAppPlacement: (appId: string, placement: AppPlacement) => Promise<void>
  // E-067 — the quick actions, whole and in order.
  setQuickActions: (quickActions: QuickAction[]) => Promise<void>
  // T-440 — whether a folded group keeps its apps' group rows.
  setGroupRowsAlwaysVisible: (value: boolean) => Promise<void>
  // The theme, picked by hand: a new turn starts with it. `theme.ts` puts it on the page.
  setTheme: (value: ThemeId) => Promise<void>
  setThemeRotation: (value: ThemeRotation) => Promise<void>
  // Take the theme main changed by itself when its turn came.
  readTheme: () => Promise<void>
  // What is drawn behind the side areas in one theme; the theme's default is not stored.
  setThemeBackground: (theme: ThemeId, background: ThemeBackground) => Promise<void>
  // Back to the default background: one theme's, or every theme's.
  resetThemeBackground: (theme: ThemeId) => Promise<void>
  resetAllThemeBackgrounds: () => Promise<void>
  // E-007 (T-029) — live width setters (state only; persist via persistLayout at drag end).
  setProjectsPanelWidth: (width: number) => void
  setFileTreeWidth: (width: number) => void
  persistLayout: () => Promise<void>
  // E-007 (T-030) — collapse toggles persist immediately.
  toggleProjectsPanelCollapsed: () => Promise<void>
  setProjectsPanelCollapsed: (value: boolean) => Promise<void>
  // T-049 — file-tree collapse toggles persist immediately (same as the Projects panel).
  toggleFileTreeCollapsed: () => Promise<void>
  setFileTreeCollapsed: (value: boolean) => Promise<void>
}

export const useAppSettingsStore = create<AppSettingsState>((set, get) => {
  // Main answers saves in the order they were sent, each answer holding every save before it. Only the
  // answer to the latest one is applied: an earlier one would put back what was set after it. A read
  // counts too, so an answer about the workspace just left never lands over the new one's settings.
  let latest = 0
  const save = async (patch: Partial<AppSettings>): Promise<void> => {
    const seq = ++latest
    const merged = await window.pomade.app.setSettings(patch)
    if (seq === latest) set({ ...merged })
  }

  const persistLayout = (): Promise<void> => save({ layout: get().layout })

  const patchLayout = (patch: Partial<LayoutSettings>): void => {
    set((s) => ({ layout: { ...s.layout, ...patch } }))
  }

  // T-179 — every plain-value setting is set at once, then saved.
  const persistSetting = async (patch: Partial<AppSettings>): Promise<void> => {
    set(patch) // optimistic
    await save(patch)
  }

  return {
    ...DEFAULT_APP_SETTINGS,
    hydrated: false,

    hydrate: async () => {
      latest += 1
      try {
        const settings = await window.pomade.app.getSettings()
        // Over the defaults, so a key the workspace left lacks is absent, not the last workspace's.
        set({ ...DEFAULT_APP_SETTINGS, ...settings, hydrated: true })
      } catch {
        set({ hydrated: true }) // fall back to defaults if the read fails
      }
    },

    setMarkdownDefaultMode: (mode) => persistSetting({ markdownDefaultMode: mode }),
    // E-024 — Keep formatting (Live) / Adjust formatting (Rendered) as the markdown rich view.
    setMarkdownFormatting: (value) => persistSetting({ markdownFormatting: value }),
    // E-006 (T-027) — launch behavior toggle.
    setConfirmWorkspaceOnStartup: (value) => persistSetting({ confirmWorkspaceOnStartup: value }),
    // T-063 — file-tree preview-tab mode toggle.
    setPreviewTabMode: (value) => persistSetting({ previewTabMode: value }),
    // T-084 — terminal auto-copy-on-select toggle.
    setTerminalAutoCopy: (value) => persistSetting({ terminalAutoCopy: value }),
    // T-090 — editor-header name field: name ⇄ informative path (one global, clicked in the header).
    setEditorHeaderShowPath: (value) => persistSetting({ editorHeaderShowPath: value }),
    // T-152 — em-dash auto-replacement toggle (Settings ▸ Editor).
    setEmDashReplace: (value) => persistSetting({ emDashReplace: value }),
    setShowGitStatus: (value) => persistSetting({ showGitStatus: value }),
    setNoticeSourceMuted: (source, muted) => {
      const rest = get().mutedNoticeSources.filter((s) => s !== source)
      return persistSetting({ mutedNoticeSources: muted ? [...rest, source] : rest })
    },
    setDocHistoryGroupFolded: (group, folded) =>
      persistSetting({ docHistoryFolded: withGroupFolded(get().docHistoryFolded, group, folded) }),
    // T-267 — the comparison tab's Changes only switch (every comparison tab's).
    setCompareChangesOnly: (value) => persistSetting({ compareChangesOnly: value }),
    setLocalHistoryAlways: (value) => persistSetting({ localHistoryAlways: value }),
    setLocalHistoryNever: (value) => persistSetting({ localHistoryNever: value }),
    // T-234 — the size caps of local history (MB): its texts, its pictures.
    setLocalHistoryCapMb: (value) => persistSetting({ localHistoryCapMb: value }),
    setLocalHistoryPicturesCapMb: (value) => persistSetting({ localHistoryPicturesCapMb: value }),
    // E-054 — where web links open.
    setWebLinksOpenIn: (value) => persistSetting({ webLinksOpenIn: value }),
    // T-430 — what closing the tab in front shows.
    setAfterClosingTab: (value) => persistSetting({ afterClosingTab: value }),
    // E-060 — where files added to markdown documents are saved.
    setAssets: (patch) => persistSetting(patch),
    // T-153 — per-surface font selections (font ids; see font-catalog.ts).
    setTerminalFont: (value) => persistSetting({ terminalFont: value }),
    setEditorRawFont: (value) => persistSetting({ editorRawFont: value }),
    setSidePanelAcrossProjects: (value, shown) =>
      persistSetting({ sidePanelAcrossProjects: value, ...(value === 'same' ? { sharedSidePanel: shown } : {}) }),
    setSharedSidePanel: (key) => persistSetting({ sharedSidePanel: key }),
    setQuickActions: (quickActions) => persistSetting({ quickActions }),
    setGroupRowsAlwaysVisible: (value) => persistSetting({ groupRowsAlwaysVisible: value }),
    setTheme: (value) =>
      persistSetting({ theme: value, themeRotation: { ...get().themeRotation, since: localDay(new Date()) } }),
    setThemeRotation: (value) => persistSetting({ themeRotation: value }),
    readTheme: async () => {
      const seq = ++latest
      const { theme, themeRotation } = await window.pomade.app.getSettings()
      if (seq === latest) set({ theme, themeRotation })
    },
    setThemeBackground: (theme, background) =>
      persistSetting({ themeBackgrounds: withBackground(get().themeBackgrounds, theme, background) }),
    resetThemeBackground: (theme) => get().setThemeBackground(theme, defaultBackground(theme)),
    resetAllThemeBackgrounds: () => persistSetting({ themeBackgrounds: {} }),
    setAppPlacement: (appId, placement) => {
      const { [appId]: _replaced, ...rest } = get().appPlacement
      return persistSetting({ appPlacement: Object.keys(placement).length > 0 ? { ...rest, [appId]: placement } : rest })
    },

    setProjectsPanelWidth: (width) => {
      patchLayout({ projectsPanelWidth: clamp(width, LAYOUT_LIMITS.projectsPanelMin, LAYOUT_LIMITS.projectsPanelMax) })
    },

    setFileTreeWidth: (width) => {
      patchLayout({
        fileTreeWidth: clamp(width, LAYOUT_LIMITS.fileTreeMin, LAYOUT_LIMITS.fileTreeMax)
      })
    },

    persistLayout,

    toggleProjectsPanelCollapsed: async () => {
      patchLayout({ projectsPanelCollapsed: !get().layout.projectsPanelCollapsed })
      await persistLayout()
    },

    setProjectsPanelCollapsed: async (value) => {
      patchLayout({ projectsPanelCollapsed: value })
      await persistLayout()
    },

    toggleFileTreeCollapsed: async () => {
      patchLayout({ fileTreeCollapsed: !get().layout.fileTreeCollapsed })
      await persistLayout()
    },

    setFileTreeCollapsed: async (value) => {
      patchLayout({ fileTreeCollapsed: value })
      await persistLayout()
    }
  }
})
