import { describe, expect, it } from 'vitest'

import { branchStamp, useGitPanelStore } from './git-panel-store'

const at = { head: 'a'.repeat(40), upstream: 'origin/main', ahead: 1, behind: 0 }

describe('branchStamp', () => {
  it('is null before the first commit', () => {
    expect(branchStamp({ ...at, head: null })).toBeNull()
  })

  it('changes on a commit, a push, a fetch and a new upstream — each reloads History and Not pushed', () => {
    const base = branchStamp(at)
    expect(branchStamp({ ...at, head: 'b'.repeat(40) })).not.toBe(base)
    expect(branchStamp({ ...at, ahead: 0 })).not.toBe(base)
    expect(branchStamp({ ...at, behind: 2 })).not.toBe(base)
    expect(branchStamp({ ...at, upstream: null, ahead: 0 })).not.toBe(branchStamp({ ...at, ahead: 0 }))
    expect(branchStamp({ ...at })).toBe(base)
  })
})

describe('revealRepo (T-320)', () => {
  it("drills the project into the repo, from the list or from another repo's view; other projects keep theirs", () => {
    const store = useGitPanelStore.getState()
    store.drill('p1', 'Repos/a')
    store.drill('p2', 'Repos/b')
    store.revealRepo('p1', 'Repos/c')
    store.revealRepo('p3', 'Repos/d')
    expect(useGitPanelStore.getState().drillByProject).toMatchObject({ p1: 'Repos/c', p2: 'Repos/b', p3: 'Repos/d' })
  })
})
