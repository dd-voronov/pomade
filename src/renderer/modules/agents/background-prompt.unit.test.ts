import { describe, expect, it } from 'vitest'

import { inTurn } from './background-prompt'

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
