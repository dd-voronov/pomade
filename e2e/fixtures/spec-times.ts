// Pomade e2e — notes what each spec file took: a Playwright reporter that writes `.e2e-times/<spec>.json`
// for every file that ran whole. The newest run of a file wins, so the parts of a run split in shards add
// up by themselves; `npm run e2e:times` (scripts/spec-times.mjs) reads the folder. It never fails a run.
//
// A run that names its own reporter (`--reporter=…`) leaves this one out.

import type { FullConfig, Reporter, Suite, TestCase, TestResult, TestStep } from '@playwright/test/reporter'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const DIR = join(__dirname, '../../.e2e-times')
/** Runs of a part of a file, or of a file several times over. */
const PARTIAL = /^(-g|-G|--grep.*|--repeat-each.*|--last-failed|--only-changed.*|.*\.ts:\d+.*)$/

interface Spec {
  project: string
  left: number
  from: number
  to: number
  launches: number
  tests: { title: string; seconds: number }[]
}

const seconds = (ms: number): number => Math.round(ms / 100) / 10

export default class SpecTimes implements Reporter {
  private specs = new Map<string, Spec>()

  onBegin(_config: FullConfig, suite: Suite): void {
    if (process.argv.some((a) => PARTIAL.test(a))) return
    for (const test of suite.allTests()) {
      const spec = this.specs.get(test.location.file) ?? {
        project: test.parent.project()?.name ?? '',
        left: 0,
        from: Infinity,
        to: 0,
        launches: 0,
        tests: []
      }
      spec.left++
      this.specs.set(test.location.file, spec)
    }
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const spec = this.specs.get(test.location.file)
    if (!spec || result.status === 'interrupted') return
    // From the file's first hook to its last: its tests run one after another in one worker.
    const see = (start: Date, duration: number): void => {
      spec.from = Math.min(spec.from, start.getTime())
      spec.to = Math.max(spec.to, start.getTime() + duration)
    }
    const walk = (steps: TestStep[]): void => {
      for (const step of steps) {
        see(step.startTime, step.duration)
        if (step.title.startsWith('Launch electron')) spec.launches++
        walk(step.steps)
      }
    }
    see(result.startTime, result.duration)
    walk(result.steps)
    spec.tests.push({ title: test.titlePath().slice(3).join(' › '), seconds: seconds(result.duration) })
    if (--spec.left > 0) return
    try {
      mkdirSync(DIR, { recursive: true })
      const { project, launches, tests } = spec
      const row = { project, at: new Date().toISOString(), seconds: seconds(spec.to - spec.from), launches, tests }
      writeFileSync(join(DIR, `${basename(test.location.file, '.spec.ts')}.json`), JSON.stringify(row))
    } catch (e) {
      console.log(`spec times: ${String(e)}`)
    }
  }
}
