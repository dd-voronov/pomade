import { describe, expect, it } from 'vitest'

import type { PerfRendererReport } from '@shared/perf-log'

import { composeLine, extOf, pathsToSize, rendererLine } from './perf-log-core'

const report: PerfRendererReport = {
  keys: { n: 50, slow: 3, p50: 0, p95: 24, max: 120 },
  slowKeys: [
    { tab: 't-doc', n: 2, max: 120, sumMs: 144 },
    { tab: 't-gone', n: 1, max: 24, sumMs: 24 }
  ],
  longTasks: { n: 2, ms: 180, max: 120 },
  heap: { usedMB: 210.5, totalMB: 300 },
  domNodes: 12000,
  tabs: { doc: 3, terminal: 2, agent: 1 },
  docPaths: ['Projects/QuizLab/notes.md', 'data/big.CSV', 'Projects/QuizLab/notes.md', '/Users/me/outside.txt'],
  terminals: { views: 3, lines: 15000 },
  active: 't-doc',
  refs: {
    't-doc': { kind: 'doc', view: 'rendered', path: 'Projects/QuizLab/notes.md' },
    't-term': { kind: 'terminal' }
  },
  costMs: { observers: 0.4, collect: 1.2 }
}

const sizes = new Map([
  ['Projects/QuizLab/notes.md', 4000],
  ['data/big.CSV', 1_200_000]
])

describe('rendererLine', () => {
  const line = rendererLine(report, sizes)

  it('turns paths into extension and size and never writes a path', () => {
    expect(line.active).toEqual({ kind: 'doc', view: 'rendered', ext: 'md', bytes: 4000 })
    expect(JSON.stringify(line)).not.toContain('QuizLab')
    expect(JSON.stringify(line)).not.toContain('/Users/me')
  })

  it('sums each open doc once; an unreadable one adds nothing', () => {
    expect(line.docs).toEqual({ open: 3, bytes: 1_204_000, largestBytes: 1_200_000 })
    expect(line.tabsTotal).toBe(6)
  })

  it('groups slow keys by the tab context, a tab that closed meanwhile has no context', () => {
    expect(line.slowKeys).toEqual([
      { tab: { kind: 'doc', view: 'rendered', ext: 'md', bytes: 4000 }, n: 2, max: 120, meanMs: 72 },
      { tab: null, n: 1, max: 24, meanMs: 24 }
    ])
  })

  it('no active tab is null', () => {
    expect(rendererLine({ ...report, active: null }, sizes).active).toBeNull()
  })
})

describe('pathsToSize', () => {
  it('sizes each open doc and referenced file once', () => {
    expect(pathsToSize(report).sort()).toEqual(['/Users/me/outside.txt', 'Projects/QuizLab/notes.md', 'data/big.CSV'])
  })
})

describe('extOf', () => {
  it('reads the last extension, lowercase; none for a dotfile or a bare name', () => {
    expect(extOf('a/b/Data.CSV')).toBe('csv')
    expect(extOf('a.b/README')).toBe('')
    expect(extOf('.env')).toBe('')
  })
})

describe('composeLine', () => {
  it('sums processes and rounds', () => {
    const line = composeLine({
      run: 'r1',
      now: new Date('2026-03-07T10:00:00.000Z'),
      version: '1.2.3',
      uptimeSec: 3600.4,
      metrics: [
        { type: 'Browser', cpu: { percentCPUUsage: 3.14 }, memory: { workingSetSize: 204800 } },
        { type: 'Tab', name: 'Pomade', cpu: { percentCPUUsage: 101.26 }, memory: { workingSetSize: 1_433_600 } },
        { type: 'Utility', serviceName: 'network.mojom.NetworkService', cpu: { percentCPUUsage: 0 }, memory: { workingSetSize: 10240 } }
      ],
      ptys: { live: 4, ringChars: 409_600 },
      macPtys: { used: 87, pool: 511 },
      renderer: null,
      costMs: 2.345
    })
    expect(line).toEqual({
      ev: 'minute',
      run: 'r1',
      t: '2026-03-07T10:00:00.000Z',
      v: '1.2.3',
      up: 3600,
      procs: [
        { type: 'Browser', cpu: 3.1, memMB: 200 },
        { type: 'Tab', name: 'Pomade', cpu: 101.3, memMB: 1400 },
        { type: 'Utility', name: 'network.mojom.NetworkService', cpu: 0, memMB: 10 }
      ],
      cpu: 104.4,
      memMB: 1610,
      ptys: { live: 4, ringKB: 400 },
      macPtys: { used: 87, pool: 511 },
      r: null,
      costMs: 2.3
    })
  })
})
