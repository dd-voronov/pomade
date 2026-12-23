// Pomade — E-028 commands on PATH, the pure part (docs/HOST-API.md §2 "Commands"): where this
// Pomade's home is, what a command shim says, the launch record, and what Pomade's own terminals get
// in their environment. No fs, no Electron — `app-commands.ts` does the writing; the shell-rc PATH
// line is `shell-path-line.ts`.

import { join, resolve } from 'node:path'

import { HOME_FILES, POMADE_ENV, type LaunchSpec } from 'pomade-kit/protocol'

import { flavorHome, type Flavor } from '../git-core/pomade-homes'
import { MAIN_ENV } from './main-inputs-core'
import { refusedUnderTest } from './owner-paths'
import { shQuote } from './shell-path-line'

/** Every file Pomade writes into its command folder starts with this line after the shebang;
 *  Pomade removes only files that carry it. */
export const SHIM_MARKER = '# Pomade command shim'

/**
 * This Pomade's home (command folder, workspace pointer, host record): `POMADE_MAIN_HOME`, else
 * `~/.pomade` for the stable (packaged) Pomade and `~/.pomade-dev` for a dev one — so a dev Pomade
 * never shadows the stable one's commands. `env` is main's (`main-inputs.ts#mainEnv`): the
 * `POMADE_HOME` a Pomade's terminal carries is never read. Under test only `POMADE_MAIN_HOME`, and
 * never the Owner's real home (`owner-paths.ts`); otherwise null (off).
 */
export function resolvePomadeHome(env: Readonly<Record<string, string | undefined>>, flavor: Flavor, home: string): string | null {
  const override = env[MAIN_ENV.home]?.trim() ? env[MAIN_ENV.home] : undefined
  if (env.NODE_ENV === 'test') return override && !refusedUnderTest(env, MAIN_ENV.home, override, home) ? override : null
  if (override) return override
  return flavorHome(flavor, home)
}

export interface ShimSpec {
  /** What the comment says it runs: `pomade-planner (app pomade-planner)`. */
  label: string
  /** Environment set for the command. */
  env: Record<string, string>
  /** The program and its fixed arguments. */
  argv: string[]
  /** T-410 — run instead of the last of `argv` (the entry) once that file is gone. */
  fallbackEntry?: string
}

/** A command shim: sets the command's identity, then execs the program with the user's arguments. */
export function shimText(spec: ShimSpec): string {
  const assigns = Object.entries(spec.env)
    .map(([k, v]) => `${k}=${shQuote(v)}`)
    .join(' ')
  const entry = spec.argv[spec.argv.length - 1]
  return [
    '#!/bin/sh',
    `${SHIM_MARKER} — ${spec.label}. Written by Pomade; rewritten whenever its apps change.`,
    ...(spec.fallbackEntry !== undefined
      ? [`[ -f ${shQuote(entry)} ] || ${assigns} exec ${[...spec.argv.slice(0, -1), spec.fallbackEntry].map(shQuote).join(' ')} "$@"`]
      : []),
    `${assigns} exec ${spec.argv.map(shQuote).join(' ')} "$@"`,
    ''
  ].join('\n')
}

/** The app's own arguments (the app folder or entry): a debugger's or a test harness's switches
 *  (`--inspect=0`, `--remote-debugging-port=0`, `-r <preload>`) are not replayed. */
export function appArgs(args: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '-r' || a === '--require') i++
    else if (!a.startsWith('-')) out.push(a)
  }
  return out
}

/** How to start this Pomade again, from any working folder: a packaged one through LaunchServices
 *  (`open -a` its bundle); a dev or test one as this very process was started — its app path and a
 *  relative `POMADE_DEV_APPS` entry resolved against `cwd`, the folder it was started in — with its
 *  POMADE_* / NODE_ENV environment. `env` is main's (`main-inputs.ts#mainEnv`): its `POMADE_MAIN_*`
 *  inputs and test hooks. The dev server's `ELECTRON_RENDERER_URL` is never recorded: the launched
 *  Pomade loads the built renderer (`rendererProblem`). */
export function launchSpec(
  execPath: string,
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  packaged: boolean,
  cwd: string
): LaunchSpec {
  if (packaged) {
    const at = execPath.indexOf('.app/')
    return { argv: ['/usr/bin/open', '-a', at === -1 ? execPath : execPath.slice(0, at + 4)], env: {} }
  }
  const keep: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && (k.startsWith('POMADE_') || k === 'NODE_ENV')) keep[k] = v
  }
  if (keep.POMADE_DEV_APPS) keep.POMADE_DEV_APPS = absoluteDevApps(keep.POMADE_DEV_APPS, cwd)
  return { argv: [execPath, ...appArgs(argv.slice(1)).map((a) => resolve(cwd, a))], env: keep }
}

/** `POMADE_DEV_APPS` with each folder entry absolute (a URL entry stays as it is). */
function absoluteDevApps(value: string, cwd: string): string {
  return value
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((item) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(item) ? item : resolve(cwd, item)))
    .join(';')
}

/** Why this Pomade cannot show its window, or null. A dev or test Pomade without its dev server
 *  (`ELECTRON_RENDERER_URL`) — the one the launch record starts — loads the built renderer
 *  (`builtIndex`); without one it must quit at once, so the launch fails fast with this reason
 *  instead of a Pomade with an empty window. */
export function rendererProblem(packaged: boolean, devUrl: string | undefined, builtIndex: string, exists: (path: string) => boolean): string | null {
  if (packaged || devUrl || exists(builtIndex)) return null
  return `Pomade (dev): no dev server (ELECTRON_RENDERER_URL) and no built renderer at ${builtIndex} — run \`npm run build\` once, or start it with \`npm run dev\`; quitting.`
}

/** What Pomade's own terminals add to their environment: the command folder first on PATH, the
 *  home (so the rc line steps aside) and the workspace root. */
export function terminalEnv(path: string | undefined, home: string | null, root: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (home) {
    const bin = join(home, HOME_FILES.bin)
    out.PATH = path ? `${bin}:${path}` : bin
    out[POMADE_ENV.home] = home
  }
  if (root) out[POMADE_ENV.workspace] = root
  return out
}
