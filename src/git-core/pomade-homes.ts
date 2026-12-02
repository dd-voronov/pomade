// Pomade — where each Pomade keeps its home and user data, and which ones a command targets. Two
// Pomades share a Mac: the packaged one (`stable`: `~/.pomade`, `…/Application Support/Pomade`) and
// one run from a source checkout (`dev`: `~/.pomade-dev`, `…/pomade-dev`); neither ever takes the
// other's. Shared by the main process, `pomade-git` and `bin/pomade` (src/cli), which runs this file
// under Node's type stripping: erasable TypeScript, node: built-ins only, no relative imports.

import { join, resolve } from 'node:path'

type Env = Readonly<Record<string, string | undefined>>

/** Which Pomade: the packaged one (`stable`) or one run from a source checkout (`dev`). */
export type Flavor = 'stable' | 'dev'

/** The other flavor. */
export function otherFlavor(flavor: Flavor): Flavor {
  return flavor === 'stable' ? 'dev' : 'stable'
}

/** A flavor's home folder: `~/.pomade` (stable) or `~/.pomade-dev` (dev). */
export function flavorHome(flavor: Flavor, home: string): string {
  return join(home, flavor === 'stable' ? '.pomade' : '.pomade-dev')
}

/** A flavor's user-data folder in Electron's `appData`: the packaged productName `Pomade`, or `pomade-dev`. */
export function flavorUserData(flavor: Flavor, appData: string): string {
  return join(appData, flavor === 'stable' ? 'Pomade' : 'pomade-dev')
}

/** Is `path` at or inside `place`; case-insensitive, as APFS is. */
function within(path: string, place: string): boolean {
  const p = resolve(path).toLowerCase()
  const root = resolve(place).toLowerCase()
  return p === root || p.startsWith(`${root}/`)
}

/** Is `path` at or inside the flavor's home or user-data folder. */
export function isFlavorsPlace(path: string, flavor: Flavor, home: string, appData: string): boolean {
  return within(path, flavorHome(flavor, home)) || within(path, flavorUserData(flavor, appData))
}

/**
 * The folder a command (`pomade`, `pomade-git`) targets for one flavor: the one `variable` names
 * (`POMADE_HOME` or `POMADE_USER_DATA`, set by a Pomade's terminal or its command shim), unless it
 * is the other flavor's — a terminal of the installed Pomade carries `POMADE_HOME=~/.pomade`, and a
 * dev command run there still targets the dev Pomade — else the flavor's own.
 */
function commandPlace(env: Env, variable: string, flavor: Flavor, home: string, appData: string, own: string): string {
  const value = env[variable]?.trim()
  return value && !isFlavorsPlace(value, otherFlavor(flavor), home, appData) ? value : own
}

/** The home a command targets: `POMADE_HOME` unless it is the other flavor's, else the flavor's. */
export function commandHome(env: Env, flavor: Flavor, home: string, appData: string): string {
  return commandPlace(env, 'POMADE_HOME', flavor, home, appData, flavorHome(flavor, home))
}

/** The user-data folder a command targets: `POMADE_USER_DATA` unless it is the other flavor's,
 *  else the flavor's. */
export function commandUserData(env: Env, flavor: Flavor, home: string, appData: string): string {
  return commandPlace(env, 'POMADE_USER_DATA', flavor, home, appData, flavorUserData(flavor, appData))
}

/** The Pomade a built command belongs to, by where its file is (`__dirname`): inside a packaged
 *  Pomade's app archive (`…/Resources/app.asar`, or an unpacked `…/Resources/app`) it is the
 *  stable one, so its shim in `~/.pomade/bin` targets that Pomade without `--stable`; anywhere else
 *  (a source checkout's `out/main`) the dev one — the packaged test of `app.isPackaged`. */
export function builtFlavor(dir: string): Flavor {
  return /[\\/]Resources[\\/]app(\.asar)?([\\/]|$)/.test(dir) ? 'stable' : 'dev'
}

/** Electron's `appData` on macOS, for a process that has no Electron (the commands). */
export function macAppData(home: string): string {
  return join(home, 'Library', 'Application Support')
}
