// Pomade — the performance log's line, composed (T-334): pure, so vitest pins it
// (perf-log-core.unit.test.ts). perf-log.ts gathers the inputs and does the I/O.

import type {
  PerfLogLine,
  PerfProcess,
  PerfRendererLine,
  PerfRendererReport,
  PerfTabContext,
  PerfTabRef
} from '@shared/perf-log'

/** What `app.getAppMetrics()` gives per process, narrowed to what a line uses. */
export interface ProcessMetric {
  type: string
  name?: string
  serviceName?: string
  cpu: { percentCPUUsage: number }
  /** Working set in KB. */
  memory: { workingSetSize: number }
}

const round1 = (n: number): number => Math.round(n * 10) / 10

export function processesOf(metrics: readonly ProcessMetric[]): PerfProcess[] {
  return metrics.map((m) => {
    const name = m.serviceName || m.name
    return {
      type: m.type,
      ...(name ? { name } : {}),
      cpu: round1(m.cpu.percentCPUUsage),
      memMB: round1(m.memory.workingSetSize / 1024)
    }
  })
}

/** The extension of a path's file name, lowercase, without the dot; '' when it has none. */
export function extOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** A tab ref as a log line holds it: the path becomes its extension and size, never written. */
export function tabContext(ref: PerfTabRef, sizes: ReadonlyMap<string, number>): PerfTabContext {
  const out: PerfTabContext = { kind: ref.kind }
  if (ref.view) out.view = ref.view
  if (ref.path !== undefined) {
    out.ext = extOf(ref.path)
    const bytes = sizes.get(ref.path)
    if (bytes !== undefined) out.bytes = bytes
  }
  return out
}

/** The renderer's report as a line holds it. `sizes` maps doc paths to their size on disk (a
 *  path missing from it could not be read). */
export function rendererLine(report: PerfRendererReport, sizes: ReadonlyMap<string, number>): PerfRendererLine {
  const ctx = (id: string): PerfTabContext | null => {
    const ref = report.refs[id] as PerfTabRef | undefined
    return ref ? tabContext(ref, sizes) : null
  }
  const unique = [...new Set(report.docPaths)]
  let bytes = 0
  let largestBytes = 0
  for (const p of unique) {
    const b = sizes.get(p) ?? 0
    bytes += b
    largestBytes = Math.max(largestBytes, b)
  }
  return {
    keys: report.keys,
    slowKeys: report.slowKeys.map((s) => ({
      tab: ctx(s.tab),
      n: s.n,
      max: s.max,
      meanMs: s.n ? Math.round(s.sumMs / s.n) : 0
    })),
    longTasks: report.longTasks,
    heap: report.heap,
    domNodes: report.domNodes,
    tabs: report.tabs,
    tabsTotal: Object.values(report.tabs).reduce((a, b) => a + (b ?? 0), 0),
    docs: { open: unique.length, bytes, largestBytes },
    terminals: report.terminals,
    active: report.active === null ? null : ctx(report.active),
    costMs: report.costMs
  }
}

/** Every path a report needs sized: the open docs and the referenced tabs' files. */
export function pathsToSize(report: PerfRendererReport): string[] {
  const out = new Set(report.docPaths)
  for (const ref of Object.values(report.refs)) if (ref.path) out.add(ref.path)
  return [...out]
}

export interface LineInputs {
  run: string
  now: Date
  version: string
  uptimeSec: number
  metrics: readonly ProcessMetric[]
  ptys: { live: number; ringChars: number }
  macPtys: { used: number; pool: number } | null
  renderer: PerfRendererLine | null
  costMs: number
}

export function composeLine(i: LineInputs): PerfLogLine {
  const procs = processesOf(i.metrics)
  return {
    ev: 'minute',
    run: i.run,
    t: i.now.toISOString(),
    v: i.version,
    up: Math.round(i.uptimeSec),
    procs,
    cpu: round1(procs.reduce((a, p) => a + p.cpu, 0)),
    memMB: round1(procs.reduce((a, p) => a + p.memMB, 0)),
    ptys: { live: i.ptys.live, ringKB: Math.round(i.ptys.ringChars / 1024) },
    macPtys: i.macPtys,
    r: i.renderer,
    costMs: round1(i.costMs)
  }
}
