// Pomade — Option+Left / Option+Right move the shell's cursor by a word, as in macOS Terminal: the
// keys send `ESC b` / `ESC f`, the backward-word / forward-word that zsh's line editor, readline
// and the agent CLIs bind by default. xterm sends the modified-arrow sequences (`ESC [1;3D` /
// `ESC [1;3C`) for them, which a stock zsh does not bind, so the terminal view maps them itself.

/** The parts of a KeyboardEvent the mapping reads. */
export interface ArrowKey {
  type: string
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

/** What the key sends to the program instead of xterm's own sequence, or null to leave it to xterm.
 *  Only a bare Option+Left / Option+Right keydown maps; any other modifier with it keeps xterm's. */
export function optionArrowSequence(e: ArrowKey): string | null {
  if (e.type !== 'keydown' || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null
  if (e.key === 'ArrowLeft') return '\x1bb'
  if (e.key === 'ArrowRight') return '\x1bf'
  return null
}
