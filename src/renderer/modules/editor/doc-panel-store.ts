// Pomade — which panel is open beside the document of each doc tab: Document history (E-038) or Comments
// (T-387). They share one place, so opening one closes the other. Session-only: a panel is a view, not
// document state.

import { create } from 'zustand'

import type { Id } from '@shared/types'

export type DocPanel = 'history' | 'comments'

interface DocPanelState {
  /** By doc tab id. */
  open: Record<Id, DocPanel | undefined>
  toggle: (tabId: Id, panel: DocPanel) => void
  show: (tabId: Id, panel: DocPanel) => void
  hide: (tabId: Id) => void
}

const without = (open: DocPanelState['open'], tabId: Id): DocPanelState['open'] => {
  const { [tabId]: _closed, ...rest } = open
  return rest
}

export const useDocPanelStore = create<DocPanelState>((set) => ({
  open: {},
  toggle: (tabId, panel) =>
    set((s) => ({ open: s.open[tabId] === panel ? without(s.open, tabId) : { ...s.open, [tabId]: panel } })),
  show: (tabId, panel) => set((s) => (s.open[tabId] === panel ? s : { open: { ...s.open, [tabId]: panel } })),
  hide: (tabId) => set((s) => (s.open[tabId] ? { open: without(s.open, tabId) } : s))
}))
