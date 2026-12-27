// Pomade — a project record read from workspace.json. A project's icon image was once stored as
// `coverImage`; a workspace.json that still holds it is read through `upgradeProject`, so the
// image survives, and the next save writes only `image`. Its folder is read in canonical form, so
// everything that compares a project's root may take `''` as the one spelling of the workspace root.

import { canonicalRelPath } from '@shared/paths'
import type { Project } from '@shared/types'

/** The stored project under the current keys, its `rootPath` canonical (`.` → `''`, `./sub` → `sub`):
 *  `coverImage` moves to `image` unless `image` is already set; `coverImage` never comes back out. */
export function upgradeProject(stored: Project): Project {
  const project = typeof stored.rootPath === 'string' ? { ...stored, rootPath: canonicalRelPath(stored.rootPath) } : stored
  if (!('coverImage' in project)) return project
  const { coverImage, ...rest } = project as Project & { coverImage?: string }
  return rest.image === undefined && coverImage !== undefined ? { ...rest, image: coverImage } : rest
}
