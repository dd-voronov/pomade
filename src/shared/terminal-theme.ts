// Pomade — which of a program's questions to its terminal main answers itself (`main/terminal-theme.ts`),
// so the terminal's view leaves them alone: the text, background and cursor colours (OSC 10, 11, 12) and
// whether the terminal can report a change of the theme (DECRQM of mode 2031).

/** The view's own answer to one of them, as xterm emits it: one answer, whole. */
const VIEW_ANSWER = /^\x1b(?:\]1[012];rgb:[\da-f/]+\x1b\\|\[\?2031;\d\$y)$/

/** True for an answer of the view's that main has given already. */
export function mainAnswered(data: string): boolean {
  return VIEW_ANSWER.test(data)
}
