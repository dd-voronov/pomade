import { describe, expect, it } from 'vitest'

import { entryNameError, renameSelection } from './entry-name'

describe('renameSelection', () => {
  it('selects a file name before its last extension', () => {
    expect(renameSelection('notes.md', 'file')).toEqual([0, 5])
    expect(renameSelection('archive.tar.gz', 'file')).toEqual([0, 11])
  })

  it('selects the whole name of a folder, a dotfile or a name without an extension', () => {
    expect(renameSelection('v1.2', 'dir')).toEqual([0, 4])
    expect(renameSelection('.gitignore', 'file')).toEqual([0, 10])
    expect(renameSelection('Makefile', 'file')).toEqual([0, 8])
  })
})

describe('entryNameError', () => {
  it('accepts ordinary names, surrounding spaces ignored', () => {
    expect(entryNameError('notes.md')).toBeNull()
    expect(entryNameError('  .env  ')).toBeNull()
    expect(entryNameError('a..b')).toBeNull()
  })

  it('refuses an empty name, a slash, and the dot names', () => {
    expect(entryNameError('')).toBe('Enter a name')
    expect(entryNameError('   ')).toBe('Enter a name')
    expect(entryNameError('sub/notes.md')).toBe(`A name can't contain "/"`)
    expect(entryNameError('.')).toBe('"." is not a valid name')
    expect(entryNameError(' .. ')).toBe('".." is not a valid name')
  })
})
