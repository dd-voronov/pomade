// T-395 — an agent tab's `model` is a persisted field the Tab details editor (T-150 validator) knows:
// a string is accepted and diffed, any other type is refused.

import { describe, expect, it } from 'vitest'
import type { TerminalTab } from '@shared/types'
import { validateAndDiff } from './TabDetails'

const TAB: TerminalTab = {
  id: 't1',
  projectId: 'p1',
  kind: 'agent',
  title: 'Claude',
  termId: 'term-1',
  agentId: 'claude',
  cwd: '/Users/me/quizlab',
  status: 'live',
  model: 'opus'
}

describe('Tab details: an agent tab with a model', () => {
  it('accepts a model and diffs a change of it', () => {
    expect(validateAndDiff(JSON.stringify(TAB), TAB)).toEqual({ ok: true, patch: {} })
    expect(validateAndDiff(JSON.stringify({ ...TAB, model: 'sonnet' }), TAB)).toEqual({ ok: true, patch: { model: 'sonnet' } })
  })

  it('refuses a model that is not a string', () => {
    expect(validateAndDiff(JSON.stringify({ ...TAB, model: 5 }), TAB)).toMatchObject({ ok: false })
  })
})
