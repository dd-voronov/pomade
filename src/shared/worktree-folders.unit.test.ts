import { describe, expect, it } from 'vitest'

import { isWorktreesPath, worktreesExcludeLine, worktreesParent, worktreesProject } from './worktree-folders'

describe('worktreesProject', () => {
  const projects = ['Projects/quizlab', 'Projects/quizlab/site', 'Apps/notes', '']

  it('is the innermost project whose folder holds the repo', () => {
    expect(worktreesProject(projects, 'Projects/quizlab')).toBe('Projects/quizlab')
    expect(worktreesProject(projects, 'Projects/quizlab/libs/core')).toBe('Projects/quizlab')
    expect(worktreesProject(projects, 'Projects/quizlab/site')).toBe('Projects/quizlab/site')
    expect(worktreesProject(projects, 'Projects/quizlab/site/blog')).toBe('Projects/quizlab/site')
  })

  it('is the Workspace project when no project holds it, by whole path segments', () => {
    expect(worktreesProject(projects, '')).toBe('')
    expect(worktreesProject(projects, 'Projects/quizlab2')).toBe('')
    expect(worktreesProject(projects, 'Projects')).toBe('')
    expect(worktreesProject([], 'Projects/quizlab')).toBe('')
  })
})

describe('worktreesParent', () => {
  const projects = ['Projects/quizlab', 'Apps/notes']

  it('a repo that is the project folder: its folder name', () => {
    expect(worktreesParent(projects, 'Projects/quizlab', 'quizlab')).toBe('Projects/quizlab/.pomade/worktrees/quizlab')
  })

  it('a repo inside the project: its path in the project, so same-named repos never collide', () => {
    expect(worktreesParent(projects, 'Projects/quizlab/libs/core', 'core')).toBe('Projects/quizlab/.pomade/worktrees/libs/core')
    expect(worktreesParent(projects, 'Projects/quizlab/apps/core', 'core')).toBe('Projects/quizlab/.pomade/worktrees/apps/core')
  })

  it('no project holds it: the workspace folder', () => {
    expect(worktreesParent(projects, 'Services/mcp', 'mcp')).toBe('.pomade/worktrees/Services/mcp')
    expect(worktreesParent(projects, '', 'workspace')).toBe('.pomade/worktrees/workspace')
  })
})

describe('isWorktreesPath', () => {
  it('a worktrees folder at any project, and what is inside it', () => {
    for (const p of [
      '.pomade/worktrees',
      '.pomade/worktrees/workspace/fix',
      'Projects/quizlab/.pomade/worktrees',
      'Projects/quizlab/.pomade/worktrees/quizlab/fix/README.md'
    ]) {
      expect(isWorktreesPath(p), p).toBe(true)
    }
  })

  it('nothing else, by whole path segments', () => {
    for (const p of [
      '',
      '.pomade',
      'Projects/quizlab/.pomade',
      'Projects/quizlab/.pomade/worktrees2',
      'Projects/x.pomade/worktrees',
      'pomade/worktrees',
      '.claude/worktrees/a'
    ]) {
      expect(isWorktreesPath(p), p).toBe(false)
    }
  })
})

describe('worktreesExcludeLine', () => {
  it('anchored at the repository root', () => {
    expect(worktreesExcludeLine('')).toBe('/.pomade/worktrees/')
    expect(worktreesExcludeLine('Projects/quizlab')).toBe('/Projects/quizlab/.pomade/worktrees/')
  })

  it('glob characters in a folder name are escaped; spaces stay', () => {
    expect(worktreesExcludeLine('Projects/[draft] notes*?')).toBe('/Projects/\\[draft\\] notes\\*\\?/.pomade/worktrees/')
    expect(worktreesExcludeLine('a\\b')).toBe('/a\\\\b/.pomade/worktrees/')
  })
})
