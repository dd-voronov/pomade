#!/usr/bin/env node
// What each e2e spec took in its last whole run, against the committed list (e2e/spec-times.json).
//
//   npm run e2e:times              # totals against the budget, what grew, the slowest specs
//   npm run e2e:times -- --all     # every spec
//   npm run e2e:times -- --save    # take these times into the committed list; specs without any keep theirs
//
// e2e/fixtures/spec-times.ts notes the times during every run, so a run split in shards needs nothing
// more. It only informs: times on a busy Mac vary, and it always exits 0.
// The pure part is exported for src/main/spec-times-script.unit.test.ts.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** @typedef {{ project: string, at: string, seconds: number, launches: number, tests: { title: string, seconds: number }[] }} Taken */
/** @typedef {{ seconds: number, launches: number, tests: number, slow?: string[] }} Listed */
/** @typedef {{ budgetMinutes: Record<string, number>, specs: Record<string, Listed> }} List */

const SLOW_TEST_S = 5
const GREW_BY = 0.3
const GREW_S = 3

/** What a spec took, as the committed list holds it.
 *  @param {Taken} t
 *  @returns {Listed} */
export function listed(t) {
  const slow = t.tests.filter((x) => x.seconds > SLOW_TEST_S).map((x) => x.title)
  return { seconds: t.seconds, launches: t.launches, tests: t.tests.length, ...(slow.length > 0 ? { slow } : {}) }
}

/** The lines worth a look: specs that grew, new specs, new slow tests.
 *  @param {Record<string, Taken>} taken
 *  @param {List} list
 *  @returns {string[]} */
export function growth(taken, list) {
  const lines = []
  for (const [spec, t] of Object.entries(taken)) {
    const was = list.specs[spec]
    if (!was) lines.push(`${spec}: not in the list (${t.seconds} s, ${t.launches} launches, ${t.tests.length} tests)`)
    else {
      if (t.seconds > was.seconds * (1 + GREW_BY) && t.seconds > was.seconds + GREW_S)
        lines.push(`${spec}: ${was.seconds} → ${t.seconds} s (${was.tests} → ${t.tests.length} tests)`)
      if (t.launches > was.launches) lines.push(`${spec}: ${was.launches} → ${t.launches} app launches`)
    }
    for (const x of t.tests)
      if (x.seconds > SLOW_TEST_S && !was?.slow?.includes(x.title)) lines.push(`${spec}: new test over ${SLOW_TEST_S} s: ${x.seconds} s “${x.title}”`)
  }
  return lines
}

/** One line per budget. A budget names one project or several (`heavy + heavy-serial`), in minutes of
 *  its specs added up, which does not depend on the number of workers.
 *  @param {Record<string, Taken>} taken
 *  @param {List} list
 *  @returns {string[]} */
export function totals(taken, list) {
  return Object.entries(list.budgetMinutes).map(([projects, budget]) => {
    const rows = Object.values(taken).filter((t) => projects.split(' + ').includes(t.project))
    const sum = (/** @type {(t: Taken) => number} */ of) => rows.reduce((n, t) => n + of(t), 0)
    const minutes = sum((t) => t.seconds) / 60
    const over = minutes > budget ? ' — OVER' : ''
    return `${projects}: ${rows.length} specs, ${sum((t) => t.tests.length)} tests, ${sum((t) => t.launches)} app launches, ${minutes.toFixed(1)} min of specs, budget ${budget}${over}`
  })
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const dir = join(root, '.e2e-times')
  const file = join(root, 'e2e/spec-times.json')
  const specs = readdirSync(join(root, 'e2e')).filter((f) => f.endsWith('.spec.ts')).map((f) => f.replace(/\.spec\.ts$/, ''))
  /** @type {List} */
  const list = JSON.parse(readFileSync(file, 'utf8'))
  /** @type {Record<string, Taken>} */
  const taken = {}
  for (const spec of specs) if (existsSync(join(dir, `${spec}.json`))) taken[spec] = JSON.parse(readFileSync(join(dir, `${spec}.json`), 'utf8'))

  const say = (/** @type {string} */ title, /** @type {string[]} */ lines) => lines.length > 0 && console.log(`\n${title}\n  ${lines.join('\n  ')}`)
  const times = Object.values(taken).map((t) => t.at).sort()
  if (times.length === 0) return console.log('No spec times yet: run the e2e specs first.')
  const clock = (/** @type {string} */ at) => new Date(at).toLocaleString('sv').slice(0, 16)
  say(`Spec times, noted ${clock(times[0])} to ${clock(times[times.length - 1])}`, totals(taken, list))
  const missing = specs.filter((s) => !taken[s])
  if (missing.length > 0) say('Not a full run', [`${missing.length} of ${specs.length} specs have no time`])
  say('Grew, or new', growth(taken, list))
  const all = process.argv.includes('--all')
  const rows = Object.entries(taken).sort(([, a], [, b]) => b.seconds - a.seconds)
  say(all ? 'Every spec' : 'The slowest (--all: every spec)', rows.slice(0, all ? undefined : 15).map(([spec, t]) => `${t.seconds.toFixed(1).padStart(6)} s ${String(t.launches).padStart(3)} launches ${String(t.tests.length).padStart(3)} tests  ${spec}`))

  if (!process.argv.includes('--save')) return
  const kept = specs.sort().flatMap((s) => (taken[s] ? [[s, listed(taken[s])]] : list.specs[s] ? [[s, list.specs[s]]] : []))
  const text = kept.map(([s, l]) => `    ${JSON.stringify(s)}: ${JSON.stringify(l)}`).join(',\n')
  writeFileSync(file, `{\n  "budgetMinutes": ${JSON.stringify(list.budgetMinutes)},\n  "specs": {\n${text}\n  }\n}\n`)
  console.log(`\nSaved ${Object.keys(taken).length} specs to e2e/spec-times.json.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main()
  } catch (e) {
    console.log(`spec times: ${e instanceof Error ? e.message : String(e)}`)
  }
}
