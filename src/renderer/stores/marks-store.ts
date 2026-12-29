// Pomade — E-032 marks-store (renderer): the ONE mechanism behind attention marks and count badges
// on strip icons and rows. A mark is `{ count, urgent, waiting?, quiet? }`, set by a SOURCE on a TARGET; what a
// target shows is all its sources combined (counts summed, urgent if any is, else
// waiting — amber — if any is, quiet — grey — only if all are). Targets:
//   strip:<stripKey>     — a strip icon (`files`, `git`, `notices`, `app:<appId>/<iconId>`)
//   row:project:<id>     — a project's row in the Projects panel (and its rail launcher)
//   row:repo:<root>      — a repository's row in the Git panel's lists (E-039)
//   row:group-app:<groupId>/<appId> — an app's group row in a top-level group (T-405, `groupRow.setCount`)
//   row:workspace-app:<appId> — an app's row under Workspace (T-449, `workspaceRow.setCount`)
// Sources: `app:<appId>` (`strip.setBadge`), `notices` / `notices-muted` (unread notices of unmuted /
// muted sources; the latter quiet), and the platform's own
// producers: `git:<root>` / `git-run:<root>` — a failed git operation / `pomade-git` run in that
// repo, on the repo's row until the repo is opened (E-039, E-042). Two DERIVED sources, summed with
// a target's set marks: terminal attention feeds the project rows — a project's count is its tabs
// carrying the unread dot (T-151), a crewmate's tab (T-404) and an app's quiet one (T-415) not counted; and the repo rows roll up (T-356) — the Git icon shows the
// marks of the repos the active project holds, and every project's row counts those it holds
// (`repo-holders.ts`: the repos its Git panel lists; the Workspace project holds every repo).
// Runtime only.

import { useMemo } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'

import type { Id, Tab } from '@shared/types'
import { useProjectsHoldingRepos } from '../modules/git/repo-holders'
import { useTabsStore } from './tabs-store'
import { useWorkspaceStore } from './workspace-store'

export interface Mark {
  count: number
  urgent: boolean
  /** Something waits for the person, nothing is held up by it (drawn amber and hollow); `urgent` wins over it. */
  waiting?: boolean
  /** Counted but not calling for attention (drawn grey) — e.g. unread notices of a muted app. */
  quiet?: boolean
}

/** target → source → mark. */
export type Marks = Readonly<Record<string, Readonly<Record<string, Mark>>>>

export const stripTarget = (stripKey: string): string => `strip:${stripKey}`
export const projectRowTarget = (projectId: Id): string => `row:project:${projectId}`
export const repoRowTarget = (root: string): string => `row:repo:${root}`
export const groupRowTarget = (groupId: Id, appId: string): string => `row:group-app:${groupId}/${appId}`
export const workspaceRowTarget = (appId: string): string => `row:workspace-app:${appId}`

/** `marks` with `source`'s mark on `target` set (a count ≤ 0, or null, removes it). Unchanged → the same object. */
export function withMark(marks: Marks, target: string, source: string, mark: Mark | null): Marks {
  const cur = marks[target]?.[source]
  if (!mark || mark.count <= 0) {
    if (!cur) return marks
    const rest = { ...marks[target] }
    delete rest[source]
    const next = { ...marks }
    if (Object.keys(rest).length > 0) next[target] = rest
    else delete next[target]
    return next
  }
  const quiet = mark.quiet === true
  const waiting = mark.waiting === true && !mark.urgent
  if (
    cur &&
    cur.count === mark.count &&
    cur.urgent === mark.urgent &&
    (cur.waiting === true) === waiting &&
    (cur.quiet === true) === quiet
  )
    return marks
  const next: Mark = { count: mark.count, urgent: mark.urgent, ...(waiting ? { waiting } : {}), ...(quiet ? { quiet } : {}) }
  return { ...marks, [target]: { ...marks[target], [source]: next } }
}

/** `marks` without anything `source` set. Unchanged → the same object. */
export function withoutSource(marks: Marks, source: string): Marks {
  let next: Record<string, Readonly<Record<string, Mark>>> | null = null
  for (const [target, bySource] of Object.entries(marks)) {
    if (!(source in bySource)) continue
    next ??= { ...marks }
    const rest = { ...bySource }
    delete rest[source]
    if (Object.keys(rest).length > 0) next[target] = rest
    else delete next[target]
  }
  return next ?? marks
}

/** Marks combined: counts summed, urgent if any is, else waiting if any is, quiet only if all are; undefined when none counts. */
export function combineMarks(all: Iterable<Mark | undefined>): Mark | undefined {
  let count = 0
  let urgent = false
  let waiting = false
  let quiet = true
  for (const m of all) {
    if (!m) continue
    count += m.count
    urgent ||= m.urgent
    waiting ||= m.waiting === true
    quiet &&= m.quiet === true
  }
  if (count <= 0) return undefined
  return { count, urgent, ...(waiting && !urgent ? { waiting } : {}), ...(quiet ? { quiet } : {}) }
}

/** What `target` shows: its sources combined, or undefined when none marks it. */
export function combinedMark(marks: Marks, target: string): Mark | undefined {
  const bySource = marks[target]
  return bySource ? combineMarks(Object.values(bySource)) : undefined
}

/** The repos whose row carries a mark, sorted. */
export function markedRepoRoots(marks: Marks): string[] {
  const prefix = repoRowTarget('')
  const out: string[] = []
  for (const target of Object.keys(marks)) {
    if (target.startsWith(prefix) && combinedMark(marks, target)) out.push(target.slice(prefix.length))
  }
  return out.sort()
}

/** The marks of `roots`' repo rows combined. */
export function repoRowsMark(marks: Marks, roots: readonly string[]): Mark | undefined {
  return combineMarks(roots.map((r) => combinedMark(marks, repoRowTarget(r))))
}

/** Terminal attention, the rows' derived source: per project, its tabs carrying the unread dot. A
 *  crewmate's tab (T-404) and an app's quiet one (T-415) keep their dot but are not counted. */
export function tabAttentionCounts(tabsByProject: Readonly<Record<Id, readonly Tab[]>>): Record<Id, number> {
  const out: Record<Id, number> = {}
  for (const [pid, tabs] of Object.entries(tabsByProject)) {
    let n = 0
    for (const t of tabs) if (t.attention && !(t.kind === 'agent' && t.crewmate) && !(t.kind === 'app' && t.quiet)) n++
    if (n > 0) out[pid] = n
  }
  return out
}

/** Project row counts: the sum of the derived tab counts, the rows' set marks and the marks of the
 *  repos each project holds (`heldRepos`: project → repo roots). With neither row nor repo marks it
 *  is `fromTabs` itself (the same object, so a consumer does not re-render). */
export function projectRowCounts(
  fromTabs: Record<Id, number>,
  marks: Marks,
  heldRepos: Readonly<Record<Id, readonly string[]>> = {}
): Record<Id, number> {
  const prefix = projectRowTarget('')
  let out: Record<Id, number> | null = null
  const add = (id: Id, mark: Mark | undefined): void => {
    if (!mark) return
    out ??= { ...fromTabs }
    out[id] = (out[id] ?? 0) + mark.count
  }
  for (const target of Object.keys(marks)) {
    if (target.startsWith(prefix)) add(target.slice(prefix.length), combinedMark(marks, target))
  }
  for (const [id, roots] of Object.entries(heldRepos)) add(id, repoRowsMark(marks, roots))
  return out ?? fromTabs
}

interface MarksState {
  marks: Marks
  setMark: (target: string, source: string, mark: Mark | null) => void
  clearSource: (source: string) => void
}

export const useMarksStore = create<MarksState>((set) => ({
  marks: {},
  setMark: (target, source, mark) => set((s) => ({ marks: withMark(s.marks, target, source, mark) })),
  clearSource: (source) => set((s) => ({ marks: withoutSource(s.marks, source) }))
}))

/** The strip icon the repo rows roll up to: the Git panel's. */
const REPO_ROLLUP_STRIP = 'git'
const NO_ROOTS: readonly string[] = []

/** The repos with a marked row, as a stable array (`enabled` false → none). */
function useMarkedRepoRoots(enabled = true): readonly string[] {
  return useMarksStore(useShallow((s) => (enabled ? markedRepoRoots(s.marks) : NO_ROOTS)))
}

/** A strip icon's badge. The Git icon adds the marks of the repos the active project holds. */
export function useStripMark(stripKey: string): Mark | undefined {
  const held = useProjectsHoldingRepos(useMarkedRepoRoots(stripKey === REPO_ROLLUP_STRIP))
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId)
  const roots = held[activeProjectId] ?? NO_ROOTS
  return (
    useMarksStore(
      useShallow((s) => combineMarks([combinedMark(s.marks, stripTarget(stripKey)), repoRowsMark(s.marks, roots)]) ?? null)
    ) ?? undefined
  )
}

/** A Git panel repo row's mark. */
export function useRepoRowMark(root: string): Mark | undefined {
  return useMarksStore(useShallow((s) => combinedMark(s.marks, repoRowTarget(root)) ?? null)) ?? undefined
}

/** Every project row's count (the Projects panel, the rail). */
export function useProjectRowCounts(): Record<Id, number> {
  // T-181 — computed inside the selector and compared shallowly: an unrelated tab field change
  // keeps the same counts object, so the Projects panel does not re-render for it.
  const fromTabs = useTabsStore(useShallow((s) => tabAttentionCounts(s.tabsByProject)))
  const marks = useMarksStore((s) => s.marks)
  const held = useProjectsHoldingRepos(useMarkedRepoRoots())
  return useMemo(() => projectRowCounts(fromTabs, marks, held), [fromTabs, marks, held])
}
