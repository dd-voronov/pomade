// Pomade — T-385: the pure half of a background agent's first prompt (`background-start.ts`): when the
// agent takes it, and whose turn it is in a folder.

import { takesBracketedPaste } from '../terminal/typed-text'

/** The shell's marker for the command it is about to run; the agent's own output follows it. */
const EXEC_MARKER = '\x1b]7879;pomade:exec;'
/** An agent that has drawn something and never turns bracketed pastes on is taken as ready after this. */
const NO_PASTE_MODE_MS = 3000
/** An agent that shows nothing at all is taken as ready after this. */
const SILENT_MS = 30_000

/** What the agent has written since its command was run; '' while the shell is still starting. */
export function agentOutput(buffer: string): string {
  const at = buffer.lastIndexOf(EXEC_MARKER)
  if (at < 0) return ''
  const end = buffer.indexOf('\x07', at)
  return end < 0 ? '' : buffer.slice(end + 1)
}

/** Whether an agent launched `sinceLaunch` ms ago, which first wrote something `sinceOutput` ms ago
 *  (null: nothing yet), takes a prompt now. Never while a dialog is on its screen. */
export function takesPrompt(at: { output: string; sinceLaunch: number; sinceOutput: number | null; needsYou: boolean }): boolean {
  if (at.needsYou) return false
  if (at.sinceOutput === null) return at.sinceLaunch >= SILENT_MS
  return takesBracketedPaste(at.output) || at.sinceOutput >= NO_PASTE_MODE_MS
}

/** folder → the last background prompt queued there. */
const turns = new Map<string, Promise<unknown>>()

/** Run `task` once every earlier one for `folder` is done. */
export async function inTurn<T>(folder: string, task: () => Promise<T>): Promise<T> {
  const turn = (turns.get(folder) ?? Promise.resolve()).then(task)
  const done = turn.catch(() => undefined)
  turns.set(folder, done)
  try {
    return await turn
  } finally {
    if (turns.get(folder) === done) turns.delete(folder)
  }
}
