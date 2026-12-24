// Pomade — E-060: moves, copies and deletions of files, from the renderer's side: what only it knows of the
// documents goes to main (`main/doc-moves.ts`), and the open tabs follow what main did. Every move and rename
// of a file that a person makes in Pomade goes through here.

import { flushSync } from 'react-dom'

import { movedPath, type AssetFix, type DocsContext, type Move, type RelinkedDoc, type RelocateResult } from '@shared/asset-moves'

import { useMountsStore } from '../../../stores/mounts-store'
import { useTabsStore } from '../../../stores/tabs-store'
import { buildAllProjects, useWorkspaceStore } from '../../../stores/workspace-store'
import { docChannels, holdDocs } from '../doc-buffers'
import { isOutsidePath } from '../doc-io'

type Toast = (message: string, tone?: 'info' | 'error') => void
type OnCollision = 'rename' | 'overwrite'

function activeProjectRoot(): string {
  const { projects, activeProjectId } = useWorkspaceStore.getState()
  return buildAllProjects(projects).find((p) => p.id === activeProjectId)?.rootPath ?? ''
}

export function docsContext(project = activeProjectRoot()): DocsContext {
  const mounts = Object.values(useMountsStore.getState().mountsByProject).flat()
  return {
    project,
    unsaved: docChannels().flatMap((ch) => {
      const text = ch.read()
      return ch.state().loaded && ch.unsaved() ? [{ path: ch.path(), text }] : []
    }),
    outside: [...new Set(mounts.map((m) => m.path).filter(isOutsidePath))]
  }
}

/** Run `act`, which changes files in main, and bring the open tabs to what it did, before any of them looks at
 *  the disk or saves. */
async function keepingTabs<T>(act: () => Promise<T>, did: (result: T) => { moves: readonly Move[]; docs: readonly RelinkedDoc[] }): Promise<T> {
  const release = holdDocs()
  try {
    const result = await act()
    const { moves, docs } = did(result)
    const open = docChannels().map((channel) => ({ channel, path: movedPath(channel.path(), moves) }))
    // One render for both: an editor is rebuilt for a new path, and new links that came to it a render later
    // would be an undo step, which leads back to the broken ones.
    flushSync(() => {
      for (const { from, to } of moves) if (from !== to) useTabsStore.getState().retargetPaths(from, to)
      for (const doc of docs) {
        for (const { channel, path } of open) if (path === doc.path) channel.relinked(doc)
      }
    })
    return result
  } finally {
    // The panes take their new paths with the next render.
    setTimeout(release)
  }
}

/** Move or copy files and folders as one act. Failures of single entries are in the answer; what went wrong
 *  with a document's links is said here. */
export async function relocate(
  mode: 'move' | 'copy',
  entries: Move[],
  toast: Toast,
  onCollision?: OnCollision
): Promise<RelocateResult> {
  const result = await keepingTabs(
    () => window.pomade.fs.relocate({ mode, entries, ...(onCollision ? { onCollision } : {}) }, docsContext()),
    ({ done, along, docs }) => ({ moves: mode === 'move' ? [...done, ...along] : [], docs })
  )
  if (result.problems.length > 0) toast(result.problems.join('\n'), 'error')
  return result
}

/** The same for one entry: answers where it landed, and throws when it failed. */
export async function relocateOne(
  mode: 'move' | 'copy',
  from: string,
  to: string,
  toast: Toast,
  onCollision?: OnCollision
): Promise<string> {
  const { done, failed } = await relocate(mode, [{ from, to }], toast, onCollision)
  if (failed.length > 0) throw new Error(failed[0].message)
  return done[0].to
}

/** Bring the file `found` to the document `doc`; its editor writes the new targets answered. */
export async function bringAsset(
  req: { doc: string; target: string; found: string; mode: Exclude<AssetFix, 'link'> },
  project: string,
  toast: Toast
): Promise<Readonly<Record<string, string>>> {
  const { relinks, problems } = await keepingTabs(
    () => window.pomade.fs.bringAsset(req, docsContext(project)),
    ({ moved, docs }) => ({ moves: moved ? [moved] : [], docs })
  )
  if (problems.length > 0) toast(problems.join('\n'), 'error')
  return relinks
}
