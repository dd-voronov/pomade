#!/usr/bin/env node
// ============================================================================
// Pomade — read the performance log and the captured profiles (T-334).
//
// HOW TO RUN
//   node scripts/perf-report.mjs <perf-folder> [--days N] [--top N]
//
//   <perf-folder>  the folder holding `<day>.jsonl` and `profile-*.json`
//                  (`<workspace>/Apps/Pomade/perf`, a dev build's `Apps/Pomade/dev/perf`)
//   --days N       only the last N days of the log (default: all of it)
//   --top N        functions listed per profile (default 15)
//
// WHAT IT ANSWERS
//   1. Typing delay — does the delay from key press to the next paint grow with uptime, open
//      tabs, terminal lines held, terminal output in main, document size, the JS heap? Spearman
//      rank correlation of each minute's p95 against each factor, with the factor split in
//      quartiles; and the delay per active tab kind and document view (Raw / Live / Rendered).
//   Runs — every launch from its `start` line to its `quit` line (or "no clean quit"), and for
//      runs of 2 h or more, typing in the first hour against the last, and p95 against uptime.
//   2. Memory — per Pomade run (a run ends where uptime drops): does the renderer's JS heap and
//      working set grow without bound, or level off?
//   3. Profiles — which functions take the most self time in each captured profile, per process.
//
// The log format is docs/contracts/perf-log.md. Pure functions are exported for the unit test
// (src/main/perf-report-script.unit.test.ts); the CLI runs only when this file is the entry.
// ============================================================================

import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/
const PROFILE_FILE = /^profile-\d{4}-\d{2}-\d{2}-\d{6}\.json$/

// ── Reading ──────────────────────────────────────────────────────────────────

/** Parse JSONL text: minute lines into `lines`, `start` / `quit` lines into `events`; a torn or
 *  foreign line is skipped and counted.
 *  @param {string} text
 *  @returns {{ lines: any[], events: any[], skipped: number }} */
export function parseLog(text) {
  const lines = []
  const events = []
  let skipped = 0
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue
    try {
      const line = JSON.parse(raw)
      if (!line || typeof line.t !== 'string' || typeof line.up !== 'number') skipped += 1
      else if (line.ev === 'start' || line.ev === 'quit') events.push(line)
      else lines.push(line)
    } catch {
      skipped += 1
    }
  }
  return { lines, events, skipped }
}

/** @param {string} dir @param {number | null} days */
async function readLogDir(dir, days) {
  const names = (await fs.readdir(dir)).filter((n) => DAY_FILE.test(n)).sort()
  const picked = days ? names.slice(-days) : names
  const all = []
  const events = []
  let skipped = 0
  for (const name of picked) {
    const parsed = parseLog(await fs.readFile(join(dir, name), 'utf8'))
    all.push(...parsed.lines)
    events.push(...parsed.events)
    skipped += parsed.skipped
  }
  return { files: picked, lines: all, events, skipped }
}

// ── Statistics ───────────────────────────────────────────────────────────────

/** Average ranks (ties share their mean rank). @param {number[]} xs */
function ranks(xs) {
  const order = xs.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0])
  const out = new Array(xs.length)
  for (let i = 0; i < order.length; ) {
    let j = i
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j += 1
    const r = (i + j) / 2 + 1
    for (let k = i; k <= j; k += 1) out[order[k][1]] = r
    i = j + 1
  }
  return out
}

/** Pearson correlation; null when either side is constant or there are < 3 points.
 *  @param {number[]} xs @param {number[]} ys */
export function pearson(xs, ys) {
  const n = xs.length
  if (n < 3) return null
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i += 1) {
    sxy += (xs[i] - mx) * (ys[i] - my)
    sxx += (xs[i] - mx) ** 2
    syy += (ys[i] - my) ** 2
  }
  if (sxx === 0 || syy === 0) return null
  return sxy / Math.sqrt(sxx * syy)
}

/** Spearman rank correlation. @param {number[]} xs @param {number[]} ys */
export function spearman(xs, ys) {
  return pearson(ranks(xs), ranks(ys))
}

/** Least-squares slope of ys over xs; null with < 2 distinct xs. @param {number[]} xs @param {number[]} ys */
export function slope(xs, ys) {
  const n = xs.length
  if (n < 2) return null
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let num = 0
  let den = 0
  for (let i = 0; i < n; i += 1) {
    num += (xs[i] - mx) * (ys[i] - my)
    den += (xs[i] - mx) ** 2
  }
  return den === 0 ? null : num / den
}

/** @param {number[]} xs */
function median(xs) {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** @param {number[]} xs */
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

/** How strong a correlation reads, in words. @param {number | null} rho @param {number} n */
export function verdict(rho, n) {
  if (n < 20) return 'too little data'
  if (rho === null) return 'no variation'
  const a = Math.abs(rho)
  const dir = rho > 0 ? 'grows with it' : 'falls as it grows'
  if (a >= 0.5) return `strong: delay ${dir}`
  if (a >= 0.3) return `moderate: delay ${dir}`
  if (a >= 0.1) return 'weak'
  return 'no link'
}

// ── Typing delay ─────────────────────────────────────────────────────────────

/** The factors typing delay is checked against: label and how to read it off a line. */
/** @type {[string, (l: any) => number | null][]} */
export const FACTORS = [
  ['uptime (h)', (l) => l.up / 3600],
  ['open tabs', (l) => l.r.tabsTotal],
  ['terminal lines held', (l) => l.r.terminals.lines],
  ['terminal output in main (KB)', (l) => l.ptys.ringKB],
  ['open docs total (KB)', (l) => l.r.docs.bytes / 1024],
  ['active doc size (KB)', (l) => (l.r.active?.kind === 'doc' && l.r.active.bytes !== undefined ? l.r.active.bytes / 1024 : null)],
  ['JS heap (MB)', (l) => l.r.heap?.usedMB ?? null],
  ['DOM nodes', (l) => l.r.domNodes],
  ['renderer busy, long tasks (ms/min)', (l) => l.r.longTasks.ms]
]

/** Minutes the Owner typed in: renderer data present and at least one key press. @param {any[]} lines */
export function typingMinutes(lines) {
  return lines.filter((l) => l.r && l.r.keys && l.r.keys.n > 0)
}

/** Each factor against each typing minute's p95: rho, n, verdict and quartile buckets.
 *  @param {any[]} minutes */
export function typingFactors(minutes) {
  return FACTORS.map(([label, read]) => {
    const pts = []
    for (const l of minutes) {
      const x = read(l)
      if (typeof x === 'number' && Number.isFinite(x)) pts.push([x, l.r.keys.p95, l.r.keys.slow / l.r.keys.n])
    }
    const rho = spearman(
      pts.map((p) => p[0]),
      pts.map((p) => p[1])
    )
    const sorted = [...pts].sort((a, b) => a[0] - b[0])
    const buckets = []
    for (let q = 0; q < 4 && sorted.length >= 4; q += 1) {
      const part = sorted.slice(Math.floor((q * sorted.length) / 4), Math.floor(((q + 1) * sorted.length) / 4))
      if (part.length === 0) continue
      buckets.push({
        from: part[0][0],
        to: part[part.length - 1][0],
        p95: mean(part.map((p) => p[1])),
        slowShare: mean(part.map((p) => p[2]))
      })
    }
    return { label, n: pts.length, rho, verdict: verdict(rho, pts.length), buckets }
  })
}

/** Typing per active tab: kind, and for a doc its view. @param {any[]} minutes */
export function typingByView(minutes) {
  const groups = new Map()
  for (const l of minutes) {
    const a = l.r.active
    const key = a ? (a.kind === 'doc' ? `doc ${a.view ?? '?'}${a.ext ? ` .${a.ext}` : ''}` : a.kind) : '(none)'
    const g = groups.get(key) ?? { key, minutes: 0, presses: 0, slow: 0, p95: [], max: 0 }
    g.minutes += 1
    g.presses += l.r.keys.n
    g.slow += l.r.keys.slow
    g.p95.push(l.r.keys.p95)
    g.max = Math.max(g.max, l.r.keys.max)
    groups.set(key, g)
  }
  return [...groups.values()]
    .map((g) => ({ key: g.key, minutes: g.minutes, presses: g.presses, slowShare: g.slow / g.presses, p95: median(g.p95), max: g.max }))
    .sort((a, b) => b.presses - a.presses)
}

// ── Memory over a run ────────────────────────────────────────────────────────

/** Split minute lines into Pomade runs: by run id; a line without one starts a new run where
 *  uptime drops or the version changes.
 *  @param {any[]} lines */
export function runsOf(lines) {
  const runs = []
  let cur = []
  for (const l of lines) {
    const prev = cur[cur.length - 1]
    if (prev && (l.run !== prev.run || l.up < prev.up || l.v !== prev.v)) {
      runs.push(cur)
      cur = []
    }
    cur.push(l)
  }
  if (cur.length) runs.push(cur)
  return runs
}

/** The renderer's working set (the largest `Tab` process) in a line. @param {any} l */
function rendererMem(l) {
  const tabs = (l.procs ?? []).filter((p) => p.type === 'Tab')
  return tabs.length ? Math.max(...tabs.map((p) => p.memMB)) : null
}

/** Does a series grow without bound over a run? Flat when the end is within 5% of the start;
 *  levelling off when the second half climbs at under a quarter of the run's overall rate; without
 *  bound when it keeps climbing and the last quarter never comes back down to the first
 *  quarter's peak.
 *  @param {number[]} hours @param {number[]} values */
export function growth(hours, values) {
  const n = values.length
  const s = slope(hours, values)
  if (n < 8 || s === null || hours[n - 1] - hours[0] < 1) {
    return { slopePerHour: s, verdict: 'too little data (under 1 h)', first: values[0] ?? 0, last: values[n - 1] ?? 0 }
  }
  const q = Math.floor(n / 4)
  const firstPeak = Math.max(...values.slice(0, q))
  const lastLow = Math.min(...values.slice(n - q))
  const first = median(values.slice(0, q))
  const last = median(values.slice(n - q))
  const half = Math.floor(n / 2)
  const s2 = slope(hours.slice(half), values.slice(half)) ?? 0
  let v = 'grows, with drops'
  if (s <= 0 || last <= first * 1.05) v = 'flat'
  else if (s2 <= s * 0.25) v = 'grows, then levels off'
  else if (lastLow > firstPeak) v = 'grows without bound so far'
  return { slopePerHour: s, verdict: v, first, last }
}

/** Per run: length, and growth of the JS heap and the renderer's working set. @param {any[]} lines */
export function memoryRuns(lines) {
  return runsOf(lines).map((run) => {
    const withHeap = run.filter((l) => l.r?.heap)
    const withMem = run.filter((l) => rendererMem(l) !== null)
    return {
      start: run[0].t,
      end: run[run.length - 1].t,
      hours: (run[run.length - 1].up - run[0].up) / 3600,
      minutes: run.length,
      heap: growth(
        withHeap.map((l) => l.up / 3600),
        withHeap.map((l) => l.r.heap.usedMB)
      ),
      rendererMem: growth(
        withMem.map((l) => l.up / 3600),
        withMem.map((l) => rendererMem(l))
      )
    }
  })
}

/** Every run in the log: from its `start` line (or first minute) to its `quit` line, or "no clean
 *  quit" with the last minute seen.
 *  @param {any[]} lines @param {any[]} events */
export function runList(lines, events) {
  const byRun = new Map()
  const get = (id) => {
    const r = byRun.get(id) ?? { run: id, start: null, quit: null, first: null, last: null, minutes: 0, prevClean: null, v: null }
    byRun.set(id, r)
    return r
  }
  for (const e of events) {
    const r = get(e.run)
    if (e.ev === 'start') {
      r.start = e
      r.prevClean = e.prevClean
      r.v = e.v
    } else r.quit = e
  }
  for (const run of runsOf(lines)) {
    const r = get(run[0].run ?? `@${run[0].t}`)
    r.first = run[0]
    r.last = run[run.length - 1]
    r.minutes = run.length
    r.v ??= run[0].v
  }
  return [...byRun.values()]
    .map((r) => {
      const startT = r.start?.t ?? r.first?.t ?? r.quit?.t
      const end = r.quit ?? r.last ?? r.start
      return {
        run: r.run,
        v: r.v,
        start: startT,
        end: end?.t ?? startT,
        clean: r.quit !== null,
        hours: ((end?.up ?? 0) - (r.start?.up ?? r.first?.up ?? 0)) / 3600,
        minutes: r.minutes,
        prevClean: r.prevClean
      }
    })
    .sort((a, b) => String(a.start).localeCompare(String(b.start)))
}

/** Within each run of at least `minHours`: typing in its first hour against its last hour, and the
 *  rank correlation of each typing minute's p95 with uptime.
 *  @param {any[]} lines @param {number} minHours */
export function earlyVsLate(lines, minHours = 2) {
  const out = []
  for (const run of runsOf(lines)) {
    const hours = (run[run.length - 1].up - run[0].up) / 3600
    if (hours < minHours) continue
    const typed = typingMinutes(run)
    const t0 = run[0].up
    const tEnd = run[run.length - 1].up
    const early = typed.filter((l) => l.up - t0 <= 3600)
    const late = typed.filter((l) => tEnd - l.up <= 3600)
    const side = (ms) => {
      const presses = ms.reduce((a, l) => a + l.r.keys.n, 0)
      return {
        minutes: ms.length,
        presses,
        p95: median(ms.map((l) => l.r.keys.p95)),
        slowShare: presses ? ms.reduce((a, l) => a + l.r.keys.slow, 0) / presses : 0,
        longTaskMs: median(ms.map((l) => l.r.longTasks.ms))
      }
    }
    const rho = spearman(
      typed.map((l) => l.up),
      typed.map((l) => l.r.keys.p95)
    )
    out.push({ run: run[0].run ?? `@${run[0].t}`, start: run[0].t, hours, early: side(early), late: side(late), rho, verdict: verdict(rho, typed.length) })
  }
  return out
}

// ── Profiles ─────────────────────────────────────────────────────────────────

/** Self time per function in a Chromium trace's JS samples (`ProfileChunk` events), per process.
 *  @param {any} trace a parsed trace: `{ traceEvents: [...] }` or the bare event array
 *  @returns {{ process: string, pid: number, totalMs: number, functions: { name: string, where: string, ms: number }[] }[]} */
export function profileFunctions(trace) {
  const events = Array.isArray(trace) ? trace : (trace?.traceEvents ?? [])
  const procNames = new Map()
  for (const e of events) {
    if (e.ph === 'M' && e.name === 'process_name') procNames.set(e.pid, e.args?.name ?? '')
  }
  /** @type {Map<string, { pid: number, nodes: Map<number, any>, samples: number[], deltas: number[] }>} */
  const profiles = new Map()
  for (const e of events) {
    if (e.name !== 'ProfileChunk') continue
    const key = `${e.pid}:${e.id}`
    const p = profiles.get(key) ?? { pid: e.pid, nodes: new Map(), samples: [], deltas: [] }
    const data = e.args?.data ?? {}
    for (const node of data.cpuProfile?.nodes ?? []) p.nodes.set(node.id, node)
    p.samples.push(...(data.cpuProfile?.samples ?? []))
    p.deltas.push(...(data.timeDeltas ?? []))
    profiles.set(key, p)
  }
  const byPid = new Map()
  for (const p of profiles.values()) {
    const self = byPid.get(p.pid) ?? new Map()
    // A sample lasts until the next one: sample i gets the delta that follows it.
    for (let i = 0; i < p.samples.length; i += 1) {
      const node = p.nodes.get(p.samples[i])
      if (!node) continue
      const ms = (p.deltas[i + 1] ?? 0) / 1000
      const cf = node.callFrame ?? {}
      const name = cf.functionName || '(anonymous)'
      if (name === '(idle)') continue
      const file = (cf.url ?? '').split('/').pop() ?? ''
      const where = file ? `${file}:${(cf.lineNumber ?? -1) + 1}:${(cf.columnNumber ?? -1) + 1}` : ''
      const k = `${name}\u0000${where}`
      const f = self.get(k) ?? { name, where, ms: 0 }
      f.ms += ms
      self.set(k, f)
    }
    byPid.set(p.pid, self)
  }
  return [...byPid]
    .map(([pid, self]) => {
      const functions = [...self.values()].sort((a, b) => b.ms - a.ms)
      return { process: procNames.get(pid) || `pid ${pid}`, pid, totalMs: functions.reduce((a, f) => a + f.ms, 0), functions }
    })
    .filter((p) => p.totalMs > 0)
    .sort((a, b) => b.totalMs - a.totalMs)
}

// ── Report ───────────────────────────────────────────────────────────────────

const f1 = (n) => (n === null || n === undefined ? '–' : Number(n).toFixed(1))
const f2 = (n) => (n === null || n === undefined ? '–' : Number(n).toFixed(2))
const pct = (n) => `${(n * 100).toFixed(1)}%`

/** The report's text for the log part. @param {{ files: string[], lines: any[], events?: any[], skipped: number }} log */
export function formatLogReport(log) {
  const out = []
  const { lines } = log
  out.push(`Log: ${log.files.length} day file(s), ${lines.length} minute(s)${log.skipped ? `, ${log.skipped} unreadable line(s) skipped` : ''}`)
  if (lines.length === 0) {
    out.push('')
    out.push('RUNS (one per launch)')
    for (const r of runList(lines, log.events ?? [])) out.push(`   ${r.start} → ${r.clean ? `quit ${r.end}` : 'no clean quit'}`)
    return out.join('\n')
  }
  out.push(`From ${lines[0].t} to ${lines[lines.length - 1].t}; ${lines.filter((l) => !l.r).length} minute(s) without the window's part`)
  const cost = lines.map((l) => (l.costMs ?? 0) + (l.r ? l.r.costMs.observers + l.r.costMs.collect : 0))
  out.push(`Sampler cost: median ${f2(median(cost))} ms per minute, max ${f2(Math.max(...cost))} ms`)

  out.push('')
  out.push('RUNS (one per launch)')
  for (const r of runList(lines, log.events ?? [])) {
    const end = r.clean ? `quit ${r.end}` : `no clean quit (last seen ${r.end})`
    const prev = r.prevClean === null ? '' : r.prevClean ? '' : '; the run before it had no clean quit'
    out.push(`   ${r.start} → ${end}: ${f1(r.hours)} h, ${r.minutes} min, v${r.v ?? '?'}${prev}`)
  }
  const evl = earlyVsLate(lines)
  out.push('   Long runs (≥ 2 h): first hour vs last hour of typing')
  if (evl.length === 0) out.push('   - none yet')
  for (const r of evl) {
    const s = (x) => `${x.minutes} min, ${x.presses} presses, median p95 ${f1(x.p95)} ms, slow ${pct(x.slowShare)}, long tasks ${f1(x.longTaskMs)} ms/min`
    out.push(`   - run from ${r.start} (${f1(r.hours)} h)`)
    out.push(`     first hour: ${s(r.early)}`)
    out.push(`     last hour:  ${s(r.late)}`)
    out.push(`     p95 vs uptime within the run: ρ = ${f2(r.rho)} → ${r.verdict}`)
  }

  const minutes = typingMinutes(lines)
  const presses = minutes.reduce((a, l) => a + l.r.keys.n, 0)
  const slow = minutes.reduce((a, l) => a + l.r.keys.slow, 0)
  out.push('')
  out.push('1. TYPING DELAY (key press → next paint)')
  out.push(`   ${minutes.length} minute(s) with typing, ${presses} key presses, ${presses ? pct(slow / presses) : '–'} at ≥ 16 ms`)
  if (minutes.length) {
    out.push(`   per-minute p95: median ${f1(median(minutes.map((l) => l.r.keys.p95)))} ms, worst ${f1(Math.max(...minutes.map((l) => l.r.keys.p95)))} ms; slowest press ${f1(Math.max(...minutes.map((l) => l.r.keys.max)))} ms`)
    out.push('   Does it grow with…  (Spearman ρ of each minute’s p95; quartiles: factor range → mean p95, slow share)')
    for (const f of typingFactors(minutes)) {
      out.push(`   - ${f.label}: ρ = ${f2(f.rho)} over ${f.n} min → ${f.verdict}`)
      if (f.rho !== null) for (const b of f.buckets) out.push(`       ${f1(b.from)}–${f1(b.to)}: p95 ${f1(b.p95)} ms, slow ${pct(b.slowShare)}`)
    }
    out.push('   By active tab and view:')
    for (const g of typingByView(minutes)) {
      out.push(`   - ${g.key}: ${g.minutes} min, ${g.presses} presses, slow ${pct(g.slowShare)}, median p95 ${f1(g.p95)} ms, max ${f1(g.max)} ms`)
    }
  }

  out.push('')
  out.push('2. MEMORY OVER EACH RUN')
  for (const run of memoryRuns(lines)) {
    out.push(`   Run ${run.start} → ${run.end} (${f1(run.hours)} h, ${run.minutes} min):`)
    out.push(`   - JS heap: ${f1(run.heap.first)} → ${f1(run.heap.last)} MB, ${f2(run.heap.slopePerHour)} MB/h → ${run.heap.verdict}`)
    out.push(`   - renderer working set: ${f1(run.rendererMem.first)} → ${f1(run.rendererMem.last)} MB, ${f2(run.rendererMem.slopePerHour)} MB/h → ${run.rendererMem.verdict}`)
  }
  return out.join('\n')
}

/** The report's text for one profile. @param {string} name @param {any} trace @param {number} top */
export function formatProfileReport(name, trace, top) {
  const out = [`   ${name}`]
  const procs = profileFunctions(trace)
  if (procs.length === 0) {
    out.push('     no JS samples in this trace')
    return out.join('\n')
  }
  for (const p of procs) {
    out.push(`     ${p.process} — ${f1(p.totalMs)} ms of JS samples (idle excluded)`)
    for (const fn of p.functions.slice(0, top)) {
      out.push(`       ${f1(fn.ms).padStart(8)} ms  ${pct(fn.ms / p.totalMs).padStart(6)}  ${fn.name}${fn.where ? `  (${fn.where})` : ''}`)
    }
  }
  return out.join('\n')
}

/** @param {string[]} argv */
function parseArgs(argv) {
  /** @type {{ dir: string | null, days: number | null, top: number }} */
  const opts = { dir: null, days: null, top: 15 }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--days') opts.days = Number(argv[++i])
    else if (a === '--top') opts.top = Number(argv[++i])
    else if (!a.startsWith('--')) opts.dir = a
    else throw new Error(`unknown option ${a}`)
  }
  return opts
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (!opts.dir) {
    console.error('usage: node scripts/perf-report.mjs <perf-folder> [--days N] [--top N]')
    process.exit(2)
  }
  const log = await readLogDir(opts.dir, opts.days)
  console.log(formatLogReport(log))
  const profiles = (await fs.readdir(opts.dir)).filter((n) => PROFILE_FILE.test(n)).sort()
  console.log('')
  console.log(`3. PROFILES (${profiles.length}) — self time per function`)
  for (const name of profiles) {
    try {
      const trace = JSON.parse(await fs.readFile(join(opts.dir, name), 'utf8'))
      console.log(formatProfileReport(name, trace, opts.top))
    } catch (err) {
      console.log(`   ${name}: unreadable (${err instanceof Error ? err.message : String(err)})`)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
