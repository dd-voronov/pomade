// Pomade — T-411 the order in which app backends stop (docs/HOST-API.md §2 "Backends"). Pure.
//
// An app that calls another one's API may have a last word for it, so the one that calls stops first:
// a backend is told to stop once every backend that calls it, directly or through others, has exited.
// The manifests' `calls` say who calls whom. Apps that call each other in a circle have no first one:
// they stop together, after the ones that call into the circle.

import { BACKEND_STOP_GRACE_MAX_MS } from 'pomade-kit/protocol'

/** How long a backend waits for the ones that call it before it is told to stop anyway. Each then has
 *  its own time, so a stop of any number of backends takes at most this and the longest such time. */
export const STOP_ORDER_MAX_MS = BACKEND_STOP_GRACE_MAX_MS
/** Quit goes on without a process that is still there this long after its SIGKILL. */
const KILL_SLACK_MS = 2000
/** The longest the quit waits for the backends, whatever they do. */
export const STOP_ALL_MAX_MS = STOP_ORDER_MAX_MS + BACKEND_STOP_GRACE_MAX_MS + KILL_SLACK_MS

/** Everything `id` calls, through others too, among the apps in `calls`. */
function reach(id: string, calls: ReadonlyMap<string, readonly string[]>): Set<string> {
  const seen = new Set<string>()
  const queue = [id]
  while (queue.length > 0) {
    for (const next of calls.get(queue.pop()!) ?? []) {
      if (!calls.has(next) || seen.has(next)) continue
      seen.add(next)
      queue.push(next)
    }
  }
  return seen
}

/** Stop every app in `calls` (each with the apps it calls), callers first; resolves once each `stop`
 *  has. When `hurry` resolves, the ones still waiting for their callers are told at once. */
export async function stopCallersFirst(
  calls: ReadonlyMap<string, readonly string[]>,
  stop: (id: string) => Promise<void>,
  hurry: Promise<void>
): Promise<void> {
  const reached = new Map([...calls.keys()].map((id) => [id, reach(id, calls)] as const))
  const stopped = new Map<string, Promise<void>>()
  const run = (id: string): Promise<void> => {
    let p = stopped.get(id)
    if (!p) {
      const callers = [...calls.keys()].filter((c) => reached.get(c)!.has(id) && !reached.get(id)!.has(c))
      p = Promise.race([Promise.all(callers.map(run)), hurry]).then(() => stop(id))
      stopped.set(id, p)
    }
    return p
  }
  await Promise.all([...calls.keys()].map(run))
}
