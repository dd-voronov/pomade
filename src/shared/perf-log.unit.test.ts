import { describe, expect, it } from 'vitest'

import {
  PERF_KEEP_DAYS,
  dayFileName,
  expiredPerfFiles,
  isPerfLogPath,
  keyStats,
  lastRunEndedCleanly,
  newRunId,
  perfLogDir,
  profileFileName,
  quantile
} from './perf-log'
import { isTrackablePath } from './local-history'
import { isPomadeDataPath, isSkippedPath } from './skipped-paths'

describe('perf folder', () => {
  it('stable and dev write to their own folders', () => {
    expect(perfLogDir('stable')).toBe('Apps/Pomade/perf')
    expect(perfLogDir('dev')).toBe('Apps/Pomade/dev/perf')
  })

  it('is skipped by path everywhere, for both flavors', () => {
    for (const rel of ['Apps/Pomade/perf', 'Apps/Pomade/perf/2026-03-07.jsonl', 'Apps/Pomade/dev/perf/x.json']) {
      expect(isPerfLogPath(rel)).toBe(true)
      expect(isPomadeDataPath(rel)).toBe(true)
      expect(isSkippedPath(rel, [])).toBe(true)
      expect(isTrackablePath(rel)).toBe(false)
    }
  })

  it('a sibling with a common prefix is not the perf folder', () => {
    expect(isPerfLogPath('Apps/Pomade/perfume.md')).toBe(false)
    expect(isPerfLogPath('Apps/Pomade/perf-notes/a.md')).toBe(false)
    expect(isTrackablePath('Apps/Pomade/perf-notes/a.md')).toBe(true)
  })
})

describe('file names', () => {
  const d = new Date(2026, 2, 7, 4, 5, 9)
  it('names the day file and a profile by local time', () => {
    expect(dayFileName(d)).toBe('2026-03-07.jsonl')
    expect(profileFileName(d)).toBe('profile-2026-03-07-040509.json')
  })
})

describe('expiredPerfFiles', () => {
  const now = new Date(2026, 2, 31, 10, 0, 0)
  it('removes logs and profiles from before the kept days, nothing else', () => {
    const names = [
      '2026-02-28.jsonl', // 31 days before: expired
      '2026-03-01.jsonl', // exactly 30 days before: kept
      '2026-03-31.jsonl',
      'profile-2026-02-27-235959.json',
      'profile-2026-03-01-000000.json',
      '.gitignore',
      '2025-01-01.jsonl.bak',
      'notes.md'
    ]
    expect(expiredPerfFiles(names, now)).toEqual(['2026-02-28.jsonl', 'profile-2026-02-27-235959.json'])
  })

  it('keeps 30 days by default', () => {
    expect(PERF_KEEP_DAYS).toBe(30)
    expect(expiredPerfFiles(['2026-03-01.jsonl'], now, 29)).toEqual(['2026-03-01.jsonl'])
  })
})

describe('key stats', () => {
  it('quantile is nearest-rank and 0 for nothing', () => {
    expect(quantile([], 0.5)).toBe(0)
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2)
    expect(quantile([1, 2, 3, 4], 0.95)).toBe(4)
  })

  it('presses under the threshold count as 0', () => {
    expect(keyStats([40, 24], 100)).toEqual({ n: 100, slow: 2, p50: 0, p95: 0, max: 40 })
  })

  it('slow presses dominate the high percentiles when they are many', () => {
    expect(keyStats([24, 32, 48, 96], 4)).toEqual({ n: 4, slow: 4, p50: 32, p95: 96, max: 96 })
    expect(keyStats([24, 32, 48, 96], 8)).toEqual({ n: 8, slow: 4, p50: 0, p95: 96, max: 96 })
  })

  it('never counts fewer presses than slow ones, and an idle minute is all zeros', () => {
    expect(keyStats([24, 32], 1).n).toBe(2)
    expect(keyStats([], 0)).toEqual({ n: 0, slow: 0, p50: 0, p95: 0, max: 0 })
  })
})

describe('runs', () => {
  it('a run id is unique per launch time and pid', () => {
    expect(newRunId(1000, 7)).not.toBe(newRunId(1000, 8))
    expect(newRunId(1000, 7)).not.toBe(newRunId(1001, 7))
  })

  it('the newest start decides whether the last run ended cleanly', () => {
    expect(lastRunEndedCleanly([])).toBeNull()
    expect(lastRunEndedCleanly([{ ev: 'minute', run: 'a' }])).toBeNull()
    expect(lastRunEndedCleanly([{ ev: 'quit', run: 'b' }, { ev: 'minute', run: 'b' }, { ev: 'start', run: 'b' }])).toBe(true)
    expect(lastRunEndedCleanly([{ ev: 'minute', run: 'b' }, { ev: 'start', run: 'b' }, { ev: 'quit', run: 'a' }])).toBe(false)
  })
})
