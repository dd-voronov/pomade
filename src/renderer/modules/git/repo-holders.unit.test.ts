import { describe, expect, it } from 'vitest'

import type { GitSnapshot, RepoState } from '@shared/git-state'
import { WORKSPACE_PROJECT_ID, type Project } from '@shared/types'
import { projectsHoldingRepos } from './repo-holders'

function repo(root: string, partial: Partial<RepoState> = {}): RepoState {
  return {
    root,
    name: root.split('/').pop() || 'ws',
    absPath: `/ws/${root}`,
    remoteUrl: null,
    branch: 'main',
    head: 'a'.repeat(40),
    upstream: null,
    ahead: 0,
    behind: 0,
    hasCommits: true,
    changes: [],
    ignored: [],
    ignoredHolders: [],
    ...partial
  }
}

const project = (id: string, rootPath: string): Project => ({ id, name: id, rootPath, visibleAgents: ['*'], order: 0 })

describe('projectsHoldingRepos', () => {
  const snapshot: GitSnapshot = { repos: [repo('Apps/quizlab'), repo('Projects/nora'), repo('Projects/nora/sub')] }
  const projects = [
    project('first', 'Projects/nora'),
    project('second', 'Projects/nora'),
    project('inside', 'Projects/nora/docs'),
    project('other', 'Apps/quizlab')
  ]

  it('every project whose Git panel lists the repo holds it — projects made from the same folder alike; the Workspace holds all', () => {
    expect(projectsHoldingRepos(snapshot, projects, ['Projects/nora'])).toEqual({
      [WORKSPACE_PROJECT_ID]: ['Projects/nora'],
      first: ['Projects/nora'],
      second: ['Projects/nora'],
      inside: ['Projects/nora']
    })
  })

  it('a nested repo is held by the projects at or above it, not by a project beside it', () => {
    expect(projectsHoldingRepos(snapshot, projects, ['Apps/quizlab', 'Projects/nora/sub'])).toEqual({
      [WORKSPACE_PROJECT_ID]: ['Apps/quizlab', 'Projects/nora/sub'],
      first: ['Projects/nora/sub'],
      second: ['Projects/nora/sub'],
      other: ['Apps/quizlab']
    })
  })

  it('a repo not discovered yet is held by the Workspace only; an enclosing repo is held unless it ignores the folder', () => {
    expect(projectsHoldingRepos(snapshot, projects, ['Projects/later'])).toEqual({ [WORKSPACE_PROJECT_ID]: ['Projects/later'] })
    const ws: GitSnapshot = { repos: [repo('', { ignored: [{ path: 'Projects', dir: true }] })] }
    expect(projectsHoldingRepos(ws, projects, [''])).toEqual({ [WORKSPACE_PROJECT_ID]: [''], other: [''] })
  })

  it('no roots → nobody', () => {
    expect(projectsHoldingRepos(snapshot, projects, [])).toEqual({})
  })
})
