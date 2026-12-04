import { describe, expect, it } from 'vitest'

import { expandHome, inProject, planGoto } from './goto-path'

const WS = '/Users/me/ws'
const ROOT = 'Projects/QuizLab'

describe('expandHome', () => {
  it('expands a leading ~ only', () => {
    expect(expandHome('~', '/Users/me')).toBe('/Users/me')
    expect(expandHome('~/notes/a.md', '/Users/me')).toBe('/Users/me/notes/a.md')
    expect(expandHome('~other/a.md', '/Users/me')).toBe('~other/a.md')
    expect(expandHome('docs/~/a.md', '/Users/me')).toBe('docs/~/a.md')
  })
})

describe('planGoto — relative input', () => {
  it('reads against the project root first and keeps the workspace-relative form', () => {
    expect(planGoto('private/prototypes', WS, ROOT)).toEqual({
      rel: 'private/prototypes',
      projectRel: 'Projects/QuizLab/private/prototypes',
      projectProbeBase: null
    })
  })

  it('drops a leading ./ and trailing slashes', () => {
    const plan = planGoto('./private/prototypes///', WS, ROOT)
    expect(plan.rel).toBe('private/prototypes')
    expect(plan.projectRel).toBe('Projects/QuizLab/private/prototypes')
  })

  it('a workspace-relative form stays a candidate (project-first then workspace)', () => {
    const plan = planGoto('Projects/QuizLab/private/x.md', WS, ROOT)
    expect(plan.rel).toBe('Projects/QuizLab/private/x.md')
    expect(plan.projectRel).toBe('Projects/QuizLab/Projects/QuizLab/private/x.md')
  })

  it('an empty remainder (./) names the project root', () => {
    expect(planGoto('./', WS, ROOT).projectRel).toBe(ROOT)
  })

  it('a .. input is probed from the project root; it has no workspace-relative form', () => {
    expect(planGoto('../Nora/README.md', WS, ROOT)).toEqual({
      rel: null,
      projectRel: null,
      projectProbeBase: '/Users/me/ws/Projects/QuizLab'
    })
    expect(planGoto('a/../b', WS, ROOT).projectProbeBase).toBe('/Users/me/ws/Projects/QuizLab')
  })

  it('a .. input with an unknown workspace root has no probe base', () => {
    expect(planGoto('../x', '', ROOT).projectProbeBase).toBeNull()
  })

  it('a dotted name is not an escape', () => {
    expect(planGoto('..hidden/a', WS, ROOT).projectRel).toBe('Projects/QuizLab/..hidden/a')
  })

  it('the Workspace project (root ``) has no project-first step', () => {
    expect(planGoto('docs/a.md', WS, '')).toEqual({
      rel: 'docs/a.md',
      projectRel: null,
      projectProbeBase: null
    })
    expect(planGoto('../x', WS, '').projectProbeBase).toBeNull()
  })
})

describe('planGoto — absolute input', () => {
  it('maps a path inside the workspace to its relative form, with no project-first step', () => {
    expect(planGoto(`${WS}/Projects/QuizLab/a.md`, WS, ROOT)).toEqual({
      rel: 'Projects/QuizLab/a.md',
      projectRel: null,
      projectProbeBase: null
    })
    expect(planGoto(WS, WS, ROOT).rel).toBe('')
  })

  it('a path outside the workspace, or a sibling prefix, has no relative form', () => {
    expect(planGoto('/Users/me/other/a.md', WS, ROOT).rel).toBeNull()
    expect(planGoto('/Users/me/ws-two/a.md', WS, ROOT).rel).toBeNull()
    expect(planGoto('/a.md', '', ROOT).rel).toBeNull()
  })
})

describe('inProject', () => {
  it('is true for the project root and anything under it', () => {
    expect(inProject(ROOT, ROOT)).toBe(true)
    expect(inProject('Projects/QuizLab/a.md', ROOT)).toBe(true)
  })

  it('is false for a sibling prefix, another project and an unmapped path', () => {
    expect(inProject('Projects/QuizLab2/a.md', ROOT)).toBe(false)
    expect(inProject('Projects/Nora/a.md', ROOT)).toBe(false)
    expect(inProject(null, ROOT)).toBe(false)
  })

  it('is true for everything workspace-relative in the Workspace project', () => {
    expect(inProject('docs/a.md', '')).toBe(true)
    expect(inProject(null, '')).toBe(false)
  })
})
