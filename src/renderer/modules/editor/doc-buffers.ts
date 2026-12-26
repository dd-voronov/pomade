// Pomade — a doc tab's LIVE buffer, reachable from outside its pane. Each mounted EditorPane
// registers a channel for its tab: the Cmd+Shift+G quick peek reads the buffer (E-035); the
// comparison tab (E-037) reads and edits it, follows its state, and saves through it — so a doc and
// its comparison share ONE buffer, one dirty flag and one save path. The pane owns the buffer; a
// channel only forwards.

import type { RelinkedDoc } from '@shared/asset-moves'
import type { EditorText } from '@shared/local-pages'

/** What another view needs to mirror a doc tab's state (the rule-8 notices included). */
export interface DocChannelState {
  loaded: boolean
  dirty: boolean
  /** Another writer changed the file since the buffer's sync point (rule 8). */
  changedOutside: boolean
  /** The disk holds another writer's change that this buffer does not, its notice dismissed or not. */
  behind: boolean
  missing: boolean
  /** The file was refused (binary / too big): there is no buffer to share. */
  refused: boolean
}

export interface DocChannel {
  tabId: string
  projectId: string
  path(): string
  /** The live buffer (pending editor edits flushed first). */
  read(): string
  /** What the file's page shows in place of the file on disk: the unsaved buffer as Save would write it,
   *  or the saved text while the disk holds another writer's. Null: the disk holds it. `as-shown`: the
   *  disk does not, and the text cannot be written as it was read (its encoding or mixed line ends), so
   *  the page is left as it is. */
  pageText(): EditorText | 'as-shown' | null
  state(): DocChannelState
  /** Whether the live buffer differs from the saved text now, before the pane renders again. */
  unsaved(): boolean
  /** An edit made in another view: replaces the buffer as an unsaved edit; the doc's own editor
   *  follows. */
  write(next: string): void
  /** Cmd+S from another view: saves silently when nothing needs a decision; otherwise brings the
   *  doc's own tab forward and runs its save there, so its dialogs (conflict, outside the
   *  workspace) show where they live. */
  save(): Promise<void>
  /** The rule-8 notice actions, as the doc tab offers them. */
  reload(): void
  dismissChange(): void
  /** Compare the disk with the buffer now. */
  checkDisk(): Promise<void>
  /** E-060 — Pomade wrote new targets into the document's image links on disk: the buffer gets them too, its
   *  unsaved edits and its undo steps stay, and the file counts as read. */
  relinked(doc: RelinkedDoc): void
  /** Keep mine: the current disk becomes the base; the buffer stays as unsaved edits. */
  keepMine(): Promise<void>
  /** Load the disk version; the unsaved state is kept as a discarded draft. */
  loadDisk(): void
  /** Called on every buffer or state change. Returns unsubscribe. */
  subscribe(fn: () => void): () => void
}

const channels = new Map<string, DocChannel>()
const registryListeners = new Set<() => void>()

function announce(): void {
  for (const fn of [...registryListeners]) fn()
}

export function registerDocChannel(channel: DocChannel): () => void {
  channels.set(channel.tabId, channel)
  announce()
  return () => {
    if (channels.get(channel.tabId) === channel) {
      channels.delete(channel.tabId)
      announce()
    }
  }
}

/** The mounted doc tab `tabId`, if any. */
export function docChannelOf(tabId: string): DocChannel | null {
  return channels.get(tabId) ?? null
}

/** The tab's current buffer, or null when no pane is mounted for it. */
export function readDocBuffer(tabId: string): string | null {
  return channels.get(tabId)?.read() ?? null
}

/** The mounted doc tab for `path` in `projectId`, if any. */
export function findDocChannel(projectId: string, path: string): DocChannel | null {
  for (const ch of channels.values()) if (ch.projectId === projectId && ch.path() === path) return ch
  return null
}

/** Every mounted doc tab. */
export const docChannels = (): DocChannel[] => [...channels.values()]

/** Every mounted doc tab for `path`, in any project. */
export function findDocChannelsFor(path: string): DocChannel[] {
  return [...channels.values()].filter((ch) => ch.path() === path)
}

// ─── While Pomade moves files ─────────────────────────────────────────────────
// A pane whose file moves, or gets new links, must not look at the disk or save before it is told: it would
// report a missing or changed file, or write the old path again.

let holds = 0
let waiting: (() => void)[] = []

export const docsHeld = (): boolean => holds > 0

/** Resolves once no move is under way. */
export const docsFree = (): Promise<void> =>
  holds === 0 ? Promise.resolve() : new Promise((resolve) => waiting.push(resolve))

/** Hold every pane's disk checks and saves. The answer lets them go: each looks at the disk then. */
export function holdDocs(): () => void {
  holds++
  let held = true
  return () => {
    if (!held) return
    held = false
    if (--holds > 0) return
    const go = waiting
    waiting = []
    for (const fn of go) fn()
    for (const ch of docChannels()) void ch.checkDisk()
  }
}

/** Be told when a doc pane mounts or unmounts (or retargets). Returns unsubscribe. */
export function onDocChannels(fn: () => void): () => void {
  registryListeners.add(fn)
  return () => {
    registryListeners.delete(fn)
  }
}

/** A pane announces a retarget (rename / Save As) so lookups by path see the new one. */
export const announceDocChannels = announce
