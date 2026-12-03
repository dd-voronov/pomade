import { describe, expect, it } from 'vitest'

import { canDrop, crossesBoundary } from './filetree-ops'

describe('crossesBoundary', () => {
  it('is false inside the workspace and between outside folders', () => {
    expect(crossesBoundary('notes/a.md', 'docs')).toBe(false)
    expect(crossesBoundary('notes/a.md', '')).toBe(false)
    expect(crossesBoundary('/Users/me/vault/a.md', '/Users/me/vault/b')).toBe(false)
    expect(crossesBoundary('/Users/me/vault/a.md', '/Volumes/Backup/notes')).toBe(false)
  })

  it('is true from the workspace to an outside folder and back', () => {
    expect(crossesBoundary('notes/a.md', '/Users/me/vault')).toBe(true)
    expect(crossesBoundary('/Users/me/vault/a.md', 'notes')).toBe(true)
    expect(crossesBoundary('/Users/me/vault/a.md', '')).toBe(true)
  })
})

describe('canDrop', () => {
  it('accepts a move into another folder on the same side', () => {
    expect(canDrop('notes/a.md', 'docs')).toBe(true)
    expect(canDrop('notes/a.md', '')).toBe(true)
    expect(canDrop('/Users/me/vault/a/x.md', '/Users/me/vault/b')).toBe(true)
    expect(canDrop('/Users/me/vault/a/x.md', '/Users/me/vault')).toBe(true)
    expect(canDrop('/Users/me/vault/a/x.md', '/Users/me/other')).toBe(true)
  })

  it('refuses its own folder, itself and its own subtree', () => {
    expect(canDrop('notes/a.md', 'notes')).toBe(false)
    expect(canDrop('notes', 'notes')).toBe(false)
    expect(canDrop('notes', 'notes/sub')).toBe(false)
    expect(canDrop('/Users/me/vault/a/x.md', '/Users/me/vault/a')).toBe(false)
    expect(canDrop('/Users/me/vault/a', '/Users/me/vault/a/deep')).toBe(false)
  })

  it('refuses a move across the workspace boundary, either way', () => {
    expect(canDrop('notes/a.md', '/Users/me/vault')).toBe(false)
    expect(canDrop('/Users/me/vault/a.md', 'notes')).toBe(false)
    expect(canDrop('/Users/me/vault/a.md', '')).toBe(false)
  })
})
