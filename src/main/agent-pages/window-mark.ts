// Pomade — which windows are agents' pages (docs/modules/browser/agent-pages.md). Each page an agent
// drives is a hidden `BrowserWindow`, so it is in `BrowserWindow.getAllWindows()`; Pomade's own code
// asks `appWindows()` (../windows.ts) instead. This file is apart from the engine, which it never loads.

import type { BrowserWindow } from 'electron'

const agentPageWindows = new WeakSet<BrowserWindow>()

export function markAgentPageWindow(win: BrowserWindow): void {
  agentPageWindows.add(win)
}

export function isAgentPageWindow(win: BrowserWindow): boolean {
  return agentPageWindows.has(win)
}
