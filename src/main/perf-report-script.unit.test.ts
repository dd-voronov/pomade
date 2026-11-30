// scripts/perf-report.mjs: the log's statistics, runs and early-vs-late, memory growth, a trace's
// self time per function, and the CLI over a folder.

import { spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// @ts-expect-error — a plain .mjs script, typed by its JSDoc for tsconfig.scripts.json only
import * as report from '../../scripts/perf-report.mjs'

const SCRIPT = resolve(__dirname, '../../scripts/perf-report.mjs')

interface MinuteOpts {
  run?: string
  up: number
  p95?: number
  n?: number
  slow?: number
  heap?: number
  tabs?: number
  view?: 'raw' | 'live' | 'rendered'
}

function minute(o: MinuteOpts): Record<string, unknown> {
  const n = o.n ?? 20
  return {
    ev: 'minute',
    run: o.run ?? 'r1',
    t: new Date(Date.UTC(2026, 2, 7) + o.up * 1000).toISOString(),
    v: '1.0.0',
    up: o.up,
    procs: [{ type: 'Tab', cpu: 5, memMB: 300 + o.up / 360 }],
    cpu: 5,
    memMB: 300,
    ptys: { live: 1, ringKB: 10 },
    r: {
      keys: { n, slow: o.slow ?? 0, p50: 0, p95: o.p95 ?? 0, max: o.p95 ?? 0 },
      slowKeys: [],
      longTasks: { n: 0, ms: 0, max: 0 },
      heap: { usedMB: o.heap ?? 100, totalMB: 400 },
      domNodes: 1000,
      tabs: { doc: o.tabs ?? 3 },
      tabsTotal: o.tabs ?? 3,
      docs: { open: 3, bytes: 3000, largestBytes: 1000 },
      terminals: { views: 1, lines: 100 },
      active: { kind: 'doc', view: o.view ?? 'live', ext: 'md', bytes: 1000 },
      costMs: { observers: 0.1, collect: 0.5 }
    },
    costMs: 1
  }
}

describe('statistics', () => {
  it('spearman reads monotone links whatever their shape; constant data has none', () => {
    expect(report.spearman([1, 2, 3, 4], [1, 4, 9, 100])).toBeCloseTo(1)
    expect(report.spearman([1, 2, 3, 4], [4, 3, 2, 1])).toBeCloseTo(-1)
    expect(report.spearman([1, 2, 3], [5, 5, 5])).toBeNull()
    expect(report.slope([0, 1, 2], [1, 3, 5])).toBeCloseTo(2)
  })

  it('a verdict needs 20 minutes', () => {
    expect(report.verdict(0.9, 10)).toBe('too little data')
    expect(report.verdict(0.6, 30)).toBe('strong: delay grows with it')
    expect(report.verdict(0.05, 30)).toBe('no link')
  })
})

describe('parseLog', () => {
  it('splits minutes from start / quit lines and skips torn ones', () => {
    const text = [
      JSON.stringify({ ev: 'start', run: 'r1', t: 'x', v: '1', up: 0, pid: 1, prevClean: null }),
      JSON.stringify(minute({ up: 60 })),
      '{"ev":"minute","t":',
      '',
      JSON.stringify({ ev: 'quit', run: 'r1', t: 'y', v: '1', up: 70 })
    ].join('\n')
    const parsed = report.parseLog(text)
    expect(parsed.lines).toHaveLength(1)
    expect(parsed.events.map((e: { ev: string }) => e.ev)).toEqual(['start', 'quit'])
    expect(parsed.skipped).toBe(1)
  })
})

describe('typing', () => {
  it('finds delay growing with tabs, and none with a factor that does not move it', () => {
    const lines = Array.from({ length: 40 }, (_, i) => minute({ up: i * 60, tabs: 10 + i, p95: i * 2, view: i % 2 ? 'raw' : 'rendered' }))
    const factors = report.typingFactors(report.typingMinutes(lines))
    const tabs = factors.find((f: { label: string }) => f.label === 'open tabs')
    expect(tabs.verdict).toBe('strong: delay grows with it')
    expect(tabs.buckets).toHaveLength(4)
    const heap = factors.find((f: { label: string }) => f.label === 'JS heap (MB)')
    expect(heap.verdict).toBe('no variation')
  })

  it('a minute without key presses is no typing minute', () => {
    expect(report.typingMinutes([minute({ up: 0, n: 0 }), { ...minute({ up: 60 }), r: null }])).toHaveLength(0)
  })

  it('groups by active view', () => {
    const lines = [minute({ up: 0, view: 'raw', n: 10, slow: 5 }), minute({ up: 60, view: 'rendered', n: 30, slow: 3 })]
    expect(report.typingByView(lines).map((g: { key: string; slowShare: number }) => [g.key, g.slowShare])).toEqual([
      ['doc rendered .md', 0.1],
      ['doc raw .md', 0.5]
    ])
  })
})

describe('runs', () => {
  const lines = [
    ...Array.from({ length: 200 }, (_, i) => minute({ run: 'a', up: i * 60, p95: i < 60 ? 0 : 40 })),
    ...Array.from({ length: 5 }, (_, i) => minute({ run: 'b', up: i * 60 }))
  ]
  const events = [
    { ev: 'start', run: 'a', t: '2026-03-07T00:00:00.000Z', v: '1.0.0', up: 0, pid: 1, prevClean: null },
    { ev: 'quit', run: 'a', t: '2026-03-07T03:20:00.000Z', v: '1.0.0', up: 12000 },
    { ev: 'start', run: 'b', t: '2026-03-07T04:00:00.000Z', v: '1.0.0', up: 0, pid: 2, prevClean: true }
  ]

  it('lists each run with its end, or none without a quit line', () => {
    const runs = report.runList(lines, events)
    expect(runs.map((r: { run: string; clean: boolean }) => [r.run, r.clean])).toEqual([
      ['a', true],
      ['b', false]
    ])
    expect(runs[0].hours).toBeCloseTo(12000 / 3600)
  })

  it('compares the first and the last hour of a long run', () => {
    const evl = report.earlyVsLate(lines)
    expect(evl).toHaveLength(1)
    expect(evl[0].run).toBe('a')
    expect(evl[0].early.p95).toBe(0)
    expect(evl[0].late.p95).toBe(40)
    expect(evl[0].verdict).toMatch(/^strong: delay grows/)
  })

  it('splits runs by id even when uptime keeps rising', () => {
    expect(report.runsOf([minute({ run: 'x', up: 60 }), minute({ run: 'y', up: 120 })])).toHaveLength(2)
  })
})

describe('memory', () => {
  it('tells unbounded growth from a plateau', () => {
    const hours = Array.from({ length: 40 }, (_, i) => i / 4)
    expect(report.growth(hours, hours.map((h) => 100 + h * 10)).verdict).toBe('grows without bound so far')
    expect(report.growth(hours, hours.map((h) => (h < 3 ? 100 + h * 50 : 250))).verdict).toBe('grows, then levels off')
    expect(report.growth(hours, hours.map((h) => 100 + (h % 2))).verdict).toBe('flat')
    expect(report.growth(hours, hours.map((h) => 100 + h * 10 - (h % 3) * 40)).verdict).toBe('grows, with drops')
    expect(report.growth([0, 1], [1, 2]).verdict).toBe('too little data (under 1 h)')
    const minutes = Array.from({ length: 40 }, (_, i) => i / 60)
    expect(report.growth(minutes, minutes.map((h) => 100 + h * 1000)).verdict).toBe('too little data (under 1 h)')
  })
})

describe('profileFunctions', () => {
  it('sums self time per function per process from ProfileChunk samples, idle left out', () => {
    const frame = (functionName: string, lineNumber = 0): Record<string, unknown> => ({ functionName, url: 'file:///app/out/renderer/assets/index.js', lineNumber, columnNumber: 4 })
    const trace = {
      traceEvents: [
        { ph: 'M', name: 'process_name', pid: 7, args: { name: 'Renderer' } },
        {
          name: 'ProfileChunk', pid: 7, id: '0x1',
          args: { data: { cpuProfile: { nodes: [{ id: 1, callFrame: frame('(root)') }, { id: 2, parent: 1, callFrame: frame('layout', 9) }, { id: 3, parent: 1, callFrame: frame('(idle)') }], samples: [2, 2, 3] }, timeDeltas: [0, 1000, 2000] } }
        },
        {
          name: 'ProfileChunk', pid: 7, id: '0x1',
          args: { data: { cpuProfile: { nodes: [{ id: 4, parent: 2, callFrame: frame('') }], samples: [4, 2] }, timeDeltas: [5000, 3000] } }
        }
      ]
    }
    const [proc] = report.profileFunctions(trace)
    expect(proc.process).toBe('Renderer')
    // A sample lasts until the next: layout 1 + 2 ms (the last sample adds 0), the anonymous one
    // 3 ms; the idle sample's 5 ms are left out.
    expect(proc.totalMs).toBe(6)
    expect(proc.functions).toEqual([
      { name: 'layout', where: 'index.js:10:5', ms: 3 },
      { name: '(anonymous)', where: 'index.js:1:5', ms: 3 }
    ])
  })
})

describe('the CLI', () => {
  let dir: string
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pomade-t334-report-'))
    const day = [
      JSON.stringify({ ev: 'start', run: 'a', t: '2026-03-07T00:00:00.000Z', v: '1.0.0', up: 0, pid: 1, prevClean: false }),
      ...Array.from({ length: 30 }, (_, i) => JSON.stringify(minute({ run: 'a', up: (i + 1) * 60, p95: i })))
    ]
    await fs.writeFile(join(dir, '2026-03-07.jsonl'), `${day.join('\n')}\n`)
    await fs.writeFile(join(dir, 'profile-2026-03-07-010203.json'), JSON.stringify({ traceEvents: [] }))
  })
  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('prints every section for a folder', () => {
    const res = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' })
    expect(res.status).toBe(0)
    expect(res.stdout).toContain('30 minute(s)')
    expect(res.stdout).toContain('RUNS')
    expect(res.stdout).toContain('no clean quit')
    expect(res.stdout).toContain('the run before it had no clean quit')
    expect(res.stdout).toContain('1. TYPING DELAY')
    expect(res.stdout).toContain('2. MEMORY OVER EACH RUN')
    expect(res.stdout).toContain('3. PROFILES (1)')
    expect(res.stdout).toContain('no JS samples in this trace')
  })

  it('without a folder prints its usage and fails', () => {
    const res = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })
    expect(res.status).toBe(2)
    expect(res.stderr).toContain('usage:')
  })
})
