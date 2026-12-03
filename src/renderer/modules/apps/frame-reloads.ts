// Pomade — T-216: how many times the user reloaded each app frame, by frame owner (`tab:<tabId>` for
// a tab's frame, `panel:<strip key>` for a side panel's). The count is part of the frame element's
// React key, so a reload is a new <iframe> element: its document loads again, a new FrameBridge
// opens a new handshake (the old one's watches are dropped) and the app gets a fresh `welcome` —
// the path an app update's reload takes. The tab, its route, key and project, and the panel's route
// are not in the count, so they stay.

import { create } from 'zustand'

interface FrameReloadsState {
  counts: Record<string, number>
  reload: (owner: string) => void
}

export const useFrameReloads = create<FrameReloadsState>((set) => ({
  counts: {},
  reload: (owner) => set((s) => ({ counts: { ...s.counts, [owner]: (s.counts[owner] ?? 0) + 1 } }))
}))

export const tabFrameOwner = (tabId: string): string => `tab:${tabId}`
export const panelFrameOwner = (stripKey: string): string => `panel:${stripKey}`

/** The frame element's key: a new revision, entry URL or reload is a new element. */
export function frameKey(app: { revision: number; entryUrl: string | null }, reloads: number): string {
  return `${app.revision}|${app.entryUrl}|${reloads}`
}
