// Pomade (T-179) — the resume-command build + parse pair, colocated. `terminals-store` used to
// encode this vocabulary twice in OPPOSITE directions: `agentCommand` BUILT `codex resume <id>` /
// `claude --resume <id>`, and `handleAgentStart` separately RE-PARSED a command string with its
// own regex to recover the id. A new provider had to update both — and get the regex's shape
// exactly right — or bind-state silently misclassified a resume launch as a fresh one. Keeping
// build + parse in the same file, next to each other, is what makes that coupling visible; the
// round-trip unit test below is what proves it.
//
// `@shared/types.AGENT_SESSION_COMMANDS` is a SEPARATE vocabulary (the in-session `/clear`,
// `/branch`, `/resume`… slash commands the user types to a live agent, read by
// `matchSessionCommand` below) — an independent concern from the CLI resume FLAG this module
// builds/parses. A new provider must still update both.

import type { AgentInfo, AgentSessionCommands } from '@shared/types'

/** One argument for zsh: as is when it is plain, single-quoted otherwise. */
export function shellArg(arg: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`
}

/** Build a launch command: the roster command, then a launch mode's args, `--model <model>` and the
 *  effort; or, resuming a session, the mode's args, the resume args, the model and the effort (the
 *  CLIs resume on their configured model and effort otherwise, not on the session's). A named model
 *  wins over a model flag in the mode's args, which is left out, on a launch and a resume alike: codex
 *  refuses the flag twice. The
 *  effort comes last, where both CLIs take the later of two. No notification flags: the pty's
 *  Apple_Terminal masquerade makes agents notify on their own (docs/modules/agents/agent-providers.md). */
export function buildAgentCommand(
  agent: AgentInfo,
  resumeSessionId?: string,
  modeArgs: readonly string[] = [],
  model?: string,
  effort?: string
): string {
  const tail = [...(model === undefined ? [] : ['--model', model]), ...(effort === undefined ? [] : effortArgs(agent.kind, effort))]
  const lead = model === undefined ? modeArgs : withoutModelFlag(agent.kind, modeArgs)
  if (resumeSessionId) {
    const base = [agent.command, ...lead.map(shellArg)].join(' ')
    const resume = agent.kind === 'codex' ? `${base} resume ${resumeSessionId}` : `${base} --resume ${resumeSessionId}`
    return [resume, ...tail.map(shellArg)].join(' ')
  }
  return [agent.command, ...[...lead, ...tail].map(shellArg)].join(' ')
}

/** The effort level in the agent's CLI: claude's `--effort`; codex has no flag of its own and takes it as
 *  a config value. */
function effortArgs(kind: AgentInfo['kind'], effort: string): string[] {
  return kind === 'codex' ? ['-c', `model_reasoning_effort=${effort}`] : ['--effort', effort]
}

/** How an argument names the model, in the agent's CLI: `--model` for every provider, and codex's
 *  short `-m`. `split`: the value is the next argument; `joined`: it is in this one (`--model=x`, `-mx`). */
function modelFlag(kind: AgentInfo['kind'], arg: string): 'split' | 'joined' | null {
  if (arg === '--model' || (kind === 'codex' && arg === '-m')) return 'split'
  if (arg.startsWith('--model=') || (kind === 'codex' && arg.startsWith('-m'))) return 'joined'
  return null
}

/** The args without a model flag and its value. */
export function withoutModelFlag(kind: AgentInfo['kind'], args: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const flag = modelFlag(kind, args[i])
    if (flag === 'split') i++
    else if (flag === null) out.push(args[i])
  }
  return out
}

/** True when a codex agent's command itself names a model: codex refuses `--model` twice, so a launch
 *  on a named model cannot run. A claude command may name one: the later flag, the launch's, wins.
 *  Words only — a shell alias that hides a model flag is not seen. */
export function commandNamesModel(agent: AgentInfo): boolean {
  return agent.kind === 'codex' && agent.command.split(/\s+/).some((word) => modelFlag(agent.kind, word) !== null)
}

/** Recover the resume session id from a just-launched command line, if it names one. */
export { parseResumeId } from '@shared/agent-resume'

/** Which session command a submitted line is, in an agent's vocabulary: the command exactly, or
 *  the command and an argument. */
export function matchSessionCommand(vocab: AgentSessionCommands, line: string): 'clear' | 'fork' | 'resume' | null {
  const is = (cmd: string): boolean => line === cmd || line.startsWith(`${cmd} `)
  if (vocab.clear.some(is)) return 'clear'
  if (vocab.fork.some(is)) return 'fork'
  if (is(vocab.resume)) return 'resume'
  return null
}

/** T-395 — the roster mode a typed launch line runs in: the mode whose args stand together in it, quoted
 *  as Pomade quotes them; of several, the one with the most args. A mode without args (Normal) fits any
 *  line; `undefined` when the agent has no such mode. */
export function modeOfCommand(agent: AgentInfo, command: string): string | undefined {
  const line = ` ${command.trim().split(/\s+/).slice(1).join(' ')} `
  let best: { id: string; size: number } | undefined
  for (const m of agent.modes) {
    const tail = m.args.map(shellArg).join(' ')
    if (tail !== '' && !line.includes(` ${tail} `)) continue
    if (!best || m.args.length > best.size) best = { id: m.id, size: m.args.length }
  }
  return best?.id
}
