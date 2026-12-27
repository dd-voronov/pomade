// The Projects panel's drop resolver over a fixed, hand-built layout: pointer Y → slot (the move and
// its indicator), at every row boundary and band edge, for project and group drags; and the move
// applied through the planners.

import { describe, expect, it } from 'vitest'
import type { Group, Project } from '@shared/types'
import {
  applyDrop,
  resolveDrop,
  type DragItem,
  type LayoutRow,
  type PanelLayout,
  type PanelTree
} from './drop-resolver'
import { childGroups, groupDepth, topLevelTokens, UNGROUPED_ID } from './reorder'

function project(id: string, order: number, groupId?: string): Project {
  return { id, name: id, groupId, rootPath: id, visibleAgents: ['*'], order }
}
function group(id: string, order: number, parentId?: string): Group {
  return { id, name: id, order, parentId }
}

// Row heights of the built layout (px). A depth-1 header is 40, deeper ones 24; rows touch.
const TOP = 40 // the Workspace row above the first section is not a drop row
const GAP = 8
const PROJECT = 32
const EMPTY = 24
const APP_ROWS = 36
const END = 100
const INDENT = 16
const WIDTH = 240
const headerH = (depth: number): number => (depth === 1 ? 40 : 24)

/** Lay the tree out the way the panel renders it: per section a gap, the header, then — when
 *  expanded — its projects (or `No projects`), then its child sections; a collapsed group named in
 *  `lined` has apps' rows under its header; the end zone last. */
function layoutOf(tree: PanelTree, collapsed: string[] = [], lined: string[] = []): PanelLayout {
  const rows: LayoutRow[] = []
  const sections: PanelLayout['sections'] = {}
  let y = TOP
  const push = (kind: LayoutRow['kind'], id: string, h: number, depth: number): void => {
    const left = 8 + Math.max(0, depth - 1) * INDENT
    rows.push({ kind, id, top: y, bottom: y + h, left, right: WIDTH })
    y += h
  }
  const membersOf = (gid: string | undefined): Project[] =>
    tree.projects.filter((p) => p.groupId === gid).sort((a, b) => a.order - b.order)
  const section = (id: string): void => {
    const top = y
    if (id === UNGROUPED_ID) {
      const members = membersOf(undefined)
      if (members.length === 0) return
      push('gap', id, GAP, 1)
      push('ungrouped', id, headerH(1), 1)
      for (const p of members) push('project', p.id, PROJECT, 1)
    } else {
      const depth = groupDepth(tree.groups, id)
      push('gap', id, GAP, depth)
      push('group', id, headerH(depth), depth)
      if (collapsed.includes(id) && lined.includes(id)) push('group-rows', id, APP_ROWS, depth)
      if (!collapsed.includes(id)) {
        const members = membersOf(id)
        const kids = childGroups(tree.groups, id)
        for (const p of members) push('project', p.id, PROJECT, depth + 1)
        if (members.length === 0 && kids.length === 0) push('empty', id, EMPTY, depth + 1)
        for (const k of kids) section(k.id)
      }
    }
    sections[id] = { top, bottom: y }
  }
  for (const t of topLevelTokens(tree.groups, tree.ungroupedOrder)) section(t)
  push('end', '', END, 1)
  return { rows, sections }
}

const row = (l: PanelLayout, kind: LayoutRow['kind'], id: string): LayoutRow =>
  l.rows.find((r) => r.kind === kind && r.id === id)!

// The main fixture:
//   gap A · A(40) · a1 · a2 · gap A1 · A1(24) · No projects
//   gap B · B(40, collapsed)
//   gap C · C(40) · No projects
//   gap U · Ungrouped(40) · u1
//   end
const tree: PanelTree = {
  groups: [group('A', 0), group('A1', 0, 'A'), group('B', 1), group('C', 2)],
  projects: [project('a1', 0, 'A'), project('a2', 1, 'A'), project('u1', 0)],
  ungroupedOrder: 3
}
const layout = layoutOf(tree, ['B'])
const P = (id: string): DragItem => ({ kind: 'project', id })
const G = (id: string): DragItem => ({ kind: 'group', id })
const UNG: DragItem = { kind: 'ungrouped', id: UNGROUPED_ID }

describe('resolveDrop — project dragged', () => {
  it('a project row splits at its midpoint: top half before, bottom half after', () => {
    const r = row(layout, 'project', 'a1')
    const mid = (r.top + r.bottom) / 2
    for (const y of [r.top, mid - 0.5]) {
      expect(resolveDrop(layout, tree, P('u1'), y)).toEqual({
        drop: { kind: 'project-at', groupId: 'A', targetId: 'a1', after: false },
        indicator: { kind: 'line', y: r.top, left: r.left, right: r.right }
      })
    }
    for (const y of [mid, r.bottom - 0.5]) {
      expect(resolveDrop(layout, tree, P('u1'), y)?.drop).toEqual({
        kind: 'project-at',
        groupId: 'A',
        targetId: 'a1',
        after: true
      })
    }
  })

  it('a group header takes it in — appended, or first in the bottom band — shown as a box on the header', () => {
    const h = row(layout, 'group', 'A') // 40px → 12px band
    expect(resolveDrop(layout, tree, P('u1'), h.top)).toEqual({
      drop: { kind: 'project-into', groupId: 'A', first: false },
      indicator: { kind: 'box', top: h.top, bottom: h.bottom, left: h.left, right: h.right, first: false }
    })
    expect(resolveDrop(layout, tree, P('u1'), h.bottom - 12.5)?.drop).toEqual({
      kind: 'project-into',
      groupId: 'A',
      first: false
    })
    const first = resolveDrop(layout, tree, P('u1'), h.bottom - 12)
    expect(first?.drop).toEqual({ kind: 'project-into', groupId: 'A', first: true })
    expect(first?.indicator).toMatchObject({ kind: 'box', first: true })
  })

  it('a collapsed group header takes it in too', () => {
    const h = row(layout, 'group', 'B')
    expect(resolveDrop(layout, tree, P('a1'), h.top + 20)?.drop).toEqual({
      kind: 'project-into',
      groupId: 'B',
      first: false
    })
  })

  it("a folded group's app rows are part of it, down to their last pixel", () => {
    const lined = layoutOf(tree, ['B'], ['B'])
    const r = row(lined, 'group-rows', 'B')
    const h = row(lined, 'group', 'B')
    for (const y of [r.top, r.bottom - 0.5]) {
      expect(resolveDrop(lined, tree, P('u1'), y)).toEqual({
        drop: { kind: 'project-into', groupId: 'B', first: false },
        indicator: { kind: 'box', top: h.top, bottom: h.bottom, left: h.left, right: h.right, first: false }
      })
    }
    expect(resolveDrop(lined, tree, G('A'), r.bottom - 0.5)?.drop).toEqual({
      kind: 'group',
      target: { kind: 'before-section', groupId: 'C' }
    })
  })

  it('`No projects` takes it into that group, shown on the group header', () => {
    const e = row(layout, 'empty', 'C')
    const h = row(layout, 'group', 'C')
    expect(resolveDrop(layout, tree, P('a1'), e.top + 5)).toEqual({
      drop: { kind: 'project-into', groupId: 'C', first: false },
      indicator: { kind: 'box', top: h.top, bottom: h.bottom, left: h.left, right: h.right, first: false }
    })
  })

  it('a gap strip between sections splits between the row above and the header below', () => {
    const g = row(layout, 'gap', 'B') // above: A1's `No projects`; below: B's header
    expect(resolveDrop(layout, tree, P('u1'), g.top + 3)?.drop).toEqual({
      kind: 'project-into',
      groupId: 'A1',
      first: false
    })
    expect(resolveDrop(layout, tree, P('u1'), g.top + 4)?.drop).toEqual({
      kind: 'project-into',
      groupId: 'B',
      first: false
    })
  })

  it('the Ungrouped header and the zone below everything take it out of its group', () => {
    const uh = row(layout, 'ungrouped', UNGROUPED_ID)
    const box = { kind: 'box', top: uh.top, bottom: uh.bottom, left: uh.left, right: uh.right, first: false }
    const out = { kind: 'project-into', groupId: undefined, first: false }
    expect(resolveDrop(layout, tree, P('a1'), uh.top + 1)).toEqual({ drop: out, indicator: box })
    const end = row(layout, 'end', '')
    expect(resolveDrop(layout, tree, P('a1'), end.top)).toEqual({ drop: out, indicator: box })
    expect(resolveDrop(layout, tree, P('a1'), end.bottom + 500)).toEqual({ drop: out, indicator: box })
  })

  it('with Ungrouped hidden the zone below everything shows the drop on itself', () => {
    const t: PanelTree = { ...tree, projects: tree.projects.filter((p) => p.id !== 'u1') }
    const l = layoutOf(t, ['B'])
    const end = row(l, 'end', '')
    expect(resolveDrop(l, t, P('a1'), end.top + 10)).toEqual({
      drop: { kind: 'project-into', groupId: undefined, first: false },
      indicator: { kind: 'box', top: end.top, bottom: end.bottom, left: end.left, right: end.right, first: false }
    })
  })

  it('above the first section (the Workspace row) goes to the first row', () => {
    expect(resolveDrop(layout, tree, P('u1'), 0)?.drop).toEqual({
      kind: 'project-into',
      groupId: 'A',
      first: false
    })
  })
})

describe('resolveDrop — group dragged', () => {
  const gapLine = (id: string): object => {
    const g = row(layout, 'gap', id)
    return { kind: 'line', y: g.top + GAP / 2, left: g.left, right: g.right }
  }

  it('a gap strip places it before the section it opens, the line in that gap', () => {
    const g = row(layout, 'gap', 'B')
    for (const y of [g.top, g.bottom - 0.5]) {
      expect(resolveDrop(layout, tree, G('C'), y)).toEqual({
        drop: { kind: 'group', target: { kind: 'before-section', groupId: 'B' } },
        indicator: gapLine('B')
      })
    }
    expect(resolveDrop(layout, tree, G('A'), row(layout, 'gap', UNGROUPED_ID).top)?.drop).toEqual({
      kind: 'group',
      target: { kind: 'ungrouped-before' }
    })
  })

  it('a header that can take it: top band before, centre into, bottom band into as first child', () => {
    const h = row(layout, 'group', 'B') // 40px → 12px bands
    expect(resolveDrop(layout, tree, G('C'), h.top + 12)).toEqual({
      drop: { kind: 'group', target: { kind: 'before-section', groupId: 'B' } },
      indicator: gapLine('B')
    })
    expect(resolveDrop(layout, tree, G('C'), h.top + 12.5)).toEqual({
      drop: { kind: 'group', target: { kind: 'header', groupId: 'B', zone: 'into' } },
      indicator: { kind: 'box', top: h.top, bottom: h.bottom, left: h.left, right: h.right, first: false }
    })
    expect(resolveDrop(layout, tree, G('C'), h.bottom - 12)?.drop).toEqual({
      kind: 'group',
      target: { kind: 'header', groupId: 'B', zone: 'into-first' }
    })
  })

  it("over another group's body: before or after that section, whichever boundary is nearer", () => {
    const s = layout.sections.A // gap A … A1's `No projects`
    const mid = (s.top + s.bottom) / 2
    const a1 = row(layout, 'project', 'a1') // in A's upper half
    expect(a1.bottom).toBeLessThan(mid)
    expect(resolveDrop(layout, tree, G('C'), a1.top + 1)).toEqual({
      drop: { kind: 'group', target: { kind: 'before-section', groupId: 'A' } },
      indicator: gapLine('A')
    })
    // Exactly the midpoint is still "before"; past it, "after A" — the same slot as "before B".
    expect(resolveDrop(layout, tree, G('C'), mid)?.drop).toEqual({
      kind: 'group',
      target: { kind: 'before-section', groupId: 'A' }
    })
    expect(resolveDrop(layout, tree, G('C'), mid + 0.5)).toEqual({
      drop: { kind: 'group', target: { kind: 'before-section', groupId: 'B' } },
      indicator: gapLine('B')
    })
  })

  it("over a nested group's body the innermost section decides; its last child's after is a header-after", () => {
    // A1 = gap · header · `No projects`, the last child of A: its lower half is "after A1, inside A".
    const e = row(layout, 'empty', 'A1')
    const s = layout.sections.A1
    const g = row(layout, 'gap', 'A1')
    expect(resolveDrop(layout, tree, G('C'), e.bottom - 1)).toEqual({
      drop: { kind: 'group', target: { kind: 'header', groupId: 'A1', zone: 'after' } },
      indicator: { kind: 'line', y: s.bottom, left: g.left, right: g.right }
    })
  })

  it('over its own subtree it snaps to its own boundaries — the place it already holds', () => {
    const t: PanelTree = { ...tree, groups: [...tree.groups, group('C1', 0, 'C')] }
    const l = layoutOf(t, ['B'])
    const ch = row(l, 'group', 'C1') // a child of the dragged C — never a target of its own
    const r = resolveDrop(l, t, G('C'), ch.top + 12)
    const s = l.sections.C
    expect(ch.top + 12 - s.top).toBeGreaterThan(s.bottom - (ch.top + 12))
    expect(r?.drop).toEqual({ kind: 'group', target: { kind: 'ungrouped-before' } }) // after C
    expect(applyDrop(t, G('C'), r!.drop)?.groups.find((g) => g.id === 'C')).toMatchObject({ order: 2 })
    // Its own header centre does not nest it into itself.
    const own = row(l, 'group', 'C')
    expect(resolveDrop(l, t, G('C'), own.top + 20)?.drop).toEqual({
      kind: 'group',
      target: { kind: 'before-section', groupId: 'C' }
    })
  })

  it('the zone below everything puts it last at the top level, the line under the last section', () => {
    const end = row(layout, 'end', '')
    const g = row(layout, 'gap', UNGROUPED_ID)
    expect(resolveDrop(layout, tree, G('A'), end.top + 50)).toEqual({
      drop: { kind: 'group', target: { kind: 'end' } },
      indicator: { kind: 'line', y: layout.sections[UNGROUPED_ID].bottom, left: g.left, right: g.right }
    })
  })

  it('the Ungrouped header and rows place it before or after the Ungrouped section', () => {
    const uh = row(layout, 'ungrouped', UNGROUPED_ID)
    expect(resolveDrop(layout, tree, G('A'), uh.top + 1)?.drop).toEqual({
      kind: 'group',
      target: { kind: 'ungrouped-before' }
    })
    const u1 = row(layout, 'project', 'u1')
    expect(resolveDrop(layout, tree, G('A'), u1.bottom - 1)?.drop).toEqual({
      kind: 'group',
      target: { kind: 'end' }
    })
  })
})

describe('resolveDrop — illegal targets snap to the nearest legal slot', () => {
  // X1 > X2 > X3 > X4 (depth 4), and S with one child (subtree height 2).
  const t: PanelTree = {
    groups: [
      group('X1', 0),
      group('X2', 0, 'X1'),
      group('X3', 0, 'X2'),
      group('X4', 0, 'X3'),
      group('S', 1),
      group('S1', 0, 'S')
    ],
    projects: [project('x4p', 0, 'X4')],
    ungroupedOrder: 2
  }
  const l = layoutOf(t)

  it("a header past the depth cap can't take it: before or after that section instead", () => {
    // X3 is depth 3; S + its child would reach depth 5 → X3 never takes it in. A sibling of X3
    // (depth 3, child at 4) is legal.
    const h = row(l, 'group', 'X3')
    expect(resolveDrop(l, t, G('S'), h.top + 12)?.drop).toEqual({
      kind: 'group',
      target: { kind: 'before-section', groupId: 'X3' }
    })
  })

  it('where even a sibling would be too deep, it climbs to the nearest section it may stand beside', () => {
    // A sibling of X4 sits at depth 4 → S1 at 5: illegal. X3's boundaries are the nearest legal slots.
    for (const y of [row(l, 'gap', 'X4').top + 1, row(l, 'group', 'X4').top + 12, row(l, 'project', 'x4p').top]) {
      const r = resolveDrop(l, t, G('S'), y)
      const s = l.sections.X3
      expect(r?.drop).toEqual(
        y - s.top <= s.bottom - y
          ? { kind: 'group', target: { kind: 'before-section', groupId: 'X3' } }
          : { kind: 'group', target: { kind: 'header', groupId: 'X3', zone: 'after' } }
      )
      const next = applyDrop(t, G('S'), r!.drop)!
      expect(Math.max(...next.groups.map((g) => groupDepth(next.groups, g.id)))).toBe(4)
      expect(next.groups.find((g) => g.id === 'S')?.parentId).toBe('X2')
    }
  })

  it('Ungrouped dragged never nests: nested sections climb to their top-level ancestor', () => {
    const h = row(l, 'group', 'X4')
    const r = resolveDrop(l, t, UNG, h.top + 12)
    const s = l.sections.X1
    expect(r?.drop).toEqual(
      h.top + 12 - s.top <= s.bottom - (h.top + 12)
        ? { kind: 'group', target: { kind: 'before-section', groupId: 'X1' } }
        : { kind: 'group', target: { kind: 'before-section', groupId: 'S' } }
    )
    // A top-level header's centre is a boundary too, not "into".
    const x1 = row(l, 'group', 'X1')
    expect(resolveDrop(l, t, UNG, x1.top + 20)?.drop).toEqual({
      kind: 'group',
      target: { kind: 'before-section', groupId: 'X1' }
    })
  })
})

describe('resolveDrop — every pixel resolves', () => {
  const sources: DragItem[] = [P('a1'), P('u1'), G('A'), G('A1'), G('B'), G('C'), UNG]
  it('from above the first row to below the last, for every source', () => {
    const bottom = layout.rows[layout.rows.length - 1].bottom
    for (const drag of sources) {
      for (let y = 0; y <= bottom + 20; y += 0.5) {
        const r = resolveDrop(layout, tree, drag, y)
        expect(r, `${drag.kind} ${drag.id} @ ${y}`).not.toBeNull()
        expect(() => applyDrop(tree, drag, r!.drop)).not.toThrow()
      }
    }
  })
})

describe('applyDrop — routes the drop through the planners', () => {
  it('a project placed against itself changes nothing', () => {
    expect(
      applyDrop(tree, P('a1'), { kind: 'project-at', groupId: 'A', targetId: 'a1', after: true })
    ).toBeNull()
  })

  it('a project between two rows of another group', () => {
    const next = applyDrop(tree, P('u1'), {
      kind: 'project-at',
      groupId: 'A',
      targetId: 'a1',
      after: true
    })!
    const inA = next.projects.filter((p) => p.groupId === 'A').sort((a, b) => a.order - b.order)
    expect(inA.map((p) => p.id)).toEqual(['a1', 'u1', 'a2'])
  })

  it('a project into a group as its first member', () => {
    const next = applyDrop(tree, P('a2'), { kind: 'project-into', groupId: 'A', first: true })!
    const inA = next.projects.filter((p) => p.groupId === 'A').sort((a, b) => a.order - b.order)
    expect(inA.map((p) => p.id)).toEqual(['a2', 'a1'])
  })

  it('a group before another section', () => {
    const next = applyDrop(tree, G('C'), {
      kind: 'group',
      target: { kind: 'before-section', groupId: 'A' }
    })!
    expect(topLevelTokens(next.groups, next.ungroupedOrder)).toEqual(['C', 'A', 'B', UNGROUPED_ID])
  })

  it('a project drop never applies to a group drag, nor the reverse', () => {
    expect(applyDrop(tree, G('A'), { kind: 'project-into', groupId: 'B', first: false })).toBeNull()
    expect(applyDrop(tree, P('a1'), { kind: 'group', target: { kind: 'end' } })).toBeNull()
  })
})
