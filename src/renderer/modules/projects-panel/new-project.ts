// Pomade — a new project as the New project dialog makes it, shared with an app's `project.create`
// (T-407): the record — a fresh id, last in the order, every agent visible unless chosen — and its
// repository: `git init` and a first commit `Start <name>` (E-039). When the first commit cannot be
// made (git does not know who you are) the project stays; the caller says why.

import { nanoid } from 'nanoid'
import { firstCommitMessage } from 'pomade-kit/protocol'

import type { GitFailure } from '@shared/git-ops'
import type { Project } from '@shared/types'
import { cleanIpcError } from '../../lib/ipc-errors'

/** A new project's record: `fields` with a fresh id, ordered after every project there is. */
export function newProject(
  fields: Omit<Project, 'id' | 'order' | 'visibleAgents'> & { visibleAgents?: string[] },
  projects: readonly Project[]
): Project {
  return {
    ...fields,
    id: nanoid(),
    visibleAgents: fields.visibleAgents ?? ['*'],
    order: projects.reduce((m, p) => Math.max(m, p.order), -1) + 1
  }
}

/** Start the project's repository in `root` (workspace-relative) with its first commit; a folder that
 *  already is a repository is left as it is. Resolves to why it failed, or null. */
export async function startRepository(root: string, name: string): Promise<GitFailure | null> {
  const init = await window.pomade.git
    .initRepo(root, firstCommitMessage(name))
    .catch((err: unknown) => ({ commit: null, failure: { kind: 'other' as const, message: cleanIpcError(err) } }))
  return init.failure ?? null
}
