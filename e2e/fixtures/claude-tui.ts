// Pomade e2e — the stand-in for claude's (or codex's) full-screen interface, `claude-tui.mjs`, as a roster
// agent: a launcher script per agent, the way a folder agent's launcher runs its CLI, and the stand-in's log
// read back — what each agent got, not what its screen shows.

import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

export const CLAUDE_TUI = resolve(__dirname, 'claude-tui.mjs')

/** One line of the stand-in's log. */
export interface TuiLogEntry {
  started?: number
  message?: string
  /** A bracketed paste into the composer, as it came. */
  pasted?: string
  agent?: string
  answered?: string
  /** An Esc: `interrupted` (a turn), `once`, `cleared` (a second press, the composer's text gone), `rewind`
   *  (a second press at the empty composer), `left` (a screen without the composer). */
  esc?: 'interrupted' | 'once' | 'cleared' | 'rewind' | 'left'
  /** With `esc: 'interrupted'`: the message claude's look put back into the composer. */
  restored?: string
  /** With `esc: 'cleared'`: the text cleared. */
  cleared?: string
  shell?: string
}

/** Write a launcher for each agent id in `agents` under the workspace root, with the stand-in's settings
 *  for that agent (`CLAUDE_TUI_START_MS`, `CLAUDE_TUI_LOOK`, …), and map the ids onto them in
 *  `.pomade/agents.json` (a built-in id — `claude`, `codex` — keeps its kind; a built-in not named is hidden). Every agent logs to `log`. */
export async function seedClaudeTui(
  workspaceRoot: string,
  log: string,
  agents: Record<string, Record<string, string>>
): Promise<void> {
  const commands: Record<string, string> = {}
  for (const [agentId, env] of Object.entries(agents)) {
    const vars = { CLAUDE_TUI_LOG: log, CLAUDE_TUI_AGENT: agentId, CLAUDE_TUI_STORE: join(workspaceRoot, 'Agents', agentId), ...env }
    const set = Object.entries(vars).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ')
    commands[agentId] = join(workspaceRoot, `${agentId}-tui.sh`)
    await fs.writeFile(commands[agentId], `#!/bin/zsh\n${set} "${process.execPath}" "${CLAUDE_TUI}" "$@"\n`, { mode: 0o755 })
  }
  // A built-in agent not mapped here is the machine's own: never offered.
  const hidden = ['claude', 'codex'].filter((id) => !(id in agents))
  await fs.writeFile(join(workspaceRoot, '.pomade', 'agents.json'), JSON.stringify({ commands, hidden }, null, 2))
}

/** Everything the stand-ins logged so far. */
export async function tuiLog(log: string): Promise<TuiLogEntry[]> {
  return (await fs.readFile(log, 'utf8').catch(() => ''))
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => JSON.parse(l) as TuiLogEntry)
}

/** The messages the stand-ins got, in order; of `agent` alone when given. */
export async function tuiMessages(log: string, agent?: string): Promise<string[]> {
  return (await tuiLog(log)).flatMap((e) => (e.message === undefined || (agent !== undefined && e.agent !== agent) ? [] : [e.message]))
}
