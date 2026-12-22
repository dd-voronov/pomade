// Pomade — T-402: popups over an app's screen (docs/HOST-API.md §4 `popups`). Each screen frame has
// its popups: a main one — the app's own card, which the app draws, or a terminal or a file Pomade
// draws — and a stack beside it. The model, what is kept per main popup and the layout are the kit's
// (`pomade-kit/protocol` popups), so the fake host shows an app the same popups; this store holds
// one model per screen frame and the frame's size, and tells the frame every change
// (`popups.changed`, the state as the app sees it — with where its card is).
//
// A terminal popup shows the very tab (`pane-lend-store.ts`); a file popup shows the file's tab in the
// project that owns it, else the Workspace project: the tab already open there, or a popup's own tab
// Pomade opens for it (`DocTab.inPopup`) and closes when no screen's popups hold the file any more —
// unless it has unsaved edits, which make it an ordinary tab of that project instead. A tab that
// closes leaves every popup that held it. Kept for the run only.

import { create } from 'zustand'
import {
  dropPopupItem,
  emptyPopups,
  layoutPopups,
  popupsState,
  type PopupItem,
  type PopupMain,
  type PopupsLayout,
  type PopupsModel,
  type PopupsState
} from 'pomade-kit/protocol'

import { WORKSPACE_PROJECT_ID, type DocTab, type Id, type Tab } from '@shared/types'
import { useTabsStore } from './tabs-store'
import { useWorkspaceStore } from './workspace-store'
import { useScreenStore } from './screen-store'

interface Size {
  width: number
  height: number
}

interface PopupsStore {
  /** Each screen frame's popups, by screen frame id (`screen-store.ts`). */
  models: Record<string, PopupsModel>
  /** Each screen frame's viewport size, which places its popups. */
  sizes: Record<string, Size>
  /** The tab each popup file shows, by workspace-relative path. */
  docs: Record<string, { projectId: Id; tabId: Id }>
  set: (screenId: string, model: PopupsModel) => void
  setSize: (screenId: string, size: Size) => void
  /** The screen frame went away: its popups go too. */
  drop: (screenId: string) => void
}

export const usePopupsStore = create<PopupsStore>((set, get) => ({
  models: {},
  sizes: {},
  docs: {},
  set: (screenId, model) => {
    if (get().models[screenId] === model) return
    set((s) => ({ models: { ...s.models, [screenId]: model } }))
  },
  setSize: (screenId, size) => {
    const was = get().sizes[screenId]
    if (was && was.width === size.width && was.height === size.height) return
    set((s) => ({ sizes: { ...s.sizes, [screenId]: size } }))
  },
  drop: (screenId) => {
    if (!(screenId in get().models) && !(screenId in get().sizes)) return
    set((s) => {
      const { [screenId]: _m, ...models } = s.models
      const { [screenId]: _s, ...sizes } = s.sizes
      return { models, sizes }
    })
  }
}))

export function popupsModelOf(screenId: string): PopupsModel {
  return usePopupsStore.getState().models[screenId] ?? emptyPopups()
}

function sizeOf(screenId: string): Size {
  return usePopupsStore.getState().sizes[screenId] ?? { width: 0, height: 0 }
}

/** The popups of a screen frame as its app hears them. */
export function popupsStateOf(screenId: string): PopupsState {
  const size = sizeOf(screenId)
  return popupsState(popupsModelOf(screenId), size.width, size.height)
}

export function popupsLayoutOf(model: PopupsModel, size: Size | undefined): PopupsLayout {
  return layoutPopups(model, size?.width ?? 0, size?.height ?? 0)
}

// ── Telling the frames ─────────────────────────────────────────────────────────

const listeners = new Map<string, (state: PopupsState) => void>()
const lastSent = new Map<string, string>()

/** A screen frame's bridge hears its popups' changes (`popups.changed`) while it lives. */
export function onPopupsChanged(screenId: string, cb: (state: PopupsState) => void): () => void {
  listeners.set(screenId, cb)
  lastSent.set(screenId, JSON.stringify(popupsStateOf(screenId)))
  return () => {
    if (listeners.get(screenId) === cb) {
      listeners.delete(screenId)
      lastSent.delete(screenId)
    }
  }
}

function tellFrames(): void {
  for (const [screenId, cb] of listeners) {
    const state = popupsStateOf(screenId)
    const json = JSON.stringify(state)
    if (lastSent.get(screenId) === json) continue
    lastSent.set(screenId, json)
    cb(state)
  }
}

// ── The tabs behind the popups ─────────────────────────────────────────────────

/** The project that owns `path`: the one whose folder holds it most closely, else the Workspace project. */
export function ownerProjectOf(path: string): Id {
  let best: { id: Id; depth: number } | null = null
  for (const p of useWorkspaceStore.getState().projects) {
    const root = p.rootPath
    if (root === '' || !(path === root || path.startsWith(`${root}/`))) continue
    const depth = root.split('/').length
    if (!best || depth > best.depth) best = { id: p.id, depth }
  }
  return best?.id ?? WORKSPACE_PROJECT_ID
}

function findTab(tabId: Id): Tab | undefined {
  for (const tabs of Object.values(useTabsStore.getState().tabsByProject)) {
    const t = tabs.find((x) => x.id === tabId)
    if (t) return t
  }
  return undefined
}

/** The open items of every screen frame: what needs a tab now. */
function openItems(): PopupItem[] {
  const out: PopupItem[] = []
  for (const m of Object.values(usePopupsStore.getState().models)) {
    if (m.main && m.main.kind !== 'card') out.push(m.main)
    out.push(...m.beside)
  }
  return out
}

/** Every file a popup shows has its tab — opened again when it was closed; a popup's own tab no popup
 *  shows any more goes. */
function syncDocs(): void {
  const wanted = new Set(openItems().flatMap((i) => (i.kind === 'file' ? [i.path] : [])))
  const { docs } = usePopupsStore.getState()
  const next = { ...docs }
  const leaving: { projectId: Id; tabId: Id }[] = []
  for (const [path, doc] of Object.entries(docs)) {
    if (wanted.has(path)) continue
    delete next[path]
    leaving.push(doc)
  }
  for (const path of wanted) {
    if (next[path] && findTab(next[path].tabId)) continue
    const projectId = ownerProjectOf(path)
    next[path] = { projectId, tabId: useTabsStore.getState().openDocByPath(projectId, path, { inPopup: true }) }
  }
  if (leaving.length > 0 || Object.keys(next).some((p) => next[p] !== docs[p])) usePopupsStore.setState({ docs: next })
  const tabs = useTabsStore.getState()
  for (const doc of leaving) {
    const tab = findTab(doc.tabId) as DocTab | undefined
    if (!tab?.inPopup) continue
    // Unsaved edits are never dropped: the tab stays, as an ordinary tab of its project.
    if (tab.dirty) tabs.updateTab(doc.projectId, doc.tabId, { inPopup: undefined } as Partial<Tab>)
    else tabs.closeTab(doc.projectId, doc.tabId)
  }
}

/** A terminal a popup held is gone (its tab closed): it leaves the popups and what was kept. */
function dropGoneTerminals(): void {
  const { models } = usePopupsStore.getState()
  for (const [screenId, model] of Object.entries(models)) {
    let m = model
    const items: PopupMain[] = [...(m.main ? [m.main] : []), ...m.beside, ...[...m.kept.values()].flatMap((k) => k.beside)]
    for (const item of items) {
      if (item.kind === 'terminal' && !findTab(item.tabId)) m = dropPopupItem(m, item)
    }
    if (m !== model) usePopupsStore.getState().set(screenId, m)
  }
}

let started = false

/** Keep the popups' tabs and the frames' view of them in step with the stores. */
export function startPopups(): () => void {
  if (started) return () => {}
  started = true
  let lastModels = usePopupsStore.getState().models
  const offPopups = usePopupsStore.subscribe((s) => {
    if (s.models !== lastModels) {
      lastModels = s.models
      syncDocs()
    }
    tellFrames()
  })
  let lastTabs = useTabsStore.getState().tabsByProject
  const offTabs = useTabsStore.subscribe((s) => {
    if (s.tabsByProject === lastTabs) return
    lastTabs = s.tabsByProject
    dropGoneTerminals()
    syncDocs()
  })
  // A screen frame that goes away takes its popups with it.
  const offScreens = useScreenStore.subscribe((s) => {
    const live = new Set(s.frames.map((f) => f.id))
    for (const id of Object.keys(usePopupsStore.getState().models)) if (!live.has(id)) usePopupsStore.getState().drop(id)
  })
  return () => {
    started = false
    offPopups()
    offTabs()
    offScreens()
  }
}
