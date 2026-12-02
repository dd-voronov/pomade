import { describe, expect, it } from 'vitest'

import { spawnLeftovers } from './pty-spawn-leftovers'

// rdevs as macOS packs them: the driver's major in the top 8 bits. 15 = PTY masters, 16 = PTY
// terminal sides (slaves), 3 = /dev/null.
const dev = (major: number, minor: number): number => major * 2 ** 24 + minor
const devices = (entries: [number, number][]): Map<number, number> => new Map(entries)

const STD = devices([
  [0, dev(3, 2)],
  [1, dev(3, 2)],
  [2, dev(3, 2)]
])

describe('spawnLeftovers', () => {
  it('names a spare master and the terminal side opened during the spawn', () => {
    const after = devices([...STD, [14, dev(15, 5)], [15, dev(15, 6)], [16, dev(16, 6)]])
    expect(spawnLeftovers(STD, after, 15, 16)).toEqual([14, 16])
  })

  it('names nothing when the spawn opened only its own master', () => {
    expect(spawnLeftovers(STD, devices([...STD, [15, dev(15, 6)]]), 15, 16)).toEqual([])
  })

  it('never names a PTY device that was already open before the spawn', () => {
    const before = devices([...STD, [14, dev(15, 2)], [20, dev(16, 2)]])
    const after = devices([...before, [15, dev(15, 6)]])
    expect(spawnLeftovers(before, after, 15, 16)).toEqual([])
  })

  it('names an fd number reused for a new PTY device during the spawn', () => {
    const before = devices([...STD, [14, dev(3, 2)]])
    const after = devices([...STD, [14, dev(15, 5)], [15, dev(15, 6)]])
    expect(spawnLeftovers(before, after, 15, 16)).toEqual([14])
  })

  it('leaves new devices of other drivers alone', () => {
    const after = devices([...STD, [15, dev(15, 6)], [17, dev(3, 2)], [18, dev(4, 1)]])
    expect(spawnLeftovers(STD, after, 15, 16)).toEqual([])
  })

  it('closes only spare masters when the terminal side could not be read', () => {
    const after = devices([...STD, [14, dev(15, 5)], [15, dev(15, 6)], [16, dev(16, 6)]])
    expect(spawnLeftovers(STD, after, 15, null)).toEqual([14])
  })

  it('names nothing when the master is not an open device', () => {
    expect(spawnLeftovers(STD, devices([...STD, [14, dev(15, 5)]]), 15, 16)).toEqual([])
  })
})
