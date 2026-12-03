// Pomade — jump-store (renderer). E-020 (T-086), T-358.
// A one-shot "where tab T's caret goes, and it takes the keyboard focus" request, consumed by that
// tab's EditorPane once a settled editor controller is ready (the pane may not even be mounted yet
// when the request is made):
//   • a 1-based line — a `path:line` link Cmd+clicked in a terminal;
//   • `'start'` — the start of the document's first line (past a frontmatter block): a fresh tab an
//     app opened (`tabs.openFile`);
//   • `'focus'` — focus only, the caret stays where it is: an open tab an app brought forward.
//
// Deliberately a TRANSIENT store, never a field on the tab: a caret target is a one-time
// navigation intent, not a property of the document. Persisting it on the tab would mean every
// restart re-jumped the caret to wherever a terminal link once pointed, and the tab's shape is
// serialized into ProjectState where an ephemeral value has no business being.
//
// `nonce` makes an identical repeat request (same tab, same target) re-fire the consumer's effect;
// `take()` clears the slot so a jump is applied exactly once.

import { create } from 'zustand'

/** A 1-based line (clamped to the document by the editor controller), the document's start, or
 *  focus alone. */
export type JumpTarget = number | 'start' | 'focus'

export interface JumpRequest {
  tabId: string
  target: JumpTarget
  nonce: number
}

interface JumpState {
  request: JumpRequest | null
  /** Ask tab `tabId` to place its caret on 1-based `line`, focused. */
  jumpTo: (tabId: string, line: number) => void
  /** Ask tab `tabId` to take the keyboard focus — its caret at the document's start, or where it is. */
  focusTab: (tabId: string, at: 'start' | 'focus') => void
  /** Consume the pending request for `tabId` (returns its target, or null when there is none). */
  take: (tabId: string) => JumpTarget | null
}

let seq = 0

export const useJumpStore = create<JumpState>((set, get) => ({
  request: null,
  jumpTo: (tabId, line) => set({ request: { tabId, target: line, nonce: ++seq } }),
  focusTab: (tabId, at) => set({ request: { tabId, target: at, nonce: ++seq } }),
  take: (tabId) => {
    const req = get().request
    if (!req || req.tabId !== tabId) return null
    set({ request: null })
    return req.target
  }
}))
