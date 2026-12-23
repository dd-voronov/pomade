// Pomade — T-424 opening Pomade while it quits. macOS starts no second copy of an app that still
// runs: a click on the Dock icon, `open -a Pomade` or an app that opens Pomade for its work reaches the
// one that quits, as Electron's `activate`. That Pomade notes it and, once it has ended, starts again
// (by the exit deadline's watchdog, exit-deadline.ts). Pure.

import type { LaunchSpec } from './app-commands-core'
import { MAIN_ENV } from './main-inputs-core'

/** How long after macOS announced a logout, restart or shutdown a quit still counts as part of it. An
 *  app that holds a logout up that long has made macOS give it up. */
export const POWER_OFF_MS = 5 * 60_000

/** Whether a Pomade that ends at `now` starts again: it was asked to open during its quit, and the Mac
 *  is not logging out or going down. */
export function startsAgain(openAsked: boolean, powerOffAt: number | null, now: number): boolean {
  return openAsked && (powerOffAt === null || Math.abs(now - powerOffAt) > POWER_OFF_MS)
}

/** The command that starts this Pomade again, on the workspace it has open. `spec` is how it is
 *  started from anywhere (`launchSpec`). `open` hands its own environment on to the app, so it gets
 *  none: the new Pomade has the one macOS gives an app. A dev or test Pomade is started directly, with
 *  this one's environment and its own inputs, without what belongs to its dev server or runtime. */
export function reopenCommand(
  spec: LaunchSpec,
  env: Readonly<Record<string, string | undefined>>,
  root: string | null
): LaunchSpec {
  if (spec.argv[0] === '/usr/bin/open') return { argv: spec.argv, env: {} }
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && !k.startsWith('POMADE_') && !k.startsWith('ELECTRON_')) out[k] = v
  }
  Object.assign(out, spec.env)
  if (root) out[MAIN_ENV.workspace] = root
  return { argv: spec.argv, env: out }
}
