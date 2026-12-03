// Pomade — the file tree's in-place rename: which part of a name starts selected, and which names
// are refused before anything reaches the disk. Pure; the disk's own refusals (a sibling with
// that name) come back from the rename call.

/** The range selected when the rename input opens: a file's name before its extension; a folder,
 *  a dotfile or a name without an extension whole. */
export function renameSelection(name: string, kind: 'file' | 'dir'): readonly [number, number] {
  const dot = name.lastIndexOf('.')
  return kind === 'file' && dot > 0 ? [0, dot] : [0, name.length]
}

/** Why `name` (as typed) cannot be an entry's new name, or null when it can. */
export function entryNameError(name: string): string | null {
  const trimmed = name.trim()
  if (!trimmed) return 'Enter a name'
  if (trimmed.includes('/')) return `A name can't contain "/"`
  if (trimmed === '.' || trimmed === '..') return `"${trimmed}" is not a valid name`
  return null
}
