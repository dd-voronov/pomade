// Pomade — the main process's own inputs (`main-inputs-core.ts`), taken once by `takeInputs` — the
// first statement `index.ts` runs, before any service reads the environment or spawns anything:
// main's `POMADE_MAIN_*` inputs move out of `process.env` into `mainEnv()`, every other inherited
// `POMADE_*` but the test hooks is dropped, PATH loses the other flavor's command folder, and inputs
// that are the other flavor's home or user data end the process (exit 1).

import { app } from 'electron'
import { homedir } from 'node:os'

import { macAppData, type Flavor } from '../git-core/pomade-homes'
import { MAIN_ENV, crossFlavorInput, stableWorkspaceIs, stripOtherBin, takeMainInputs } from './main-inputs-core'

type Env = Readonly<Record<string, string | undefined>>

let taken: Env | null = null

/** Which Pomade this is: a packaged one is the stable one. */
export function mainFlavor(): Flavor {
  return app.isPackaged ? 'stable' : 'dev'
}

/** Take main's inputs out of the environment, once (see the file header). */
export function takeInputs(): void {
  if (taken) return
  const inputs = takeMainInputs(process.env)
  if (process.env.PATH !== undefined) process.env.PATH = stripOtherBin(process.env.PATH, mainFlavor(), homedir())
  // Electron's appData, and the one the commands assume (`$HOME`-based; they differ only when HOME
  // is not the account's home).
  const refusal = [app.getPath('appData'), macAppData(homedir())]
    .map((appData) => crossFlavorInput(inputs, mainFlavor(), homedir(), appData))
    .find((r) => r !== null)
  if (refusal) {
    console.error(refusal)
    process.exit(1)
  }
  taken = { ...process.env, ...inputs }
}

/** The environment main reads its configuration from: its own (inherited `POMADE_*` dropped) plus
 *  its `POMADE_MAIN_*` inputs, which nothing it spawns inherits. */
export function mainEnv(): Env {
  if (!taken) throw new Error('main-inputs: read before takeInputs()')
  return taken
}

/** What `resolveRoot` returns for a workspace this Pomade refuses (`refusesWorkspace`): the caller
 *  ends the process with exit code 1 before anything starts. */
export const REFUSED = Symbol('refused')

/**
 * Whether this Pomade refuses to open `root`: a dev Pomade never opens the installed Pomade's
 * workspace (what `~/.pomade/workspace` names), whether its input or `app.json` names it, unless
 * `POMADE_ALLOW_STABLE_WORKSPACE=1`. Says why on stderr.
 */
export async function refusesWorkspace(root: string): Promise<boolean> {
  if (mainFlavor() !== 'dev' || mainEnv()[MAIN_ENV.allowStableWorkspace] === '1') return false
  const stable = await stableWorkspaceIs(root, homedir())
  if (!stable) return false
  console.error(
    `Pomade (dev): refused the workspace ${root} — the installed Pomade's (${stable}). ` +
      `Set ${MAIN_ENV.workspace} to another folder, or ${MAIN_ENV.allowStableWorkspace}=1 to open it anyway; quitting.`
  )
  return true
}
