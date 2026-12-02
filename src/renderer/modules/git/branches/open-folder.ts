// Pomade — where the branch pane's Open folder shows a checkout's folder. Pure, pinned by vitest
// (open-folder.unit.test.ts).

import { isPomadeDataPath } from '@shared/skipped-paths'

/** The workspace-relative path to reveal in Files when the project's tree shows `path` (absolute):
 *  inside the project's folder and not Pomade's own data — a project's `.pomade/worktrees/` the tree
 *  hides. Null: show it in Finder. `projectRoot` is workspace-relative (`''` = the workspace root). */
export function openFolderInFiles(path: string, wsRoot: string | null, projectRoot: string): string | null {
  if (!wsRoot) return null
  const projectAbs = projectRoot ? `${wsRoot}/${projectRoot}` : wsRoot
  if (path !== projectAbs && !path.startsWith(`${projectAbs}/`)) return null
  const rel = path === wsRoot ? '' : path.slice(wsRoot.length + 1)
  return isPomadeDataPath(rel) ? null : rel
}
