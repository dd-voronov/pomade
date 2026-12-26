// Pomade E-006 (T-026) — the extensible section registry.
// Adding a future Settings section is exactly one entry here plus its component — the
// SettingsModal shell renders one nav button per entry and mounts the active section's
// component, with no shell changes. Keep `id`s stable: entry points deep-link by id
// (e.g. the file-tree gear opens 'filetree'), and the first entry is the default section.

import type { ComponentType } from 'react'

import { AgentPagesSection } from '../agent-pages/AgentPagesSection'
import { AppsSection } from './AppsSection'
import { BrowserSection } from './BrowserSection'
import { EditorSection } from './EditorSection'
import { FileTreeSection } from './FileTreeSection'
import { GeneralSection } from './GeneralSection'
import { LocalHistorySection } from './LocalHistorySection'
import { TerminalSection } from './TerminalSection'

export type SettingsSectionId =
  | 'general'
  | 'apps'
  | 'quickactions'
  | 'editor'
  | 'terminal'
  | 'browser'
  | 'filetree'
  | 'localhistory'
  | 'agentpages'

export interface SettingsSection {
  id: SettingsSectionId
  label: string
  Component: ComponentType
}

export const SETTINGS_SECTIONS: SettingsSection[] = [
  { id: 'general', label: 'General', Component: GeneralSection },
  { id: 'apps', label: 'Apps', Component: AppsSection },
  { id: 'editor', label: 'Editor', Component: EditorSection },
  { id: 'terminal', label: 'Terminal', Component: TerminalSection },
  { id: 'browser', label: 'Browser', Component: BrowserSection },
  { id: 'filetree', label: 'File tree', Component: FileTreeSection },
  { id: 'localhistory', label: 'Local history', Component: LocalHistorySection },
  { id: 'agentpages', label: 'Agents’ pages', Component: AgentPagesSection }
]
