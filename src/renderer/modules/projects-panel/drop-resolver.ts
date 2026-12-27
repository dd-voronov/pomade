// Pomade — the Projects panel's one drop resolver (pure: no DOM, no React, no store).
//
// The list container measures its rows into a `PanelLayout` (content coordinates, so scrolling
// never changes the answer) and asks `resolveDrop` what a release at pointer Y would do. The answer
// carries both the move (`PanelDrop`, applied through the planners in reorder.ts by `applyDrop`)
// and the indicator that shows it — computed together, so the line drawn is always the drop made.
// Every Y resolves: a pixel between rows (a margin, a gap strip, row padding) goes to the nearest
// row, and a target that is illegal for what is dragged snaps to the nearest legal slot.
//
// Project drag: a project row splits at its midpoint into before / after it; a group header (and
// the Ungrouped header) takes the project into that group — appended, or first when the pointer is
// in the header's bottom band; a group's `No projects`, and the apps' rows under a folded group's
// header, take it into that group; the zone below everything takes it to Ungrouped.
//
// Group drag (a real group, or the Ungrouped pseudo-group): a gap strip places it before the
// section that strip opens; a header whose group may take it as a child splits into before (top
// band) / into (centre) / into as first child (bottom band); anywhere else — a header that can't
// take it, a project row, `No projects`, a folded group's app rows — places it before or after the innermost section around
// the pointer where it may stand as a sibling, whichever boundary of that section is nearer. Over
// its own subtree that section is the dragged group itself, so the slot is the place it already
// holds.

import type { Group, Project } from '@shared/types'
import {
  canNestUnder,
  descendantIds,
  groupHeaderZone,
  moveProject,
  moveProjectIntoGroup,
  planGroupDrop,
  UNGROUPED_ID,
  type GroupDropTarget
} from './reorder'

/** What is being dragged. `ungrouped` is the draggable Ungrouped pseudo-group. */
export type DragItem = { kind: 'project' | 'group' | 'ungrouped'; id: string }

/**
 * One measured row of the list, in display order. `id` is the group id for `gap` / `group` /
 * `empty` / `group-rows` (`UNGROUPED_ID` for the Ungrouped gap), the project id for `project`;
 * `group-rows` is the apps' rows under a folded group's header, `ungrouped` the Ungrouped header,
 * `end` the zone below everything.
 */
export interface LayoutRow {
  kind: 'gap' | 'group' | 'group-rows' | 'ungrouped' | 'project' | 'empty' | 'end'
  id: string
  top: number
  bottom: number
  left: number
  right: number
}

/** A section's vertical extent (gap strip + header + everything nested), keyed by group id or
 *  `UNGROUPED_ID`. */
export interface SectionBox {
  top: number
  bottom: number
}

export interface PanelLayout {
  rows: LayoutRow[]
  sections: Record<string, SectionBox>
}

export interface PanelTree {
  groups: Group[]
  projects: Project[]
  ungroupedOrder: number | undefined
}

/** The move a release makes — one of the planners' inputs. */
export type PanelDrop =
  | { kind: 'project-at'; groupId: string | undefined; targetId: string; after: boolean }
  | { kind: 'project-into'; groupId: string | undefined; first: boolean }
  | { kind: 'group'; target: GroupDropTarget }

/** How the drop is shown: an insertion line at `y`, or a box over the row that takes the drop
 *  (`first` adds the "first child" mark along its bottom edge). Content coordinates. */
export type DropIndicator =
  | { kind: 'line'; y: number; left: number; right: number }
  | { kind: 'box'; top: number; bottom: number; left: number; right: number; first: boolean }

export interface ResolvedDrop {
  drop: PanelDrop
  indicator: DropIndicator
}

/** The row under `y`, or the nearest one when `y` falls between rows or outside them. */
function rowAt(rows: LayoutRow[], y: number): LayoutRow | undefined {
  let best: LayoutRow | undefined
  let bestDist = Infinity
  for (const r of rows) {
    if (y >= r.top && y < r.bottom) return r
    const dist = y < r.top ? r.top - y : y - r.bottom
    // Strictly nearer wins; on a tie the later (lower) row wins, so a pixel exactly midway
    // between two rows belongs to the row below it — the same rule as a row's own midpoint.
    if (dist <= bestDist) {
      best = r
      bestDist = dist
    }
  }
  return best
}

/** A box over row `r`. A header's box takes the horizontal extent of its section's gap strip, so
 *  boxes and lines share the section's indent. */
function boxOf(layout: PanelLayout, r: LayoutRow, first: boolean): DropIndicator {
  const gap =
    r.kind === 'group' || r.kind === 'ungrouped'
      ? layout.rows.find((g) => g.kind === 'gap' && g.id === r.id)
      : undefined
  return {
    kind: 'box',
    top: r.top,
    bottom: r.bottom,
    left: gap?.left ?? r.left,
    right: gap?.right ?? r.right,
    first
  }
}

// ── Project drag ─────────────────────────────────────────────────────────────

function resolveProject(layout: PanelLayout, tree: PanelTree, y: number): ResolvedDrop | null {
  // A project never lands "in a gap": the strips between sections go to the nearest real row.
  const rows = layout.rows.filter((r) => r.kind !== 'gap')
  const row = rowAt(rows, y)
  if (!row) return null
  const headerRow = (kind: 'group' | 'ungrouped', id: string): LayoutRow | undefined =>
    layout.rows.find((r) => r.kind === kind && (kind === 'ungrouped' || r.id === id))

  switch (row.kind) {
    case 'project': {
      const p = tree.projects.find((x) => x.id === row.id)
      if (!p) return null
      const after = y >= (row.top + row.bottom) / 2
      return {
        drop: { kind: 'project-at', groupId: p.groupId, targetId: p.id, after },
        indicator: { kind: 'line', y: after ? row.bottom : row.top, left: row.left, right: row.right }
      }
    }
    case 'group': {
      const first = groupHeaderZone(y - row.top, row.bottom - row.top, true) === 'into-first'
      return { drop: { kind: 'project-into', groupId: row.id, first }, indicator: boxOf(layout, row, first) }
    }
    case 'empty':
    case 'group-rows': {
      const header = headerRow('group', row.id) ?? row
      return {
        drop: { kind: 'project-into', groupId: row.id, first: false },
        indicator: boxOf(layout, header, false)
      }
    }
    case 'ungrouped':
    case 'end': {
      // Out of every group → appended to Ungrouped; its header shows it, or — while Ungrouped
      // is hidden (it holds nothing yet) — the zone below everything does.
      const header = headerRow('ungrouped', UNGROUPED_ID) ?? row
      return {
        drop: { kind: 'project-into', groupId: undefined, first: false },
        indicator: boxOf(layout, header, false)
      }
    }
    case 'gap':
      return null
  }
}

// ── Group drag ───────────────────────────────────────────────────────────────

function resolveGroup(
  layout: PanelLayout,
  tree: PanelTree,
  sourceId: string,
  y: number
): ResolvedDrop | null {
  const { groups, projects } = tree
  const byId = new Map(groups.map((g) => [g.id, g]))
  const isUngroupedSource = sourceId === UNGROUPED_ID
  const subtree = isUngroupedSource ? new Set<string>([UNGROUPED_ID]) : descendantIds(groups, sourceId)
  const gapRows = new Map(layout.rows.filter((r) => r.kind === 'gap').map((r) => [r.id, r]))
  const shown = (id: string): boolean => layout.sections[id] !== undefined && gapRows.has(id)
  const parentOf = (id: string): string | undefined =>
    id === UNGROUPED_ID ? undefined : byId.get(id)?.parentId

  /** `id` and its ancestors, innermost first. */
  const chainFrom = (id: string): string[] => {
    const out: string[] = []
    let cur: string | undefined = id
    while (cur !== undefined && !out.includes(cur)) {
      out.push(cur)
      cur = parentOf(cur)
    }
    return out
  }

  /** May the source stand as a sibling of section `id` (before or after it, at its level)? */
  const siblingLegal = (id: string): boolean => {
    if (id === sourceId) return true
    if (subtree.has(id)) return false
    if (isUngroupedSource) return parentOf(id) === undefined
    return canNestUnder(groups, sourceId, parentOf(id))
  }
  /** May the source nest into group `id`? */
  const intoLegal = (id: string): boolean =>
    !isUngroupedSource && !subtree.has(id) && canNestUnder(groups, sourceId, id)

  /** The sections at `id`'s level, in display order, that are on screen. */
  const shownSiblings = (id: string): string[] => {
    const parent = parentOf(id)
    const ids: string[] = groups
      .filter((g) => g.parentId === parent)
      .sort((a, b) => a.order - b.order)
      .map((g) => g.id)
    if (parent === undefined) ids.push(UNGROUPED_ID)
    return ids.filter(shown).sort((a, b) => layout.sections[a].top - layout.sections[b].top)
  }

  const lineAt = (yy: number, gap: LayoutRow): DropIndicator => ({
    kind: 'line',
    y: yy,
    left: gap.left,
    right: gap.right
  })

  const beforeSlot = (id: string): ResolvedDrop => {
    const gap = gapRows.get(id)!
    return {
      drop: {
        kind: 'group',
        target: id === UNGROUPED_ID ? { kind: 'ungrouped-before' } : { kind: 'before-section', groupId: id }
      },
      indicator: lineAt((gap.top + gap.bottom) / 2, gap)
    }
  }

  const afterSlot = (id: string): ResolvedDrop => {
    const sibs = shownSiblings(id)
    const next = sibs[sibs.indexOf(id) + 1]
    // "After X" and "before the next section at X's level" are one slot: show it in that gap.
    if (next !== undefined) return beforeSlot(next)
    const gap = gapRows.get(id)!
    const y0 = layout.sections[id].bottom
    if (parentOf(id) === undefined) {
      return { drop: { kind: 'group', target: { kind: 'end' } }, indicator: lineAt(y0, gap) }
    }
    return {
      drop: { kind: 'group', target: { kind: 'header', groupId: id, zone: 'after' } },
      indicator: lineAt(y0, gap)
    }
  }

  /** Before or after the first section of `chain` the source may stand beside, whichever
   *  boundary of it is nearer to `y`. */
  const nearestBoundary = (chain: string[]): ResolvedDrop | null => {
    for (const id of chain) {
      if (!shown(id) || !siblingLegal(id)) continue
      const box = layout.sections[id]
      return y - box.top <= box.bottom - y ? beforeSlot(id) : afterSlot(id)
    }
    return null
  }

  const row = rowAt(layout.rows, y)
  if (!row) return null

  switch (row.kind) {
    case 'end': {
      const top = shownSiblings(UNGROUPED_ID)
      const last = top[top.length - 1]
      return last === undefined ? null : afterSlot(last)
    }
    case 'gap': {
      if (shown(row.id) && siblingLegal(row.id)) return beforeSlot(row.id)
      return nearestBoundary(chainFrom(row.id).slice(1))
    }
    case 'group': {
      if (intoLegal(row.id)) {
        const zone = groupHeaderZone(y - row.top, row.bottom - row.top, true)
        if (zone === 'before') return beforeSlot(row.id)
        return {
          drop: { kind: 'group', target: { kind: 'header', groupId: row.id, zone } },
          indicator: boxOf(layout, row, zone === 'into-first')
        }
      }
      return nearestBoundary(chainFrom(row.id))
    }
    case 'empty':
    case 'group-rows':
      return nearestBoundary(chainFrom(row.id))
    case 'ungrouped':
      return nearestBoundary([UNGROUPED_ID])
    case 'project': {
      const groupId = projects.find((p) => p.id === row.id)?.groupId
      return nearestBoundary(groupId === undefined ? [UNGROUPED_ID] : chainFrom(groupId))
    }
  }
}

/**
 * What a release at content-Y `y` would do with `drag`, and how to show it. `null` only when the
 * layout holds nothing to drop on.
 */
export function resolveDrop(
  layout: PanelLayout,
  tree: PanelTree,
  drag: DragItem,
  y: number
): ResolvedDrop | null {
  if (drag.kind === 'project') return resolveProject(layout, tree, y)
  return resolveGroup(layout, tree, drag.kind === 'ungrouped' ? UNGROUPED_ID : drag.id, y)
}

/**
 * The tree after `drop` — routed through the planners in reorder.ts. `null` when the drop leaves
 * everything where it is (a project placed against itself), so the caller writes nothing.
 */
export function applyDrop(tree: PanelTree, drag: DragItem, drop: PanelDrop): PanelTree | null {
  const { groups, projects, ungroupedOrder } = tree
  switch (drop.kind) {
    case 'project-at':
      if (drag.kind !== 'project' || drop.targetId === drag.id) return null
      return {
        groups,
        projects: moveProject(projects, drag.id, drop.groupId, drop.targetId, drop.after),
        ungroupedOrder
      }
    case 'project-into':
      if (drag.kind !== 'project') return null
      return {
        groups,
        projects: moveProjectIntoGroup(projects, drag.id, drop.groupId, drop.first),
        ungroupedOrder
      }
    case 'group': {
      if (drag.kind === 'project') return null
      const r = planGroupDrop(groups, ungroupedOrder, drag.id, drop.target)
      return { groups: r.groups, projects, ungroupedOrder: r.ungroupedOrder }
    }
  }
}
