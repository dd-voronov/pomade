// Pomade — the Projects panel's two interleaved HTML5 drag-and-drop systems, in one hook.
//
//  1. REORDER DnD: the panel's own project / group / Ungrouped drag. Rows are only drag SOURCES;
//     the list container is the one drop target. On every dragover it measures the rows and asks
//     the pure resolver (`resolveDrop`, drop-resolver.ts) what a release at the pointer's Y would
//     do; the answer's indicator is drawn as one overlay, and a drop applies that same answer
//     through the planners in reorder.ts. The active source sits in a REF (`dragRef`), read
//     synchronously by dragover / drop so it never lags a not-yet-flushed setState.
//  2. TAB-DROP DnD (T-104): a tab dragged off the tab strip drops on a project row = MOVE it to
//     that project (Finder-style). Recognised via the `TAB_DRAG_MIME` marker; rows handle it
//     themselves, and the container ignores it (no reorder drag is in flight).
//
// While a reorder drag is within EDGE px of the list's top or bottom, the list scrolls — faster
// the closer the pointer is to the edge — and the indicator follows the content under the pointer.

import { useEffect, useRef, useState } from 'react'

import type { Group, Id, Project } from '@shared/types'
import { isTabDrag, TAB_DRAG_MIME } from '../../dnd'
import { UNGROUPED_ID } from './reorder'
import {
  applyDrop,
  resolveDrop,
  type DragItem,
  type DropIndicator,
  type LayoutRow,
  type PanelLayout,
  type ResolvedDrop
} from './drop-resolver'

/** Auto-scroll: the edge band that arms it and the fastest step per animation frame. */
const EDGE = 40
const MAX_STEP = 14

/** The reorder-source drag props (dragstart/dragend) shared by every draggable Projects panel row. */
type DragSourceProps = {
  draggable: true
  onDragStart: (e: React.DragEvent<HTMLElement>) => void
  onDragEnd: () => void
}
type OverDrop = {
  onDragOver: (e: React.DragEvent<HTMLElement>) => void
  onDrop: (e: React.DragEvent<HTMLElement>) => void
}

export interface ProjectsPanelDnd {
  /** The live drop indicator (content coordinates of the list), or null. */
  indicator: DropIndicator | null
  tabDropTargetId: string | null
  /** The list container: ref + the one reorder drop target. */
  listProps: OverDrop & {
    ref: React.RefObject<HTMLDivElement>
    onDragLeave: (e: React.DragEvent<HTMLElement>) => void
  }
  /** Tab-drop (T-104) on a project row. Each returns true when it handled a tab drag. Exposed raw
   *  for the Workspace project row, which is not a reorder source. */
  tabDragOverRow: (e: React.DragEvent<HTMLElement>, projectId: string) => boolean
  tabDropOnRow: (e: React.DragEvent<HTMLElement>, projectId: string) => boolean
  /** Per-row bundles — spread onto the element. */
  projectRowHandlers: (project: Project) => DragSourceProps & OverDrop
  groupHeaderHandlers: (group: Group) => DragSourceProps
  ungroupedHeaderHandlers: () => DragSourceProps
}

/** Measure every `[data-dnd-row]` / `[data-dnd-section]` under `list` in content coordinates. */
function measureLayout(list: HTMLElement): PanelLayout {
  const lr = list.getBoundingClientRect()
  const dy = list.scrollTop - lr.top
  const dx = list.scrollLeft - lr.left
  const rows: LayoutRow[] = []
  for (const el of list.querySelectorAll<HTMLElement>('[data-dnd-row]')) {
    const r = el.getBoundingClientRect()
    if (r.height === 0) continue
    rows.push({
      kind: el.dataset.dndRow as LayoutRow['kind'],
      id: el.dataset.dndId ?? '',
      top: r.top + dy,
      bottom: r.bottom + dy,
      left: r.left + dx,
      right: r.right + dx
    })
  }
  const sections: PanelLayout['sections'] = {}
  for (const el of list.querySelectorAll<HTMLElement>('[data-dnd-section]')) {
    const r = el.getBoundingClientRect()
    sections[el.dataset.dndSection!] = { top: r.top + dy, bottom: r.bottom + dy }
  }
  return { rows, sections }
}

export function useProjectsPanelDnd(args: {
  groups: Group[]
  projects: Project[]
  ungroupedOrder: number | undefined
  activeProjectId: Id
  reorder: (groups: Group[], projects: Project[], ungroupedOrder?: number) => void
  moveTabToProject: (fromProjectId: Id, tabId: Id, toProjectId: Id) => Promise<void>
}): ProjectsPanelDnd {
  const { groups, projects, ungroupedOrder, activeProjectId, reorder, moveTabToProject } = args

  const listRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragItem | null>(null)
  const [indicator, setIndicator] = useState<DropIndicator | null>(null)

  // The tree the resolver reads, kept current for the auto-scroll frame loop (which outlives a render).
  const treeRef = useRef({ groups, projects, ungroupedOrder })
  treeRef.current = { groups, projects, ungroupedOrder }

  // Auto-scroll state: the last pointer Y over the list and the running frame, if any.
  const pointerYRef = useRef<number | null>(null)
  const rafRef = useRef<number | null>(null)

  const stopAutoScroll = (): void => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
  }
  useEffect(() => stopAutoScroll, [])

  const resolveAt = (clientY: number): ResolvedDrop | null => {
    const list = listRef.current
    const drag = dragRef.current
    if (!list || !drag) return null
    const y = clientY - list.getBoundingClientRect().top + list.scrollTop
    return resolveDrop(measureLayout(list), treeRef.current, drag, y)
  }

  const showAt = (clientY: number): ResolvedDrop | null => {
    const r = resolveAt(clientY)
    const next = r?.indicator ?? null
    setIndicator((prev) => (sameIndicator(prev, next) ? prev : next))
    return r
  }

  /** Scroll step for a pointer at `clientY`: negative up, positive down, 0 outside the edge bands. */
  const scrollStep = (clientY: number): number => {
    const list = listRef.current
    if (!list) return 0
    const r = list.getBoundingClientRect()
    const fromTop = clientY - r.top
    const fromBottom = r.bottom - clientY
    if (fromTop < EDGE && list.scrollTop > 0) return -Math.ceil(MAX_STEP * (1 - Math.max(0, fromTop) / EDGE))
    if (fromBottom < EDGE && list.scrollTop + list.clientHeight < list.scrollHeight)
      return Math.ceil(MAX_STEP * (1 - Math.max(0, fromBottom) / EDGE))
    return 0
  }

  const tick = (): void => {
    rafRef.current = null
    const list = listRef.current
    const y = pointerYRef.current
    if (!list || y === null || !dragRef.current) return
    const step = scrollStep(y)
    if (step === 0) return
    list.scrollTop += step
    showAt(y)
    rafRef.current = requestAnimationFrame(tick)
  }

  const clearDrag = (): void => {
    dragRef.current = null
    pointerYRef.current = null
    stopAutoScroll()
    setIndicator(null)
  }
  const beginDrag = (e: React.DragEvent<HTMLElement>, item: DragItem): void => {
    dragRef.current = item
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', item.id)
  }

  // T-104 — the project row currently highlighted as a tab MOVE target (only ever a VALID target —
  // never the current/active project, whose strip the tab already lives in). The tab strip only
  // ever shows the ACTIVE project's tabs, so the source project is always `activeProjectId`.
  const [tabDropTargetId, setTabDropTargetId] = useState<string | null>(null)
  // A tab drag can end (drop elsewhere, or Esc/outside) without a `drop` on any row; `dragend`
  // bubbles to the window from the strip source, so clear the highlight there unconditionally.
  useEffect(() => {
    const onDragEnd = (): void => setTabDropTargetId(null)
    window.addEventListener('dragend', onDragEnd)
    return () => window.removeEventListener('dragend', onDragEnd)
  }, [])

  // dragover on a project row while a TAB is in flight: highlight + accept a MOVE, unless the row
  // is the current project (its strip already holds the tab — a no-op).
  const tabDragOverRow = (e: React.DragEvent<HTMLElement>, projectId: string): boolean => {
    if (!isTabDrag(e.dataTransfer)) return false
    if (projectId === activeProjectId) {
      setTabDropTargetId((prev) => (prev === null ? prev : null))
      return true
    }
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setTabDropTargetId((prev) => (prev === projectId ? prev : projectId))
    return true
  }
  const tabDropOnRow = (e: React.DragEvent<HTMLElement>, projectId: string): boolean => {
    if (!isTabDrag(e.dataTransfer)) return false
    e.preventDefault()
    const tabId = e.dataTransfer.getData(TAB_DRAG_MIME) || e.dataTransfer.getData('text/plain')
    setTabDropTargetId(null)
    if (tabId && projectId !== activeProjectId) {
      void moveTabToProject(activeProjectId, tabId, projectId)
    }
    return true
  }

  const listProps: ProjectsPanelDnd['listProps'] = {
    ref: listRef,
    onDragOver: (e) => {
      if (!dragRef.current) return
      pointerYRef.current = e.clientY
      if (showAt(e.clientY)) {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
      }
      if (rafRef.current === null && scrollStep(e.clientY) !== 0) {
        rafRef.current = requestAnimationFrame(tick)
      }
    },
    onDrop: (e) => {
      const drag = dragRef.current
      if (!drag) return
      e.preventDefault()
      const r = resolveAt(e.clientY)
      const next = r && applyDrop(treeRef.current, drag, r.drop)
      if (next) reorder(next.groups, next.projects, next.ungroupedOrder)
      clearDrag()
    },
    onDragLeave: (e) => {
      if (!dragRef.current) return
      // dragleave also fires on every move from one row into another; only leaving the list's
      // own box clears the indicator.
      const r = e.currentTarget.getBoundingClientRect()
      const inside =
        e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom
      if (inside) return
      pointerYRef.current = null
      stopAutoScroll()
      setIndicator(null)
    }
  }

  const projectRowHandlers = (project: Project): DragSourceProps & OverDrop => ({
    draggable: true,
    onDragStart: (e) => beginDrag(e, { kind: 'project', id: project.id }),
    onDragOver: (e) => {
      tabDragOverRow(e, project.id)
    },
    onDrop: (e) => {
      tabDropOnRow(e, project.id)
    },
    onDragEnd: clearDrag
  })

  const groupHeaderHandlers = (group: Group): DragSourceProps => ({
    draggable: true,
    onDragStart: (e) => beginDrag(e, { kind: 'group', id: group.id }),
    onDragEnd: clearDrag
  })

  const ungroupedHeaderHandlers = (): DragSourceProps => ({
    draggable: true,
    onDragStart: (e) => beginDrag(e, { kind: 'ungrouped', id: UNGROUPED_ID }),
    onDragEnd: clearDrag
  })

  return {
    indicator,
    tabDropTargetId,
    listProps,
    tabDragOverRow,
    tabDropOnRow,
    projectRowHandlers,
    groupHeaderHandlers,
    ungroupedHeaderHandlers
  }
}

function sameIndicator(a: DropIndicator | null, b: DropIndicator | null): boolean {
  if (a === null || b === null) return a === b
  if (a.kind === 'line' && b.kind === 'line')
    return a.y === b.y && a.left === b.left && a.right === b.right
  if (a.kind === 'box' && b.kind === 'box')
    return (
      a.top === b.top && a.bottom === b.bottom && a.left === b.left && a.right === b.right && a.first === b.first
    )
  return false
}
