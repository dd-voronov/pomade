// Pomade — E-035 (rule 8): the open-doc watcher. Detects a write to ANY doc open in ANY project
// (and outside-workspace docs), the moment it lands — independent of which project is active
// and of the file tree's per-root watchers in fs-watch.ts.
//
// The renderer declares the full set of open doc paths (`fs.watchDocs`, replace semantics). Main
// watches exactly those files (`file-watch.ts`: one folder watch per distinct parent directory,
// bounded by the number of open docs) and broadcasts EV.fsDocChanged(docPath) for each doc whose
// directory entry changed.
//
// Every writer trips it — agents, git, Finder, other editors, apps through the platform file
// layer, and Pomade's own saves. Telling Pomade's own writes apart is the renderer's job: it
// compares the disk against the doc's sync point (mtime + content hash, shared/recovery.ts).

import { normalize } from 'node:path'

import { EV } from '@shared/ipc-api'

import { FileWatch } from './file-watch'
import { abs, requireAbs } from './ws-path'
import { safeBroadcast } from './windows'

const DEBOUNCE_MS = 120

/** Every doc path the renderer declared open, as it named them — local history asks `isDocOpen`. */
const open = new Set<string>()
/** Absolute path → the doc paths (as the renderer named them) of that file. */
let docsAt = new Map<string, Set<string>>()
const timers = new Map<string, NodeJS.Timeout>()

const files = new FileWatch((path) => {
  for (const docPath of docsAt.get(path) ?? []) emit(docPath)
})

// Main-process diagnostics (no IPC surface): the number of directory descriptors held, read by
// e2e via `app.evaluate(() => globalThis.__pomadeDocWatch)`.
;(globalThis as { __pomadeDocWatch?: { dirs: number } }).__pomadeDocWatch = {
  get dirs() {
    return files.size
  }
}

function emit(docPath: string): void {
  const t = timers.get(docPath)
  if (t) clearTimeout(t)
  timers.set(
    docPath,
    setTimeout(() => {
      timers.delete(docPath)
      safeBroadcast(EV.fsDocChanged, docPath)
    }, DEBOUNCE_MS)
  )
}

function resolveDoc(docPath: string): string | null {
  try {
    return docPath.startsWith('/') ? normalize(requireAbs(docPath)) : abs(docPath)
  } catch {
    return null
  }
}

/** Replace the watched set with `docPaths` (ws-relative, or absolute for outside docs). Returns the paths
 *  that were not in it. */
export function setWatchedDocs(docPaths: string[]): string[] {
  const before = new Set(open)
  open.clear()
  for (const p of docPaths) if (p) open.add(p)
  docsAt = new Map()
  for (const p of open) {
    const absPath = resolveDoc(p)
    if (!absPath) continue
    const at = docsAt.get(absPath)
    if (at) at.add(p)
    else docsAt.set(absPath, new Set([p]))
  }
  files.set(docsAt.keys())
  return [...open].filter((p) => !before.has(p))
}

/** Is the document at `docPath` (ws-relative, or absolute for an outside doc) open in the Editor
 *  of any project? A set lookup — local history asks it for every change it considers. */
export function isDocOpen(docPath: string): boolean {
  return open.has(docPath)
}

/** Every document that is open, as the renderer named it. */
export function openDocs(): string[] {
  return [...open]
}

/** Workspace switch: every open doc belongs to the old root. */
export function stopDocWatch(): void {
  open.clear()
  docsAt = new Map()
  files.close()
  for (const t of timers.values()) clearTimeout(t)
  timers.clear()
}
