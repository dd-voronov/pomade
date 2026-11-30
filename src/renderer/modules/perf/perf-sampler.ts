// Pomade — the window's half of the performance log (T-334). Measures only.
//
// Two PerformanceObservers run for the window's life: Event Timing (`event`, threshold 16 ms)
// hands over each key press that took ≥ 16 ms from press to the next paint, tagged with the tab
// active when it is reported; `longtask` hands over each stretch of ≥ 50 ms the main thread was
// busy. Nothing runs per keystroke beyond those callbacks: presses under the threshold are only
// counted, by Chromium (`performance.eventCounts`). Once a minute main asks (`perf:collect`) and
// the window answers with the minute (`perf.report`): the key stats, long tasks, JS heap, DOM size,
// open tabs by kind, the open docs' paths (main sizes them), terminal lines held, the active tab —
// and what the sampler itself cost. Any failure is logged once and the sampler carries on.
// Format: docs/contracts/perf-log.md.

import { keyStats, PERF_KEY_THRESHOLD_MS, type PerfRendererReport, type PerfTabRef } from '@shared/perf-log'
import type { Tab, TabKind } from '@shared/types'

import { useToastStore } from '../../hooks/useToast'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { terminalLines } from './live-terminals'

const warned = new Set<string>()
function warnOnce(kind: string, err: unknown): void {
  if (warned.has(kind)) return
  warned.add(kind)
  console.error(`[perf] ${kind} failed (logged once; the sampler carries on)`, err)
}

function activeTabId(): string | null {
  const pid = useWorkspaceStore.getState().activeProjectId
  return useTabsStore.getState().activeTabByProject[pid] ?? null
}

function tabRef(tab: Tab): PerfTabRef {
  if (tab.kind !== 'doc') return { kind: tab.kind }
  return { kind: 'doc', view: tab.mode, ...(tab.path ? { path: tab.path } : {}) }
}

/** Chromium's non-standard heap figures, when present. */
function heapMB(): PerfRendererReport['heap'] {
  const mem = (performance as Performance & { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory
  if (!mem) return null
  const mb = (b: number): number => Math.round((b / 1048576) * 10) / 10
  return { usedMB: mb(mem.usedJSHeapSize), totalMB: mb(mem.totalJSHeapSize) }
}

function keydownCount(): number {
  return performance.eventCounts.get('keydown') ?? 0
}

class Minute {
  slowMs: number[] = []
  slowByTab = new Map<string, { n: number; max: number; sumMs: number }>()
  longTasks = { n: 0, ms: 0, max: 0 }
  observerMs = 0
  keydownsAtStart = keydownCount()
}

/** Start the sampler; returns its stop. Safe to call where an observer type is missing. */
export function startPerfSampler(): () => void {
  let minute = new Minute()
  const observers: PerformanceObserver[] = []
  const supported = PerformanceObserver.supportedEntryTypes

  const observe = (type: string, init: PerformanceObserverInit, onEntries: (list: PerformanceEntryList) => void): void => {
    if (!supported.includes(type)) {
      warnOnce(`observer ${type}`, new Error('entry type not supported'))
      return
    }
    try {
      const obs = new PerformanceObserver((list) => {
        const t0 = performance.now()
        try {
          onEntries(list.getEntries())
        } catch (err) {
          warnOnce(`observer ${type} callback`, err)
        }
        minute.observerMs += performance.now() - t0
      })
      obs.observe(init)
      observers.push(obs)
    } catch (err) {
      warnOnce(`observer ${type}`, err)
    }
  }

  // `durationThreshold` is Event Timing's own option (not yet in the DOM typings).
  const eventInit: PerformanceObserverInit & { durationThreshold: number } = {
    type: 'event',
    durationThreshold: PERF_KEY_THRESHOLD_MS
  }
  observe('event', eventInit, (entries) => {
    let tab: string | null | undefined
    for (const e of entries) {
      if (e.name !== 'keydown') continue
      tab ??= activeTabId() ?? ''
      minute.slowMs.push(e.duration)
      const g = minute.slowByTab.get(tab) ?? { n: 0, max: 0, sumMs: 0 }
      g.n += 1
      g.max = Math.max(g.max, e.duration)
      g.sumMs += e.duration
      minute.slowByTab.set(tab, g)
    }
  })
  observe('longtask', { type: 'longtask' }, (entries) => {
    for (const e of entries) {
      minute.longTasks.n += 1
      minute.longTasks.ms += e.duration
      minute.longTasks.max = Math.max(minute.longTasks.max, e.duration)
    }
  })

  const collect = (): PerfRendererReport => {
    const t0 = performance.now()
    const m = minute
    minute = new Minute()
    const tabs: Partial<Record<TabKind, number>> = {}
    const docPaths: string[] = []
    const byId = new Map<string, Tab>()
    for (const list of Object.values(useTabsStore.getState().tabsByProject)) {
      for (const tab of list) {
        tabs[tab.kind] = (tabs[tab.kind] ?? 0) + 1
        byId.set(tab.id, tab)
        if (tab.kind === 'doc' && tab.path) docPaths.push(tab.path)
      }
    }
    const active = activeTabId()
    const refs: Record<string, PerfTabRef> = {}
    for (const id of [active, ...m.slowByTab.keys()]) {
      const tab = id ? byId.get(id) : undefined
      if (id && tab) refs[id] = tabRef(tab)
    }
    const round = (n: number): number => Math.round(n)
    const report: PerfRendererReport = {
      keys: keyStats(m.slowMs, minute.keydownsAtStart - m.keydownsAtStart),
      slowKeys: [...m.slowByTab].map(([tab, g]) => ({ tab, n: g.n, max: round(g.max), sumMs: round(g.sumMs) })),
      longTasks: { n: m.longTasks.n, ms: round(m.longTasks.ms), max: round(m.longTasks.max) },
      heap: heapMB(),
      domNodes: document.getElementsByTagName('*').length,
      tabs,
      docPaths,
      terminals: terminalLines(),
      active: active && byId.has(active) ? active : null,
      refs,
      costMs: { observers: 0, collect: 0 }
    }
    const r2 = (n: number): number => Math.round(n * 100) / 100
    report.costMs = { observers: r2(m.observerMs), collect: r2(performance.now() - t0) }
    return report
  }

  const offCollect = window.pomade.perf.onCollect((seq) => {
    try {
      void window.pomade.perf.report(seq, collect()).catch((err: unknown) => warnOnce('report', err))
    } catch (err) {
      warnOnce('collect', err)
    }
  })

  const offProfile = window.pomade.perf.onProfile((status) => {
    const push = useToastStore.getState().push
    const options = { tag: 'perf-profile', testId: 'perf-profile-toast' }
    switch (status.state) {
      case 'recording':
        push(`Recording a performance profile for ${status.seconds} s…`, 'info', options)
        break
      case 'saved':
        push(`Performance profile saved: ${status.file}`, 'info', {
          ...options,
          action: {
            label: 'Show in Finder',
            run: () => void window.pomade.app.showItemInFolder(status.path),
            testId: 'perf-profile-reveal'
          }
        })
        break
      case 'busy':
        push('A performance profile is already recording', 'info', options)
        break
      case 'failed':
        push(`Couldn’t capture a performance profile: ${status.message}`, 'error', options)
        break
    }
  })

  return () => {
    offCollect()
    offProfile()
    for (const o of observers) o.disconnect()
  }
}
