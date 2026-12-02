// Pomade — the main process's own inputs, the pure part (docs/contracts/test-hooks.md "Main
// inputs"). A Pomade exports `POMADE_*` variables to its terminals, backends and commands
// (`POMADE_HOME`, `POMADE_WORKSPACE`, `POMADE_TAB_ID`, the client identity); a Pomade started from
// one of those inherits them. The main process therefore never reads them: its own configuration
// comes from `POMADE_MAIN_*` variables, which no Pomade exports. At start it takes those out of its
// environment and drops every other inherited `POMADE_*` but its test hooks, so nothing it spawns
// inherits either; it strips the other flavor's command folder from PATH; and it refuses inputs that
// are the other flavor's places, and — a dev Pomade — the installed Pomade's workspace. No Electron:
// `main-inputs.ts` applies it.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

import { flavorHome, isFlavorsPlace, otherFlavor, type Flavor } from '../git-core/pomade-homes'

/** The variables main takes its configuration from. */
export const MAIN_ENV = {
  /** Its home (`bin/`, `workspace`, `host.json`) instead of `~/.pomade` / `~/.pomade-dev`. */
  home: 'POMADE_MAIN_HOME',
  /** The workspace root to open instead of `app.json`'s. */
  workspace: 'POMADE_MAIN_WORKSPACE',
  /** Its user-data folder instead of `Pomade` / `pomade-dev` in appData. */
  userData: 'POMADE_MAIN_USER_DATA',
  /** The rc file the PATH line goes in, instead of `${ZDOTDIR:-~}/.zprofile`. */
  shellRc: 'POMADE_MAIN_SHELL_RC',
  /** Where always-on backends' plists go, instead of `~/Library/LaunchAgents`. */
  launchAgents: 'POMADE_MAIN_LAUNCH_AGENTS',
  /** Their label prefix, instead of the flavor's. */
  launchdPrefix: 'POMADE_MAIN_LAUNCHD_PREFIX',
  /** `1`: a dev Pomade may open the installed Pomade's workspace. */
  allowStableWorkspace: 'POMADE_ALLOW_STABLE_WORKSPACE'
} as const

const MAIN_ENV_NAMES = new Set<string>(Object.values(MAIN_ENV))

/** The `POMADE_*` variables main keeps in its environment: its test hooks, which it reads where
 *  they are used and passes on like any other variable. */
const KEPT_HOOKS = new Set(['POMADE_DEV_APPS', 'POMADE_BUNDLED_APPS', 'POMADE_PICK_ROOT', 'POMADE_PICK_PATH'])

function keptHook(name: string): boolean {
  return name.startsWith('POMADE_TEST_') || KEPT_HOOKS.has(name)
}

/** The names a test run may pass instead of `MAIN_ENV`'s (the family apps' e2e launch Pomade with
 *  them); `POMADE_MAIN_*` wins. Outside a test run they are a Pomade terminal's, never main's. */
const TEST_NAMES: Readonly<Record<string, string>> = {
  POMADE_HOME: MAIN_ENV.home,
  POMADE_WORKSPACE: MAIN_ENV.workspace,
  POMADE_USER_DATA: MAIN_ENV.userData
}

/** Main's inputs, by variable name: `MAIN_ENV`'s that were set (non-blank). */
export type MainInputs = Readonly<Record<string, string>>

/**
 * Take main's inputs out of `env` and drop every other `POMADE_*` in it but the test hooks —
 * whatever a Pomade exported to the terminal or client this one was started from. Under
 * `NODE_ENV=test` `POMADE_HOME`, `POMADE_WORKSPACE` and `POMADE_USER_DATA` stand in for an absent
 * `POMADE_MAIN_*` input (`TEST_NAMES`), and are dropped all the same. Mutates `env`.
 */
export function takeMainInputs(env: Record<string, string | undefined>): MainInputs {
  const inputs: Record<string, string> = {}
  const testNames: Record<string, string> = {}
  const test = env.NODE_ENV === 'test'
  for (const name of Object.keys(env)) {
    if (!name.startsWith('POMADE_') || keptHook(name)) continue
    const value = env[name]
    if (value?.trim()) {
      if (MAIN_ENV_NAMES.has(name)) inputs[name] = value
      else if (test && TEST_NAMES[name]) testNames[TEST_NAMES[name]] = value
    }
    delete env[name]
  }
  return { ...testNames, ...inputs }
}

/** `path` without the other flavor's command folder (`<home>/bin`): a dev Pomade started from an
 *  installed Pomade's terminal never hands that Pomade's commands to its own terminals, backends and
 *  login items. Case-insensitive, as APFS is; every other entry kept as it was. */
export function stripOtherBin(path: string | undefined, flavor: Flavor, home: string): string | undefined {
  if (path === undefined) return undefined
  const other = resolve(flavorHome(otherFlavor(flavor), home), 'bin').toLowerCase()
  return path
    .split(':')
    .filter((entry) => entry === '' || resolve(entry).toLowerCase() !== other)
    .join(':')
}

/** Why main must not start with these inputs: a home or user-data folder that is the other flavor's
 *  (the stable Pomade's for a dev one, and the other way round). null when none is. */
export function crossFlavorInput(inputs: MainInputs, flavor: Flavor, home: string, appData: string): string | null {
  const other = otherFlavor(flavor)
  for (const name of [MAIN_ENV.home, MAIN_ENV.userData]) {
    const value = inputs[name]
    if (value && isFlavorsPlace(value, other, home, appData)) {
      return `Pomade (${flavor}): refused ${name}=${value} — it is the ${other} Pomade's; quitting.`
    }
  }
  return null
}

async function real(path: string): Promise<string> {
  return fs.realpath(path).catch(() => resolve(path))
}

/** The installed Pomade's workspace — what its pointer (`~/.pomade/workspace`) names — when `root`
 *  is it (realpaths compared); null otherwise, and when there is no pointer. */
export async function stableWorkspaceIs(root: string, home: string): Promise<string | null> {
  const pointer = (await fs.readFile(join(flavorHome('stable', home), 'workspace'), 'utf8').catch(() => '')).trim()
  if (!pointer) return null
  return (await real(pointer)) === (await real(root)) ? pointer : null
}
