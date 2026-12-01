import { describe, expect, it } from 'vitest'

import {
  heldAlert,
  lockVerdict,
  parseEtime,
  parseLock,
  probeFromPs,
  sinceLabel,
  START_SLACK_MS,
  type LockRecord,
  type ProcessProbe,
  type Self
} from './workspace-lock-core'

const BOOT = Date.UTC(2026, 10, 30, 8, 0, 0)
const SELF: Self = { pid: 100, processStartedAt: BOOT + 3_600_000, bootedAt: BOOT }

function lock(over: Partial<LockRecord> = {}): LockRecord {
  return { pid: 200, build: 'dev', since: BOOT + 7_200_000, processStartedAt: BOOT + 7_000_000, token: 't', ...over }
}

const alive = (startedAt: number | null): (() => ProcessProbe) => () => ({ alive: true, startedAt })
const dead = (): ProcessProbe => ({ alive: false })

describe('lockVerdict', () => {
  it('no lock → free', () => {
    expect(lockVerdict(null, SELF, dead)).toBe('free')
  })

  it('a live other process started when the lock says → held', () => {
    expect(lockVerdict(lock(), SELF, alive(BOOT + 7_000_000 + 1000))).toBe('held')
  })

  it('a dead pid → stale', () => {
    expect(lockVerdict(lock(), SELF, dead)).toBe('stale')
  })

  it('the pid now belongs to a process started at another time (reuse) → stale', () => {
    expect(lockVerdict(lock(), SELF, alive(BOOT + 9_000_000))).toBe('stale')
  })

  it('a lock whose holder started before the last boot → stale, without probing', () => {
    const probe = (): ProcessProbe => {
      throw new Error('probed')
    }
    expect(lockVerdict(lock({ processStartedAt: BOOT - 60_000 }), SELF, probe)).toBe('stale')
  })

  it('the boot check allows clock slack', () => {
    const l = lock({ processStartedAt: BOOT - START_SLACK_MS + 1 })
    expect(lockVerdict(l, SELF, alive(l.processStartedAt))).toBe('held')
  })

  it('a live pid whose start cannot be read → held (the alert can still take it over)', () => {
    expect(lockVerdict(lock(), SELF, alive(null))).toBe('held')
  })

  it('this process → ours', () => {
    expect(lockVerdict(lock({ pid: 100, processStartedAt: SELF.processStartedAt + 900 }), SELF, dead)).toBe('ours')
  })

  it('this pid, but an earlier process with it → stale', () => {
    expect(lockVerdict(lock({ pid: 100, processStartedAt: SELF.processStartedAt - 600_000 }), SELF, dead)).toBe('stale')
  })
})

describe('parseLock', () => {
  it('reads a whole record', () => {
    expect(parseLock(JSON.stringify(lock()))).toEqual(lock())
  })

  it.each([
    ['not JSON', '{"pid": 2'],
    ['null', 'null'],
    ['no pid', JSON.stringify({ ...lock(), pid: undefined })],
    ['pid 0', JSON.stringify(lock({ pid: 0 }))],
    ['fractional pid', JSON.stringify(lock({ pid: 1.5 }))],
    ['unknown build', JSON.stringify({ ...lock(), build: 'beta' })],
    ['no token', JSON.stringify({ ...lock(), token: 7 })],
    ['no start', JSON.stringify({ ...lock(), processStartedAt: 'x' })]
  ])('%s → null', (_name, text) => {
    expect(parseLock(text)).toBeNull()
  })
})

describe('parseEtime', () => {
  it.each([
    ['00:05', 5],
    ['12:34', 754],
    ['01:00:00', 3600],
    ['2-03:04:05', 2 * 86400 + 3 * 3600 + 4 * 60 + 5],
    ['  07:08\n', 428]
  ])('%j → %d s', (text, secs) => {
    expect(parseEtime(text)).toBe(secs)
  })

  it.each(['', '5', 'abc', '1:2:3:4'])('%j → null', (text) => {
    expect(parseEtime(text)).toBeNull()
  })
})

describe('probeFromPs', () => {
  const now = 1_000_000_000
  it('no output → gone', () => {
    expect(probeFromPs('', now)).toEqual({ alive: false })
  })
  it('a zombie → gone', () => {
    expect(probeFromPs('Z      00:03\n', now)).toEqual({ alive: false })
  })
  it('a running process → alive since now − elapsed', () => {
    expect(probeFromPs('Ss   01:02:03\n', now)).toEqual({ alive: true, startedAt: now - 3723_000 })
  })
  it('an unreadable elapsed time → alive since unknown', () => {
    expect(probeFromPs('S ?', now)).toEqual({ alive: true, startedAt: null })
  })
})

describe('the alert', () => {
  const now = new Date(2026, 11, 1, 16, 30)
  it('today: build and time', () => {
    expect(sinceLabel(new Date(2026, 11, 1, 9, 5), now)).toBe('09:05')
  })
  it('another day: date and time', () => {
    expect(sinceLabel(new Date(2026, 10, 30, 14, 2), now)).toBe('30 Nov, 14:02')
  })
  it('names the holding build and since-time, and the folder', () => {
    const since = new Date(2026, 11, 1, 14, 2).getTime()
    expect(heldAlert(lock({ since }), '/Users/me/ws', now)).toEqual({
      message: 'This workspace is open in another Pomade (dev build, since 14:02).',
      detail: '/Users/me/ws'
    })
    expect(heldAlert(lock({ since, build: 'stable' }), '/Users/me/ws', now).message).toBe(
      'This workspace is open in another Pomade (installed build, since 14:02).'
    )
  })
})
