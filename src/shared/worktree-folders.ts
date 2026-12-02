// Pomade — where Check out to a worktree puts its folders (T-340): inside the project that holds the
// repository, at `<project>/.pomade/worktrees/<repo>/<branch>`. Pure: the placement, the path test
// the file tree, watcher and name index skip by, and the `.git/info/exclude` line that keeps the
// folder out of `git status` are decided here and pinned by vitest (worktree-folders.unit.test.ts).

import { joinRel } from './git-state'

/** A project's worktrees folder, relative to the project's folder. */
export const WORKTREES_DIR = '.pomade/worktrees'

const within = (rel: string, folder: string): boolean => folder === '' || rel === folder || rel.startsWith(`${folder}/`)

/** The project whose folder gets a repo's worktrees: the innermost of `projectRoots` (workspace-relative,
 *  `''` = the workspace root) at or above `repoRoot`; `''` — the Workspace project — when none is. */
export function worktreesProject(projectRoots: readonly string[], repoRoot: string): string {
  return projectRoots.filter((p) => within(repoRoot, p)).reduce((best, p) => (p.length > best.length ? p : best), '')
}

/** The workspace-relative folder a repo's worktrees go in: `<project>/.pomade/worktrees/<repo>`, where
 *  `<repo>` is the repo's path inside the project (`Projects/x` holding `libs/core` → `libs/core`) and the
 *  repo's own folder name when the repo is the project's folder itself — so two repos with one folder
 *  name in a project never share a folder. */
export function worktreesParent(projectRoots: readonly string[], repoRoot: string, repoName: string): string {
  const project = worktreesProject(projectRoots, repoRoot)
  const repoPart = repoRoot === project ? repoName : repoRoot.slice(project === '' ? 0 : project.length + 1)
  return joinRel(joinRel(project, WORKTREES_DIR), repoPart)
}

/** Is the workspace-relative `rel` a project's worktrees folder, or inside one? Skipped by path like
 *  the local-history store: a worktree's files are the repository's files a second time. */
export function isWorktreesPath(rel: string): boolean {
  return `/${rel}/`.includes(`/${WORKTREES_DIR}/`)
}

/** The `.git/info/exclude` line that keeps a project's worktrees folder out of `git status` of the
 *  repository holding it: `rel` is the project folder relative to that repository's root (`''` when
 *  they are one folder). Anchored at the root; glob characters are escaped. */
export function worktreesExcludeLine(rel: string): string {
  const path = rel === '' ? WORKTREES_DIR : `${rel}/${WORKTREES_DIR}`
  return `/${path.replace(/[\\*?[\]]/g, (c) => `\\${c}`)}/`
}
