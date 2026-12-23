// The e2e times report (scripts/spec-times.mjs): what it calls grown, and the totals.

import { describe, expect, it } from 'vitest'

// @ts-expect-error — a plain .mjs script, no declaration file
import { growth, listed, totals } from '../../scripts/spec-times.mjs'

const took = (seconds: number, launches = 1, tests = [{ title: 'opens', seconds: 1 }], project = 'light') => ({ project, at: '2026-01-01T00:00:00Z', seconds, launches, tests })
const list = (specs: object) => ({ budgetMinutes: { light: 1, 'heavy + heavy-serial': 2 }, specs })

describe('spec times', () => {
  it('names a spec that grew by more than 30% and 3 s, not one that grew by only one of them', () => {
    const base = list({ a: { seconds: 10, launches: 1, tests: 1 }, b: { seconds: 2, launches: 1, tests: 1 }, c: { seconds: 60, launches: 1, tests: 1 } })
    expect(growth({ a: took(14), b: took(4.5), c: took(70) }, base)).toEqual(['a: 10 → 14 s (1 → 1 tests)'])
  })

  it('names more app launches, a new spec, and a test over 5 s that the list does not know', () => {
    const slow = [{ title: 'known', seconds: 6 }, { title: 'fresh', seconds: 5.1 }, { title: 'quick', seconds: 5 }]
    const base = list({ a: { seconds: 12, launches: 1, tests: 1, slow: ['known'] } })
    expect(growth({ a: took(12, 2, slow), b: took(1) }, base)).toEqual([
      'a: 1 → 2 app launches',
      'a: new test over 5 s: 5.1 s “fresh”',
      'b: not in the list (1 s, 1 launches, 1 tests)'
    ])
    expect(listed(took(12, 2, slow))).toEqual({ seconds: 12, launches: 2, tests: 3, slow: ['known', 'fresh'] })
  })

  it('adds up the projects a budget names', () => {
    const lines = totals({ a: took(90), b: took(30, 2, undefined, 'heavy'), c: took(30, 3, undefined, 'heavy-serial') }, list({}))
    expect(lines).toEqual([
      'light: 1 specs, 1 tests, 1 app launches, 1.5 min of specs, budget 1 — OVER',
      'heavy + heavy-serial: 2 specs, 2 tests, 5 app launches, 1.0 min of specs, budget 2'
    ])
  })
})
