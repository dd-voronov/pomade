// Pomade — the `pomade-git` command's entry (docs/modules/git/pomade-git.md). Built by
// electron-vite next to the main process (out/main/pomade-git.js) from git-core alone — no
// Electron — and run by Pomade's shim in its command folder (`ELECTRON_RUN_AS_NODE`) or by the
// source checkout's `bin/pomade-git` (Node). It wires git-core/command.ts to the outside world:
// the environment, the output, and Pomade's answer to "is an agent live here?" over the socket
// (its terminals, and the agents app's agent tabs, Runner runs and apps' own sessions when that app
// answers — each with its state when known, and the shells of the Pomade terminals it runs in or the
// session's root processes).

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { PLATFORM_CLIENT_ID } from 'pomade-kit/protocol'
import { connectSocket } from 'pomade-kit/node'
import type { HostClient } from 'pomade-kit/sdk'

import type { LiveAgent } from '@shared/git-branches'

import { agentProcesses, ownAncestors, processesReaching, type AgentProcess } from './agent-processes'
import { main, type CommandDeps } from './command'
import type { AgentProbe } from './live-agents'
import { builtFlavor, commandHome, commandUserData, macAppData, type Flavor } from './pomade-homes'

/** How long the command waits for a running Pomade to answer before treating it as closed. */
const SOCKET_TIMEOUT_MS = 1500

/** One reading of this Mac's agent processes answers the questions asked this soon after it (a list
 *  asks for each worktree). */
const PROCESSES_FRESH_MS = 300

/** Pomade's answer over its socket and the agent processes on this Mac. One connection to the
 *  running Pomade serves the whole run, opened on first use; Pomade closed (or refusing): null. */
function probe(userData: string): AgentProbe {
  let client: Promise<HostClient | null> | null = null
  const connect = async (): Promise<HostClient | null> => {
    const keyFile = join(userData, 'app-keys', PLATFORM_CLIENT_ID)
    const socketPath = join(userData, 'run', 'pomade.sock')
    if (!existsSync(keyFile) || !existsSync(socketPath)) return null
    const r = await connectSocket({ socketPath, appId: PLATFORM_CLIENT_ID, keyFile, role: 'command', env: {}, timeoutMs: SOCKET_TIMEOUT_MS }).catch(() => null)
    return r?.status === 'connected' ? r.host : null
  }
  let read: { at: number; processes: Promise<AgentProcess[]> } | null = null
  let self: Promise<number[]> | null = null
  return {
    pomade: async (folder) => {
      client ??= connect()
      const host = await client
      if (!host) return null
      const agents: LiveAgent[] = (await host.agents.liveIn(folder)).agents
      return agents
    },
    processes: async (folder) => {
      if (!read || Date.now() - read.at > PROCESSES_FRESH_MS) read = { at: Date.now(), processes: agentProcesses() }
      return processesReaching(await read.processes, folder)
    },
    self: () => (self ??= ownAncestors()),
    close: () => {
      void client?.then((h) => h?.close())
    }
  }
}

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

/** Signals do nothing until the returned function is called. */
function holdSignals(): () => void {
  const hold = (): void => {}
  for (const s of SIGNALS) process.on(s, hold)
  return () => {
    for (const s of SIGNALS) process.off(s, hold)
  }
}

export function run(argv: readonly string[]): Promise<number> {
  const env = process.env
  // A packaged Pomade's command targets that Pomade; `--stable` picks the stable one from anywhere.
  const own = builtFlavor(__dirname)
  const flavor = (stable: boolean): Flavor => (stable ? 'stable' : own)
  const deps: CommandDeps = {
    env,
    cwd: process.cwd(),
    now: Date.now,
    stdout: (t) => process.stdout.write(t),
    stderr: (t) => process.stderr.write(t),
    agents: probe,
    holdSignals,
    userData: (stable) => commandUserData(env, flavor(stable), homedir(), macAppData(homedir())),
    home: (stable) => commandHome(env, flavor(stable), homedir(), macAppData(homedir()))
  }
  return main(argv, deps)
}

run(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (err: unknown) => {
    process.stderr.write(`pomade-git: ${(err as Error)?.stack ?? String(err)}\n`)
    process.exitCode = 1
  }
)
