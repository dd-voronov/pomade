// Copied from Infinitary (MIT, see ../../LICENSE):
// src/core/browser/commandWords.ts at commit 205dcebba.
// Differs from the source: The command's name is the caller's, not the environment's.
// The docs/ paths and INF- numbers in the comments are Infinitary's.

/**
 * The words a crewmate reads name its browser by the command it runs
 * (docs/task-browser.md, "What a crewmate has"). Whoever starts the browsers
 * gives that command's name; every answer, refusal and wake that says how to
 * look again, open a page or stop the browser writes it through this.
 */
export type CommandWords = (args?: string) => string;

export function commandWords(name: string): CommandWords {
  return (args) => `\`${args ? `${name} ${args}` : name}\``;
}
