// Pomade e2e — throwaway folders (CONVENTIONS "Tests": every temp folder a test creates is removed
// in teardown, on failure too). Every folder a spec or fixture makes comes from `tempDir`, which
// records it; when the worker process exits, every recorded folder still there is removed — so a
// failed `beforeAll`, a test that times out before its `afterAll` cleanup, or a forgotten cleanup
// leaves nothing behind. Specs still remove their own folders in teardown; this is the backstop.
// The suite-wide check that nothing was left is `leftovers.ts` (Playwright's global setup): it
// points the OS temp dir at the run's own temp root, and a folder made anywhere else (the home
// folder) carries the run's id in its name, so the check tells this run's folders from another's.

import { rmSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The env var that carries the run's id from the leftovers check to the workers. */
export const RUN_ID_ENV = 'POMADE_TEST_RUN_ID'

const made = new Set<string>()

/** A fresh folder `<parent>/<prefix>XXXXXX` (parent: the OS temp dir — the run's temp root),
 *  removed at the latest when this worker exits. Outside the OS temp dir the name carries the run's
 *  id: `<parent>/<prefix><run id>-XXXXXX`. */
export async function tempDir(prefix: string, parent: string = tmpdir()): Promise<string> {
  const runId = process.env[RUN_ID_ENV]
  const name = runId && parent !== tmpdir() ? `${prefix}${runId}-` : prefix
  const dir = await mkdtemp(join(parent, name))
  made.add(dir)
  return dir
}

process.on('exit', () => {
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    } catch {
      // A folder that cannot go now is reported by the suite's leftovers check.
    }
  }
})
