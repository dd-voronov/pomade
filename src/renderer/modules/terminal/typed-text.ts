// Pomade — text that Pomade types into an agent's input without submitting it. A line break typed as a key
// submits the line, or runs it when the agent has left its shell; so several lines go in as one bracketed
// paste, and as a single line to a program that takes none.

import { plainText } from '@shared/message-text'

/** Whether the program in a terminal takes bracketed pastes now, from what it has written so far. */
export function takesBracketedPaste(output: string): boolean {
  let on = false
  for (const m of output.matchAll(/\[\?(?:\d+;)*2004(?:;\d+)*([hl])/g)) on = m[1] === 'h'
  return on
}

/** What to write to the terminal to type `text`: without control characters that would end the paste. */
export function typedText(text: string, bracketed: boolean): string {
  const plain = plainText(text)
  if (!plain.includes('\n')) return plain
  return bracketed ? `\x1b[200~${plain}\x1b[201~` : plain.replace(/\s*\n\s*/g, ' ')
}
