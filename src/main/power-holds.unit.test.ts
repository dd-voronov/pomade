import { describe, expect, it } from 'vitest'

import { idleSleepAssertions, PowerHolds } from './power-holds'

/** A stand-in for macOS: how many holds are there now, and whether it grants the next one. */
function mac(): { held: number; taken: number; grant: boolean; holds: PowerHolds } {
  const state = { held: 0, taken: 0, grant: true, holds: null as unknown as PowerHolds }
  state.holds = new PowerHolds(() => {
    const granted = state.grant
    state.taken += 1
    if (granted) state.held += 1
    return {
      granted: Promise.resolve(granted),
      stop: () => {
        if (granted) state.held -= 1
      }
    }
  })
  return state
}

describe('PowerHolds', () => {
  it('two apps hold, one releases, the other loses its connection: free only after the second', async () => {
    const m = mac()
    expect(await m.holds.hold('quiz-lab', 's1', 'One agent at work')).toBe(true)
    expect(await m.holds.hold('notes', 's2', 'Sorting')).toBe(true)
    expect([m.held, m.taken]).toEqual([1, 1])
    m.holds.release('quiz-lab')
    expect(m.held).toBe(1)
    m.holds.endSession('s2')
    expect(m.held).toBe(0)
  })

  it('a second hold of the same app replaces its first: one release frees the Mac', async () => {
    const m = mac()
    await m.holds.hold('quiz-lab', 's1', 'One agent at work')
    await m.holds.hold('quiz-lab', 's1', 'Two agents at work')
    m.holds.release('quiz-lab')
    expect([m.held, m.taken]).toEqual([0, 1])
  })

  it('releasing with nothing held is quiet, and takes nobody else\'s hold', async () => {
    const m = mac()
    m.holds.release('quiz-lab')
    await m.holds.hold('notes', 's2', 'Sorting')
    m.holds.release('quiz-lab')
    m.holds.endSession('s9')
    expect(m.held).toBe(1)
  })

  it('a connection that ends takes only the hold it made', async () => {
    const m = mac()
    await m.holds.hold('quiz-lab', 'old', 'Work')
    await m.holds.hold('quiz-lab', 'new', 'Work')
    m.holds.endSession('old')
    expect(m.held).toBe(1)
    m.holds.endSession('new')
    expect(m.held).toBe(0)
  })

  it('a refusal holds nothing, and the next hold asks again', async () => {
    const m = mac()
    m.grant = false
    expect(await m.holds.hold('quiz-lab', 's1', 'Work')).toBe(false)
    m.grant = true
    expect(await m.holds.hold('notes', 's2', 'Work')).toBe(true)
    // The refused app is not among the holders.
    m.holds.release('notes')
    expect([m.held, m.taken]).toEqual([0, 2])
  })

  it('a hold given up while macOS is still being asked is let go', async () => {
    const m = mac()
    const asked = m.holds.hold('quiz-lab', 's1', 'Work')
    m.holds.endSession('s1')
    await asked
    expect(m.held).toBe(0)
  })
})

describe('idleSleepAssertions', () => {
  const LIST = `2026-01-05 10:00:00 +0100
Assertion status system-wide:
   PreventUserIdleSystemSleep     1
Listed by owning process:
   pid 501(Pomade): [0x0004eb9c00018d30] 00:37:24 NoIdleSleepAssertion named: "Electron"
   pid 501(Pomade): [0x0004eb9c00018d31] 00:37:24 NoDisplaySleepAssertion named: "Video Wake Lock"
   pid 77(caffeinate): [0x0004f4180001909b] 00:01:12 PreventUserIdleSystemSleep named: "caffeinate command-line tool"
\tDetails: caffeinate asserting for 300 secs
   pid 501(Pomade (dev)): [0x0004eb9c00018d32] 00:00:01 PreventUserIdleSystemSleep named: "Electron"
`
  it('finds only the process\'s own holds against idle sleep', () => {
    expect([...idleSleepAssertions(LIST, 501)]).toEqual(['0x0004eb9c00018d30', '0x0004eb9c00018d32'])
    expect([...idleSleepAssertions(LIST, 5)]).toEqual([])
    expect([...idleSleepAssertions('', 501)]).toEqual([])
  })
})
