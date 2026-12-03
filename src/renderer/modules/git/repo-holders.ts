// Pomade — T-356: which projects hold a repo. A project holds the repos its Git panel lists
// (`reposInScope`: the repos at or under its root, and the repo around it unless that repo ignores
// the folder); the Workspace project holds every repo, discovered or not. One repo may be held by
// several projects — projects made from the same folder. A repo row's mark (a failed git run or
// operation) rolls up to the Git icon of every project holding the repo and to their rows in the
// Projects panel (marks-store).

import { useMemo } from 'react'

import { reposInScope, type GitSnapshot } from '@shared/git-state'
import { WORKSPACE_PROJECT_ID, type Id, type Project } from '@shared/types'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { useGitStateStore, useGitStateSubscription } from './git-state-store'

/** Per project, which of `roots` it holds (`roots`' order); a project holding none is left out. */
export function projectsHoldingRepos(
  snapshot: GitSnapshot,
  projects: readonly Project[],
  roots: readonly string[]
): Record<Id, string[]> {
  const out: Record<Id, string[]> = {}
  if (roots.length === 0) return out
  out[WORKSPACE_PROJECT_ID] = [...roots]
  for (const p of projects) {
    if (p.id === WORKSPACE_PROJECT_ID) continue
    const inScope = new Set(reposInScope(snapshot, p.rootPath).map((r) => r.root))
    const held = roots.filter((r) => inScope.has(r))
    if (held.length > 0) out[p.id] = held
  }
  return out
}

/** `projectsHoldingRepos` live: follows the git snapshot (a repo discovered later) and the projects
 *  (added, removed, re-rooted). A new object only when the answer changes. */
export function useProjectsHoldingRepos(roots: readonly string[]): Readonly<Record<Id, readonly string[]>> {
  useGitStateSubscription()
  const projects = useWorkspaceStore((s) => s.projects)
  const json = useGitStateStore((s) =>
    roots.length === 0 ? '{}' : JSON.stringify(projectsHoldingRepos(s.snapshot, projects, roots))
  )
  return useMemo(() => JSON.parse(json) as Record<Id, string[]>, [json])
}
