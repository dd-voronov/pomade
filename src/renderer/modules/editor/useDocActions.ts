// Pomade — the editor pane's document/context-menu action handlers: duplicate, copy-to,
// copy path, reveal in Finder, the clipboard cut/copy/paste that act on the right-click selection
// snapshot, find-&-replace, and start-an-agent-chat. Plus the agent roster (for the context menu) and
// the Copy-to picker's open state.

import { useState, type MutableRefObject } from 'react'

import type { AgentInfo, Project } from '@shared/types'
import { useTabsStore } from '../../stores/tabs-store'
import { relocateOne } from './assets/relocate'
import { basename } from './doc-kind'
import { docAbsolutePath, duplicatePath } from './doc-io'
import { cleanIpcError } from '../../lib/ipc-errors'
import { startAgentChat, useProjectAgents } from '../terminal/agent-chat'
import type { AssetInsert } from './useAssetInsert'
import type { EditorController } from './editor-controller'
import type { MenuState } from './useEditorContextMenu'

export interface DocActions {
  visibleAgents: AgentInfo[]
  copyToOpen: boolean
  setCopyToOpen: (v: boolean) => void
  openDocTab: (rel: string) => void
  handleDuplicate: () => void
  handleCopyTo: () => void
  confirmCopyTo: (destDir: string) => void
  handleCopyPath: () => void
  handleCopyFullPath: () => void
  revealInFinder: () => void
  handleCopy: () => void
  handleCut: () => void
  handlePaste: () => void
  handleFindReplace: () => void
  handleNewAgentChat: (agent: AgentInfo) => void
}

export function useDocActions(params: {
  projectId: string
  path: string
  wsRoot: string | null
  project: Project | undefined
  menu: MenuState | null
  controllerRef: MutableRefObject<EditorController | null>
  openFind: (prefill?: string) => void
  /** E-060 — Paste of the clipboard's files into a markdown document. */
  pasteAssets: AssetInsert['pasteFromMenu']
  toast: (message: string, tone?: 'info' | 'error') => void
}): DocActions {
  const { projectId, path, wsRoot, project, menu, controllerRef, openFind, pasteAssets, toast } = params

  const [copyToOpen, setCopyToOpen] = useState(false)
  const visibleAgents = useProjectAgents(project)

  // T-170 — thin wrapper over the shared `openDocByPath` action (dedupe-or-activate, mode,
  // symlink stat, right-of-active positioning). Always a REAL tab (no `usePreviewMode`), matching
  // this pane's current behavior for its internal opens (duplicate / copy-to) — neither
  // ever consulted the T-063 preview-tab setting.
  const openDocTab = (rel: string): void => {
    useTabsStore.getState().openDocByPath(projectId, rel)
  }

  const requireSaved = (): boolean => {
    if (path) return true
    toast('Save the document first.', 'error')
    return false
  }

  const handleDuplicate = (): void => {
    if (!requireSaved()) return
    void (async () => {
      try {
        const rel = await duplicatePath(path)
        openDocTab(rel)
        toast(`Duplicated to ${basename(rel)}`)
      } catch (err) {
        toast(cleanIpcError(err), 'error')
      }
    })()
  }

  const handleCopyTo = (): void => {
    if (requireSaved()) setCopyToOpen(true)
  }

  const confirmCopyTo = (destDir: string): void => {
    setCopyToOpen(false)
    void (async () => {
      try {
        const rel = await relocateOne('copy', path, destDir ? `${destDir}/${basename(path)}` : basename(path), toast)
        openDocTab(rel)
        toast(`Copied to ${rel}`)
      } catch (err) {
        toast(cleanIpcError(err), 'error')
      }
    })()
  }

  const handleCopyPath = (): void => {
    if (!requireSaved()) return
    void window.pomade.app.clipboardWrite(path)
    toast('Copied path')
  }

  const handleCopyFullPath = (): void => {
    if (!requireSaved()) return
    void window.pomade.app.clipboardWrite(docAbsolutePath(path, wsRoot))
    toast('Copied full path')
  }

  // T-106 — the refusal panel's Reveal-in-Finder button reveals the doc's absolute path.
  const revealInFinder = (): void => {
    if (!path) return
    void window.pomade.app.showItemInFolder(docAbsolutePath(path, wsRoot))
  }

  const handleCopy = (): void => {
    const t = menu?.selectionText ?? ''
    if (t) void window.pomade.app.clipboardWrite(t)
  }
  const handleCut = (): void => {
    if (!menu) return
    if (menu.selectionText) void window.pomade.app.clipboardWrite(menu.selectionText)
    controllerRef.current?.replaceRange(menu.from, menu.to, '')
  }
  const handlePaste = (): void => {
    const m = menu
    if (!m) return
    const pasteText = async (): Promise<void> => {
      const t = await window.pomade.app.clipboardRead()
      if (t) controllerRef.current?.replaceRange(m.from, m.to, t)
    }
    void (async () => {
      if (!(await pasteAssets(m, () => void pasteText()))) await pasteText()
    })()
  }

  const handleFindReplace = (): void => {
    const t = menu?.selectionText ?? ''
    openFind(t ? t.split('\n')[0] : undefined)
  }

  const handleNewAgentChat = (agent: AgentInfo): void => {
    if (!requireSaved() || !project) return
    startAgentChat(project, agent, { path, text: menu?.hasSelection ? menu.selectionText : undefined })
  }

  return {
    visibleAgents,
    copyToOpen,
    setCopyToOpen,
    openDocTab,
    handleDuplicate,
    handleCopyTo,
    confirmCopyTo,
    handleCopyPath,
    handleCopyFullPath,
    revealInFinder,
    handleCopy,
    handleCut,
    handlePaste,
    handleFindReplace,
    handleNewAgentChat
  }
}
