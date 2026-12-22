// The resume id in an agent's launch command: every shape `buildAgentCommand` makes, with every kind
// of mode args before codex's `resume`, and the lines that hold the word but resume nothing.

import { describe, expect, it } from 'vitest'
import { parseResumeId } from './agent-resume'

describe('parseResumeId', () => {
  it('claude-style: --resume <id> anywhere', () => {
    expect(parseResumeId('claude --resume s1')).toBe('s1')
    expect(parseResumeId('claude --dangerously-skip-permissions --resume s1 --model opus')).toBe('s1')
    expect(parseResumeId("claude-pm --append 'be brief' --resume s1")).toBe('s1')
  })

  it('codex: flags, with or without one value each, may come before resume', () => {
    expect(parseResumeId('codex resume s2')).toBe('s2')
    expect(parseResumeId('codex --dangerously-bypass-approvals-and-sandbox resume s2 --model gpt-5.5')).toBe('s2')
    expect(parseResumeId('codex -c model=o3 resume s2')).toBe('s2')
    expect(parseResumeId("codex -c 'x=a b' --search resume s2")).toBe('s2')
    expect(parseResumeId("codex -c 'it'\\''s' resume s2")).toBe('s2')
    expect(parseResumeId('codex -s -a never resume s2')).toBe('s2')
    expect(parseResumeId('/opt/codex --search resume s2')).toBe('s2')
  })

  it('no resume: a fresh launch, a prompt or a value that holds the word', () => {
    expect(parseResumeId('codex')).toBeUndefined()
    expect(parseResumeId('codex --model resume')).toBeUndefined()
    expect(parseResumeId("codex 'resume the work'")).toBeUndefined()
    expect(parseResumeId("codex 'please resume x'")).toBeUndefined()
    expect(parseResumeId('codex please resume x')).toBeUndefined()
    expect(parseResumeId('codex -c a=b please resume x')).toBeUndefined()
    expect(parseResumeId('claude')).toBeUndefined()
    expect(parseResumeId('zsh')).toBeUndefined()
  })
})
