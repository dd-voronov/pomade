// Pomade — the levels of a file name search (T-400): the project the search starts from, its group
// (the top-level group with its sub-groups) and the workspace. The renderer owns projects and groups,
// so it builds the scope (`pomade-kit/protocol` `nameScope`) and hands it to main's name index with
// each lookup: Cmd+hover / Cmd+click in a terminal and the Editor, and an app's `files.findByName`.

import { nameScope, WORKSPACE_NAME_SCOPE, type NameScope } from 'pomade-kit/protocol'

import { useWorkspaceStore } from './workspace-store'

/** The scope of a name search from `projectId`, read from the store now; the Workspace project (and
 *  no project) has only the workspace level. */
export function nameScopeOf(projectId: string | null | undefined): NameScope {
  if (!projectId) return WORKSPACE_NAME_SCOPE
  const { projects, groups } = useWorkspaceStore.getState()
  return nameScope(
    projectId,
    projects.map((p) => ({ id: p.id, root: p.rootPath, groupId: p.groupId ?? null })),
    groups
  )
}
