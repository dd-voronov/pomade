// Pomade E-006 (T-026) — the extensible section registry.
// Adding a future Settings section is exactly one entry here plus its component — the
// SettingsModal shell renders one nav button per entry and mounts the active section's
// component, with no shell changes. Keep `id`s stable: entry points deep-link by id
// (e.g. the file-tree gear opens 'filetree'), and the first entry is the default section.

import type { ComponentType } from 'react'

import { AgentPagesSection } from '../agent-pages/AgentPagesSection'
import { AppearanceSection } from './AppearanceSection'
import { AppsSection } from './AppsSection'
import { BrowserSection } from './BrowserSection'
import { EditorSection } from './EditorSection'
import { FileTreeSection } from './FileTreeSection'
import { GeneralSection } from './GeneralSection'
import { LocalHistorySection } from './LocalHistorySection'
import { QuickActionsSection } from './QuickActionsSection'
import { TerminalSection } from './TerminalSection'

export type SettingsSectionId =
  | 'general'
  | 'appearance'
  | 'apps'
  | 'quickactions'
  | 'editor'
  | 'terminal'
  | 'browser'
  | 'filetree'
  | 'localhistory'
  | 'agentpages'

export interface SettingsSectionProps {
  /** What the section opens unfolded (`openSettings`'s second argument). */
  itemId: string | null
}

export interface SettingsSection {
  id: SettingsSectionId
  label: string
  Component: ComponentType<SettingsSectionProps>
}

export const SETTINGS_SECTIONS: SettingsSection[] = [
  { id: 'general', label: 'General', Component: GeneralSection },
  { id: 'appearance', label: 'Appearance', Component: AppearanceSection },
  { id: 'apps', label: 'Apps', Component: AppsSection },
  { id: 'quickactions', label: 'Quick actions', Component: QuickActionsSection },
  { id: 'editor', label: 'Editor', Component: EditorSection },
  { id: 'terminal', label: 'Terminal', Component: TerminalSection },
  { id: 'browser', label: 'Browser', Component: BrowserSection },
  { id: 'filetree', label: 'File tree', Component: FileTreeSection },
  { id: 'localhistory', label: 'Local history', Component: LocalHistorySection },
  { id: 'agentpages', label: 'Agents’ pages', Component: AgentPagesSection }
]
