// T-403 — a group's session is kept under its group's own tabs key, and shown as the Workspace project's.

import { describe, expect, it } from 'vitest'

import { groupOfTabsKey, groupTabsKey, publicProjectId } from './group-sessions'

describe("a group's tabs key", () => {
  it('names its group, and only a group', () => {
    expect(groupOfTabsKey(groupTabsKey('_Ab3-x'))).toBe('_Ab3-x')
    expect(groupOfTabsKey('p1')).toBeNull()
    expect(groupOfTabsKey('__workspace__')).toBeNull()
    expect(groupOfTabsKey('__group__')).toBeNull()
  })

  it('fits the state file key rule', () => {
    expect(groupTabsKey('-g_1')).toMatch(/^[A-Za-z0-9_-]{1,128}$/)
  })

  it("is shown as the Workspace project's; a project's key as itself", () => {
    expect(publicProjectId(groupTabsKey('g1'))).toBe('__workspace__')
    expect(publicProjectId('p1')).toBe('p1')
    expect(publicProjectId('__workspace__')).toBe('__workspace__')
  })
})
