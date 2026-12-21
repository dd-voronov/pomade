import { describe, expect, it } from 'vitest'

import { agentOutput, inTurn, takesPrompt } from './background-prompt'

const EXEC = '\x1b]7879;pomade:exec;claude\x07'

describe('agentOutput — what the agent wrote, without its shell', () => {
  it.each([
    ['', ''],
    ['last login\n% ', ''],
    ['% claude\r\n\x1b]7879;pomade:exec;cla', ''],
    [`% claude\r\n${EXEC}`, ''],
    [`% claude\r\n${EXEC}Welcome`, 'Welcome'],
    [`\x1b]7879;pomade:exec;ls\x07a b\r\n% ${EXEC}Welcome`, 'Welcome']
  ])('%j → %j', (buffer, output) => {
    expect(agentOutput(buffer)).toBe(output)
  })
})

describe('takesPrompt', () => {
  const at = { output: 'Welcome', sinceLaunch: 1000, sinceOutput: 500, needsYou: false }
  it.each([
    ['nothing drawn yet', { ...at, output: '', sinceOutput: null }, false],
    ['nothing drawn for 30 s', { ...at, output: '', sinceOutput: null, sinceLaunch: 30_000 }, true],
    ['drawn, pastes not on yet', at, false],
    ['drawn, pastes on', { ...at, output: 'Welcome\x1b[?2004h' }, true],
    ['pastes turned off again', { ...at, output: '\x1b[?2004h…\x1b[?2004l' }, false],
    ['drawn 3 s ago, never turned pastes on', { ...at, sinceOutput: 3000 }, true],
    ['a dialog on screen, pastes on', { ...at, output: '\x1b[?2004h', needsYou: true }, false],
    ['a dialog on screen for a minute', { ...at, sinceLaunch: 60_000, sinceOutput: 60_000, needsYou: true }, false]
  ])('%s → %s', (_name, input, takes) => {
    expect(takesPrompt(input)).toBe(takes)
  })
})

describe('inTurn — one after another in a folder', () => {
  it('runs a folder\'s tasks in order, another folder\'s at once, and goes on after a failure', async () => {
    const log: string[] = []
    let release = (): void => {}
    const held = new Promise<void>((r) => (release = r))
    const first = inTurn('/a', async () => {
      log.push('a1')
      await held
      throw new Error('a1 failed')
    })
    const second = inTurn('/a', async () => {
      log.push('a2')
      return 2
    })
    expect(await inTurn('/b', async () => log.push('b1'))).toBe(2)
    expect(log).toEqual(['a1', 'b1'])
    release()
    await expect(first).rejects.toThrow('a1 failed')
    expect(await second).toBe(2)
    expect(await inTurn('/a', async () => 3)).toBe(3)
    expect(log).toEqual(['a1', 'b1', 'a2'])
  })
})
