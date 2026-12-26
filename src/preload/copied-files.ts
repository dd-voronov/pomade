// Pomade — E-060: the files last copied in the file tree, and the text that stands for them on the system
// clipboard. A copy in another app replaces that text, so the two no longer match; a copy in Pomade, which may be
// of the very same text (Copy full path), forgets them. So the latest copy is always the one that is pasted.

export interface CopiedFiles {
  /** Remember `paths`; answers the text for the clipboard, a path to a line. */
  put(paths: string[]): string
  forget(): void
  /** The files `text` stands for; null when it is only text. */
  of(text: string): string[] | null
}

export function createCopiedFiles(): CopiedFiles {
  let copied: { text: string; paths: string[] } | null = null
  return {
    put(paths) {
      copied = { text: paths.join('\n'), paths }
      return copied.text
    },
    forget() {
      copied = null
    },
    of: (text) => (copied?.text === text ? copied.paths : null)
  }
}
