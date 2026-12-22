// Pomade — T-385: the pure half of a background agent's first prompt (`background-start.ts`): whose turn
// it is in a folder.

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
