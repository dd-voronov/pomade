// T-179 — round-trip proof that buildAgentCommand/parseResumeId agree: whatever the builder
// encodes, the parser must recover the exact same session id, for every agent kind. This is the
// test the ticket calls out: a new provider that gets one direction right and the other wrong
// would misclassify a resume launch as fresh (or vice versa) with no other signal.

import { describe, expect, it } from 'vitest'
import { AGENT_SESSION_COMMANDS, type AgentInfo } from '@shared/types'
import { buildAgentCommand, commandNamesModel, matchSessionCommand, modeOfCommand, parseResumeId, shellArg, withoutModelFlag } from './agent-commands'

function agent(kind: AgentInfo['kind'], command: string): AgentInfo {
  return { id: kind, name: kind, kind, command, resolved: true, modes: [] }
}

describe('agent-commands round trip', () => {
  it('codex: build then parse recovers the same session id', () => {
    const cmd = buildAgentCommand(agent('codex', 'codex'), 'sess-abc123')
    expect(cmd).toBe('codex resume sess-abc123')
    expect(parseResumeId(cmd)).toBe('sess-abc123')
  })

  it('claude: build then parse recovers the same session id', () => {
    const cmd = buildAgentCommand(agent('claude', 'claude'), 'sess-xyz789')
    expect(cmd).toBe('claude --resume sess-xyz789')
    expect(parseResumeId(cmd)).toBe('sess-xyz789')
  })

  it('custom folder agent (claude-family flag) round-trips too', () => {
    const cmd = buildAgentCommand(agent('custom', '/opt/my-agent --config x'), 'sess-42')
    expect(cmd).toBe('/opt/my-agent --config x --resume sess-42')
    expect(parseResumeId(cmd)).toBe('sess-42')
  })

  it('no resumeSessionId: bare roster command, nothing to parse', () => {
    const cmd = buildAgentCommand(agent('codex', 'codex'))
    expect(cmd).toBe('codex')
    expect(parseResumeId(cmd)).toBeUndefined()
  })

  it('a plain (non-resume) launch command parses to undefined', () => {
    expect(parseResumeId('claude')).toBeUndefined()
    expect(parseResumeId('zsh')).toBeUndefined()
  })
})

describe('E-033 launch modes', () => {
  it('a mode\'s args follow the command', () => {
    expect(buildAgentCommand(agent('claude', 'claude-pm'), undefined, ['--dangerously-skip-permissions'])).toBe(
      'claude-pm --dangerously-skip-permissions'
    )
    expect(buildAgentCommand(agent('codex', 'codex'), undefined, [])).toBe('codex')
  })

  it('an arg with spaces or quotes is single-quoted for zsh', () => {
    expect(shellArg('--model=opus')).toBe('--model=opus')
    expect(shellArg('two words')).toBe("'two words'")
    expect(shellArg("it's")).toBe("'it'\\''s'")
    expect(buildAgentCommand(agent('claude', 'claude'), undefined, ['--append', 'be brief'])).toBe("claude --append 'be brief'")
  })
})

describe('matchSessionCommand (T-327)', () => {
  const claude = AGENT_SESSION_COMMANDS.claude
  const codex = AGENT_SESSION_COMMANDS.codex

  it('claude: /clear and its aliases clear, /branch forks, /resume resumes — with or without an argument', () => {
    for (const line of ['/clear', '/reset', '/new', '/clear next topic']) expect(matchSessionCommand(claude, line)).toBe('clear')
    for (const line of ['/branch', '/branch G4 grill']) expect(matchSessionCommand(claude, line)).toBe('fork')
    for (const line of ['/resume', '/resume abc']) expect(matchSessionCommand(claude, line)).toBe('resume')
  })

  it('claude /fork copies the conversation into a background session: the tab keeps its own, no command', () => {
    expect(matchSessionCommand(claude, '/fork')).toBeNull()
    expect(matchSessionCommand(claude, '/fork look into the flaky spec')).toBeNull()
  })

  it('codex: /clear and /new clear, /fork forks, /resume resumes', () => {
    expect(matchSessionCommand(codex, '/clear')).toBe('clear')
    expect(matchSessionCommand(codex, '/new')).toBe('clear')
    expect(matchSessionCommand(codex, '/fork')).toBe('fork')
    expect(matchSessionCommand(codex, '/resume 019a')).toBe('resume')
    expect(matchSessionCommand(codex, '/branch')).toBeNull()
  })

  it('a prompt is no command — not even one that starts like one', () => {
    expect(matchSessionCommand(claude, 'clear the cache')).toBeNull()
    expect(matchSessionCommand(claude, '/clearly not')).toBeNull()
    expect(matchSessionCommand(claude, '/branches')).toBeNull()
  })
})

describe('T-395 launch on a named model', () => {
  it('--model <model> follows the command and the mode args, for claude, codex and folder agents alike', () => {
    expect(buildAgentCommand(agent('claude', 'claude'), undefined, [], 'opus')).toBe('claude --model opus')
    expect(buildAgentCommand(agent('codex', 'codex'), undefined, ['--dangerously-bypass-approvals-and-sandbox'], 'gpt-5.5')).toBe(
      'codex --dangerously-bypass-approvals-and-sandbox --model gpt-5.5'
    )
    expect(buildAgentCommand(agent('custom', 'claude-pm'), undefined, ['--dangerously-skip-permissions'], 'claude-opus-5-5')).toBe(
      'claude-pm --dangerously-skip-permissions --model claude-opus-5-5'
    )
  })

  it('no model: the command is as before', () => {
    expect(buildAgentCommand(agent('claude', 'claude'), undefined, ['--model', 'sonnet'])).toBe('claude --model sonnet')
    expect(buildAgentCommand(agent('codex', 'codex'), undefined, ['-m', 'o3'])).toBe('codex -m o3')
  })

  it('the model is one shell word, quoted when it is not plain', () => {
    expect(buildAgentCommand(agent('claude', 'claude'), undefined, [], "it's$(rm)")).toBe("claude --model 'it'\\''s$(rm)'")
    expect(buildAgentCommand(agent('codex', 'codex'), undefined, [], 'ollama/llama3:8b')).toBe('codex --model ollama/llama3:8b')
  })

  it('a resume of a tab launched on a model passes it after the resume args, and stays parseable', () => {
    const codex = buildAgentCommand(agent('codex', 'codex'), 'sess-1', [], 'gpt-5.5')
    expect(codex).toBe('codex resume sess-1 --model gpt-5.5')
    expect(parseResumeId(codex)).toBe('sess-1')
    const claude = buildAgentCommand(agent('claude', 'claude'), 'sess-2', [], 'opus')
    expect(claude).toBe('claude --resume sess-2 --model opus')
    expect(parseResumeId(claude)).toBe('sess-2')
    expect(buildAgentCommand(agent('custom', 'claude-pm'), 'sess-3', [], "it's")).toBe("claude-pm --resume sess-3 --model 'it'\\''s'")
    expect(buildAgentCommand(agent('claude', 'claude'), 'sess-4')).toBe('claude --resume sess-4')
    expect(parseResumeId(buildAgentCommand(agent('claude', 'claude'), undefined, [], 'resume'))).toBeUndefined()
    expect(parseResumeId(buildAgentCommand(agent('codex', 'codex'), undefined, [], 'resume'))).toBeUndefined()
  })

  it("the named model wins: the mode's own model flag and its value are left out", () => {
    expect(buildAgentCommand(agent('claude', 'claude'), undefined, ['--model', 'sonnet', '--verbose'], 'opus')).toBe('claude --verbose --model opus')
    expect(buildAgentCommand(agent('claude', 'claude'), undefined, ['--model=sonnet'], 'opus')).toBe('claude --model opus')
    expect(buildAgentCommand(agent('codex', 'codex'), undefined, ['-m', 'o3', '--search'], 'gpt-5.5')).toBe('codex --search --model gpt-5.5')
    expect(buildAgentCommand(agent('codex', 'codex'), undefined, ['-mo3', '--model=o4'], 'gpt-5.5')).toBe('codex --model gpt-5.5')
    // `-m` is codex's alone: claude has no such short flag, so the arg stays.
    expect(buildAgentCommand(agent('claude', 'claude'), undefined, ['-m', 'x'], 'opus')).toBe('claude -m x --model opus')
  })

  it('withoutModelFlag keeps every other arg in order', () => {
    expect(withoutModelFlag('codex', ['-c', 'model=o3', '--model', 'a', '--search', '-mb', '--fallback-model', 'c'])).toEqual([
      '-c',
      'model=o3',
      '--search',
      '--fallback-model',
      'c'
    ])
    expect(withoutModelFlag('claude', ['--model'])).toEqual([])
  })

  it('commandNamesModel: a codex command with its own model flag; never a claude one', () => {
    for (const command of ['codex --model o3', 'codex -m o3', 'codex -mo3', 'codex  --model=o3 --search', '/opt/codex -m o3']) {
      expect(commandNamesModel(agent('codex', command))).toBe(true)
    }
    for (const command of ['codex', 'codex --search', 'codex -c model=o3', 'codex-model', '/opt/models/codex']) {
      expect(commandNamesModel(agent('codex', command))).toBe(false)
    }
    expect(commandNamesModel(agent('claude', 'claude --model sonnet'))).toBe(false)
    expect(commandNamesModel(agent('custom', 'claude-pm --model sonnet'))).toBe(false)
  })
})

describe('T-395 resume in a mode', () => {
  it("a mode's args go with the resume form of each CLI, before the model; the id still parses", () => {
    const claude = buildAgentCommand(agent('claude', 'claude'), 'sess-1', ['--dangerously-skip-permissions'])
    expect(claude).toBe('claude --dangerously-skip-permissions --resume sess-1')
    expect(parseResumeId(claude)).toBe('sess-1')
    const codex = buildAgentCommand(agent('codex', 'codex'), 'sess-2', ['--dangerously-bypass-approvals-and-sandbox'], 'gpt-5.5')
    expect(codex).toBe('codex --dangerously-bypass-approvals-and-sandbox resume sess-2 --model gpt-5.5')
    expect(parseResumeId(codex)).toBe('sess-2')
    expect(parseResumeId(buildAgentCommand(agent('codex', 'codex'), 'sess-3', ['-s', '-a']))).toBe('sess-3')
  })

  it("a model a resume names wins over the mode's own model flag, which is left out", () => {
    const codex = buildAgentCommand(agent('codex', 'codex'), 'sess-4', ['-m', 'o3', '--search'], 'gpt-5.5', 'high')
    expect(codex).toBe('codex --search resume sess-4 --model gpt-5.5 -c model_reasoning_effort=high')
    expect(parseResumeId(codex)).toBe('sess-4')
    expect(buildAgentCommand(agent('claude', 'claude'), 'sess-5', ['--model=sonnet', '--verbose'], 'opus')).toBe('claude --verbose --resume sess-5 --model opus')
    expect(buildAgentCommand(agent('claude', 'claude'), 'sess-6', ['--model', 'sonnet'])).toBe('claude --model sonnet --resume sess-6')
  })

  it('a word "resume" that is not the codex subcommand is not a resume', () => {
    expect(parseResumeId("codex 'resume the work'")).toBeUndefined()
    expect(parseResumeId("codex --search 'please resume x'")).toBeUndefined()
    expect(parseResumeId(buildAgentCommand(agent('codex', 'codex'), undefined, [], 'resume'))).toBeUndefined()
  })
})

describe('T-395 the mode of a typed launch', () => {
  const pm: AgentInfo = {
    id: 'claude-pm',
    name: 'PM',
    kind: 'custom',
    command: 'claude-pm',
    resolved: true,
    modes: [
      { id: 'normal', name: 'Normal', args: [] },
      { id: 'full-autonomy', name: 'Full autonomy', args: ['--dangerously-skip-permissions'] },
      { id: 'brief', name: 'Brief', args: ['--append', 'be brief'] }
    ]
  }

  it("the mode whose args stand in the line; the most args wins; Normal fits any line", () => {
    expect(modeOfCommand(pm, 'claude-pm')).toBe('normal')
    expect(modeOfCommand(pm, 'claude-pm --dangerously-skip-permissions')).toBe('full-autonomy')
    expect(modeOfCommand(pm, 'claude-pm --resume s1 --dangerously-skip-permissions')).toBe('full-autonomy')
    expect(modeOfCommand(pm, "claude-pm --append 'be brief'")).toBe('brief')
    expect(modeOfCommand(pm, 'claude-pm --append brief')).toBe('normal')
    expect(modeOfCommand(pm, 'claude-pm --dangerously-skip-permissions-x')).toBe('normal')
  })

  it('no mode when the agent has none that fits', () => {
    expect(modeOfCommand({ ...pm, modes: [pm.modes[1]] }, 'claude-pm')).toBeUndefined()
  })
})

describe('T-395 effort', () => {
  it('claude takes --effort, codex a config value; after the mode args and the model, on a launch and a resume', () => {
    expect(buildAgentCommand(agent('claude', 'claude'), undefined, ['--dangerously-skip-permissions'], 'opus', 'xhigh')).toBe(
      'claude --dangerously-skip-permissions --model opus --effort xhigh'
    )
    expect(buildAgentCommand(agent('custom', 'claude-pm'), undefined, [], undefined, 'max')).toBe('claude-pm --effort max')
    expect(buildAgentCommand(agent('codex', 'codex'), undefined, [], 'gpt-5.5', 'high')).toBe('codex --model gpt-5.5 -c model_reasoning_effort=high')
    const claude = buildAgentCommand(agent('claude', 'claude'), 'sess-1', [], undefined, 'low')
    expect(claude).toBe('claude --resume sess-1 --effort low')
    expect(parseResumeId(claude)).toBe('sess-1')
    const codex = buildAgentCommand(agent('codex', 'codex'), 'sess-2', ['-c', 'sandbox_mode=danger-full-access'], 'gpt-5.5', 'high')
    expect(codex).toBe('codex -c sandbox_mode=danger-full-access resume sess-2 --model gpt-5.5 -c model_reasoning_effort=high')
    expect(parseResumeId(codex)).toBe('sess-2')
  })

  it('an effort is one shell word, and a fresh launch with one is no resume', () => {
    expect(buildAgentCommand(agent('codex', 'codex'), undefined, [], undefined, "it's")).toBe("codex -c 'model_reasoning_effort=it'\\''s'")
    expect(parseResumeId(buildAgentCommand(agent('codex', 'codex'), undefined, [], undefined, 'resume'))).toBeUndefined()
    expect(parseResumeId(buildAgentCommand(agent('claude', 'claude'), undefined, [], 'opus', 'resume'))).toBeUndefined()
  })
})
