// Pomade — T-402: a tab's pane shown somewhere else than its project's pane area. A popup over an
// app's screen shows the very tab — the same terminal, the same editor — not a copy: while it is
// shown it lends the pane's body (`PaneHost` renders every pane's body into a node of its own) into
// its own box, and gives it back when it hides. One place at a time: the latest lend wins, and a
// body goes back to its pane once nothing holds it.

import { create } from 'zustand'

import type { Id } from '@shared/types'

interface PaneLendState {
  /** The box each lent tab's body is in now, by tab id. */
  hosts: Record<Id, HTMLElement>
  /** Show `tabId`'s body in `host`. */
  lend: (tabId: Id, host: HTMLElement) => void
  /** `host` gives `tabId`'s body back — unless another box has taken it since. */
  giveBack: (tabId: Id, host: HTMLElement) => void
}

export const usePaneLendStore = create<PaneLendState>((set, get) => ({
  hosts: {},
  lend: (tabId, host) => {
    if (get().hosts[tabId] === host) return
    set((s) => ({ hosts: { ...s.hosts, [tabId]: host } }))
  },
  giveBack: (tabId, host) => {
    if (get().hosts[tabId] !== host) return
    set((s) => {
      const { [tabId]: _gone, ...rest } = s.hosts
      return { hosts: rest }
    })
  }
}))

/** The box `tabId`'s body is lent to, or null while it is in its own pane. */
export function useLentHost(tabId: Id): HTMLElement | null {
  return usePaneLendStore((s) => s.hosts[tabId] ?? null)
}
