import { describe, expect, it } from 'vitest'

import { openFolderInFiles } from './open-folder'

describe('openFolderInFiles', () => {
  const ws = '/Users/me/work'

  it('a folder the project’s tree shows: its workspace-relative path', () => {
    expect(openFolderInFiles(`${ws}/Projects/quizlab/.claude/worktrees/t1`, ws, 'Projects/quizlab')).toBe('Projects/quizlab/.claude/worktrees/t1')
    expect(openFolderInFiles(`${ws}/Projects/quizlab`, ws, 'Projects/quizlab')).toBe('Projects/quizlab')
    expect(openFolderInFiles(`${ws}/Services/mcp`, ws, '')).toBe('Services/mcp')
  })

  it('a project’s .pomade/worktrees, which the tree hides: Finder', () => {
    expect(openFolderInFiles(`${ws}/Projects/quizlab/.pomade/worktrees/quizlab/fix`, ws, 'Projects/quizlab')).toBeNull()
    expect(openFolderInFiles(`${ws}/.pomade/worktrees/workspace/fix`, ws, '')).toBeNull()
  })

  it('outside the project or the workspace: Finder', () => {
    expect(openFolderInFiles(`${ws}/Projects/other/x`, ws, 'Projects/quizlab')).toBeNull()
    expect(openFolderInFiles(`${ws}/Projects/quizlab2`, ws, 'Projects/quizlab')).toBeNull()
    expect(openFolderInFiles('/Users/me/.pomade/worktrees/quizlab/fix', ws, '')).toBeNull()
    expect(openFolderInFiles(`${ws}/Projects/quizlab`, null, 'Projects/quizlab')).toBeNull()
  })
})
