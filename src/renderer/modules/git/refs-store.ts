// Pomade — T-338: the names at each commit (local branches, remote-tracking branches, tags) per repo,
// for the ref chips on History rows (the Git panel, Document History). Read apart from the History
// pages: they are cheap to read whole and change on their own (a branch or tag made in a terminal),
// so they reload whenever the repo's git state moves while a list that shows them is on screen.

import { useEffect } from 'react'
import { create } from 'zustand'

import type { RefMap } from '@shared/git-history'
import type { RepoState } from '@shared/git-state'

/** A burst of git-state changes reads the refs once. */
const RELOAD_DELAY_MS = 150

interface RefsState {
  byRepo: Record<string, RefMap | undefined>
  load: (repo: string) => void
}

const inflight = new Set<string>()
const again = new Set<string>()

export const useRefsStore = create<RefsState>((set, get) => ({
  byRepo: {},
  load: (repo) => {
    if (inflight.has(repo)) {
      again.add(repo)
      return
    }
    inflight.add(repo)
    window.pomade.git
      .refs(repo)
      .then(
        (refs) => set((s) => ({ byRepo: { ...s.byRepo, [repo]: refs } })),
        () => {
          /* the rows go without chips */
        }
      )
      .finally(() => {
        inflight.delete(repo)
        if (again.delete(repo)) get().load(repo)
      })
  }
}))

/** The names at each commit of `repo`, kept fresh while `active`; undefined until first read. */
export function useCommitRefs(repo: RepoState | null | undefined, active: boolean): RefMap | undefined {
  const load = useRefsStore((s) => s.load)
  const root = repo?.root
  const refs = useRefsStore((s) => (root === undefined ? undefined : s.byRepo[root]))
  useEffect(() => {
    if (!active || !repo || !repo.hasCommits) return
    // The first read goes at once, so the chips come with the rows.
    const delay = useRefsStore.getState().byRepo[repo.root] === undefined ? 0 : RELOAD_DELAY_MS
    const t = setTimeout(() => load(repo.root), delay)
    return () => clearTimeout(t)
  }, [active, repo, load])
  return refs
}
