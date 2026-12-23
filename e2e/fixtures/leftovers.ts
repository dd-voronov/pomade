// Pomade e2e — the leftovers check (Playwright global setup + teardown; CONVENTIONS "Tests"). A run
// judges only the folders it made itself, so runs started at the same time from other checkouts
// never fail it, and a folder one of its own specs leaves behind fails it the run it starts:
//   - Before the run it makes the run's own temp root, `/tmp/pomade-e2e-<run id>`, and points
//     `TMPDIR` at it. Workers inherit it, and every app, CLI and helper they spawn over
//     `...process.env` inherits it from them, so `os.tmpdir()` — and every `tempDir` — lands there.
//     `/tmp` rather than the per-user temp dir (`/var/folders/…/T`, 26 bytes longer) keeps the unix
//     socket paths under a user-data folder in the root within macOS's limit, and keeps the
//     raw-vs-canonical path difference (`/tmp` → `/private/tmp`) the specs pin.
//   - The shells the apps open read the root's `shell/` (`ZDOTDIR`), never the user's own rc files: those
//     make a test depend on the machine, and every shell of every app would write, and wait for the lock
//     of, the user's one `~/.zsh_history`. Each worker has a history of its own there. A spec that needs
//     another rc file passes its own `ZDOTDIR`.
//   - A folder a spec makes in the home folder carries the run id in its name (`tempDir`).
// After the run, any `pomade-*` folder still in the root, or any home test folder with this run's
// id, fails the run with its name; then the root is removed, and a root that cannot be removed fails
// the run too.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

import { RUN_ID_ENV } from './temp'

const ROOT_PREFIX = '/tmp/pomade-e2e-'

/** The home folder's test folders of the run `runId` (`tempDir` names them `<prefix><runId>-…`). */
function homeFolders(runId: string): string[] {
  try {
    return readdirSync(homedir())
      .filter((n) => /^\.?pomade-/.test(n) && n.includes(`-${runId}-`))
      .map((n) => join(homedir(), n))
  } catch {
    return []
  }
}

function pomadeFolders(root: string): string[] {
  try {
    return readdirSync(root)
      .filter((n) => n.startsWith('pomade-'))
      .map((n) => join(root, n))
  } catch {
    return []
  }
}

export default function globalSetup(): () => void {
  const root = mkdtempSync(ROOT_PREFIX)
  const runId = basename(root).slice(basename(ROOT_PREFIX).length)
  process.env.TMPDIR = root
  const shell = join(root, 'shell')
  mkdirSync(shell)
  // Playwright sets TEST_WORKER_INDEX in each worker, and an app hands its environment to its shells.
  writeFileSync(join(shell, '.zshrc'), 'HISTFILE="$ZDOTDIR/history-$TEST_WORKER_INDEX"\n')
  process.env.ZDOTDIR = shell
  process.env[RUN_ID_ENV] = runId
  return () => {
    const problems: string[] = []
    const inRoot = pomadeFolders(root)
    if (inRoot.length > 0) {
      problems.push(
        `this run left ${inRoot.length} folder(s) in its temp root (removed with the root now) — make the ` +
          `spec or fixture that creates each remove it (tempDir in e2e/fixtures/temp.ts):\n  ${inRoot.join('\n  ')}`
      )
    }
    const inHome = homeFolders(runId)
    if (inHome.length > 0) {
      problems.push(
        `this run left ${inHome.length} folder(s) in the home folder — make the spec that creates each ` +
          `remove it:\n  ${inHome.join('\n  ')}`
      )
    }
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // Reported below.
    }
    if (existsSync(root)) {
      problems.push(`its temp root could not be removed — a process of this run may still write there: ${root}`)
    }
    if (problems.length > 0) {
      throw new Error(`e2e leftovers check (e2e/fixtures/leftovers.ts): ${problems.join('\n')}`)
    }
  }
}
