// Pomade — text that goes into an agent's input box as if typed. Pure; main writes it, a message to submit
// and text to leave unsent alike (`main/agent-submit.ts`).

/** `text` with `\n` line breaks and no other control characters: one could end a paste, or act as a key. */
export function plainText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/(?![\n\t])\p{Cc}/gu, '')
}

/** What to write to an agent's terminal to submit `text` as one message: one bracketed paste, its line
 *  breaks inside, and the Enter — in one write, so nothing can come between them. The blanks around the
 *  text go, as the agent drops them. A space keeps two texts a message: before a leading "!", which would
 *  turn on the agent's shell mode and run the text as a command, and after a trailing "\", which would
 *  take the Enter as a line break. */
export function messageKeys(text: string): string {
  const message = plainText(text).trim()
  return `\x1b[200~${message.startsWith('!') ? ' ' : ''}${message}${message.endsWith('\\') ? ' ' : ''}\x1b[201~\r`
}

/** What to write to an agent's terminal to type `text` into its input box without submitting it: one
 *  bracketed paste, its line breaks and its blanks kept. A space before a leading "!" keeps it text. */
export function draftKeys(text: string): string {
  const draft = plainText(text)
  return `\x1b[200~${draft.startsWith('!') ? ' ' : ''}${draft}\x1b[201~`
}
