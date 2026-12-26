// Pomade — Settings ▸ Quick actions: the user's own buttons of the icon strip (`AppSettings.quickActions`),
// one line each in the strip's order. Lines are ordered by dragging a handle or with ↑ ↓ on it. Every
// change is saved at once, over the list as it is at that moment. How a change is made and what a line
// says is quick-action-edits.ts.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type { AgentInfo, Id, QuickAction, QuickActionDoes } from '@shared/types'
import { ContextMenu, type MenuItem } from '../../components/ContextMenu'
import { useToast } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { useAppsStore } from '../../stores/apps-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import type { PlaceTree } from './placement-edits'
import { dropIndex, moved, newAction, POMADE_OFFERS, type ActionContext, type ActionOffer } from './quick-action-edits'
import { DoesGlyph } from './quick-action-glyphs'
import { QuickActionLine } from './QuickActionLine'
import type { SettingsSectionProps } from './sections'
import settings from './SettingsModal.module.css'
import apps from './AppsSection.module.css'
import styles from './QuickActions.module.css'

const DRAG_MIME = 'application/x-pomade-quick-action'

/** The Add menu's groups. */
const OFFERS: readonly { title: string; offers: readonly ActionOffer[] }[] = [{ title: 'Pomade', offers: POMADE_OFFERS }]

/** What gets the focus once the list is drawn: a part of the line `id`, or Add quick action…. */
type FocusNext = { id: Id; part: 'handle' | 'line' | 'detail' } | 'add'

export function QuickActionsSection({ itemId }: SettingsSectionProps): React.JSX.Element {
  const actions = useAppSettingsStore((s) => s.quickActions)
  const context = useActionContext()
  const groups = useWorkspaceStore((s) => s.groups)
  const projects = useWorkspaceStore((s) => s.projects)
  const ungroupedOrder = useWorkspaceStore((s) => s.ungroupedOrder)
  const tree = useMemo<PlaceTree>(() => ({ groups, projects, ungroupedOrder }), [groups, projects, ungroupedOrder])
  const toast = useToast()

  const [unfolded, setUnfolded] = useState<ReadonlySet<Id>>(() => new Set(itemId === null ? [] : [itemId]))
  const [menuAt, setMenuAt] = useState<DOMRect | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  const addRef = useRef<HTMLButtonElement | null>(null)
  const focusNext = useRef<FocusNext | null>(null)

  const edit = (change: (list: QuickAction[]) => QuickAction[], focus: FocusNext | null = null): void => {
    const { quickActions, setQuickActions } = useAppSettingsStore.getState()
    const next = change(quickActions)
    if (next === quickActions) return
    focusNext.current = focus
    setQuickActions(next).catch((err: unknown) => toast(cleanIpcError(err), 'error'))
  }

  const lineOf = (id: Id): HTMLElement | null =>
    listRef.current?.querySelector<HTMLElement>(`[data-quick-action="${CSS.escape(id)}"]`) ?? null

  useLayoutEffect(() => {
    if (itemId === null) return
    setUnfolded((was) => (was.has(itemId) ? was : new Set([...was, itemId])))
    lineOf(itemId)?.scrollIntoView({ block: 'nearest' })
  }, [itemId])

  useLayoutEffect(() => {
    const next = focusNext.current
    focusNext.current = null
    if (next === 'add') addRef.current?.focus()
    if (next === null || next === 'add') return
    const line = lineOf(next.id)
    line?.scrollIntoView({ block: 'nearest' })
    const part =
      next.part === 'handle'
        ? line?.querySelector<HTMLElement>('[draggable]')
        : // An action without a detail has the focus on its line.
          ((next.part === 'detail' ? line?.querySelector<HTMLElement>('[data-details] :is(input, select)') : null) ??
          line?.querySelector<HTMLElement>('[aria-expanded]'))
    part?.focus({ preventScroll: true })
  }, [actions])

  const add = (does: QuickActionDoes): void => {
    const id = crypto.randomUUID()
    setUnfolded((was) => new Set([...was, id]))
    edit((list) => [...list, newAction(id, does, context)], { id, part: 'detail' })
  }

  const remove = (id: Id): void => {
    const at = actions.findIndex((a) => a.id === id)
    const neighbour = actions[at + 1] ?? actions[at - 1]
    edit((list) => list.filter((a) => a.id !== id), neighbour ? { id: neighbour.id, part: 'line' } : 'add')
  }

  const step = (id: Id, by: -1 | 1): void =>
    edit((list) => moved(list, id, list.findIndex((a) => a.id === id) + by), { id, part: 'handle' })

  const fold = (id: Id): void =>
    setUnfolded((was) => {
      const next = new Set(was)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const drag = useLineDrag(listRef, actions, (id, to) => edit((list) => moved(list, id, to)))

  const items = OFFERS.flatMap(({ title, offers }): MenuItem[] => [
    { header: title },
    ...offers.map((o) => ({
      label: o.title,
      glyph: <DoesGlyph does={o.does} />,
      testId: `quick-action-add-${o.id}`,
      itemClassName: styles.offer,
      onSelect: () => add(o.does)
    }))
  ])

  return (
    <div data-testid="settings-quick-actions">
      <div className={styles.top}>
        <p className={`${settings.hint} ${styles.intro}`} data-testid="quick-actions-hint">
          {actions.length === 0
            ? 'Your own buttons in the icon strip. Each works in the project you are in.'
            : 'Buttons below the line in the icon strip. Each works in the project you are in. Drag to change the order.'}
        </p>
        <button
          ref={addRef}
          type="button"
          className={`${settings.btnPrimary} ${settings.rowAction}`}
          aria-haspopup="menu"
          aria-expanded={menuAt !== null}
          data-testid="quick-action-add"
          onClick={(e) => setMenuAt(e.currentTarget.getBoundingClientRect())}
        >
          Add quick action…
        </button>
      </div>
      {actions.length > 0 && (
        <ul ref={listRef} className={`${apps.list} ${styles.list}`} {...drag.listProps}>
          {actions.map((action, i) => (
            <QuickActionLine
              key={action.id}
              action={action}
              position={i + 1}
              count={actions.length}
              open={unfolded.has(action.id)}
              dragged={drag.dragged === action.id}
              context={context}
              tree={tree}
              onFold={() => fold(action.id)}
              onChange={(change) => edit((list) => list.map((a) => (a.id === action.id ? change(a) : a)))}
              onRemove={() => remove(action.id)}
              onStep={(by) => step(action.id, by)}
              onDragStart={(e) => drag.start(e, action.id)}
              onDragEnd={drag.end}
            />
          ))}
          {drag.lineAt !== null && (
            <li className={styles.dropLine} style={{ top: drag.lineAt }} role="presentation" data-testid="quick-action-drop-line" />
          )}
        </ul>
      )}
      {menuAt && (
        <ContextMenu
          x={menuAt.right}
          y={menuAt.bottom + 6}
          flipAt={menuAt.top - 6}
          alignRight
          takesFocus
          testId="quick-action-menu"
          ariaLabel="Add quick action"
          items={items}
          onClose={() => {
            setMenuAt(null)
            addRef.current?.focus()
          }}
        />
      )}
    </div>
  )
}

/** The installed apps and the agents: every one of the roster, as the + menu of the Workspace project
 *  offers them. A project that shows fewer agents still runs an action's. */
function useActionContext(): ActionContext {
  const hosted = useAppsStore((s) => s.apps)
  const loaded = useAppsStore((s) => s.loaded)
  const [agents, setAgents] = useState<AgentInfo[] | null>(null)
  useEffect(() => {
    let gone = false
    window.pomade.agents.roster().then(
      (roster) => {
        if (!gone) setAgents(roster)
      },
      () => {
        /* the roster stays unknown, and no agent is called gone */
      }
    )
    return () => {
      gone = true
    }
  }, [])
  return useMemo(() => ({ apps: loaded ? hosted : null, agents }), [hosted, loaded, agents])
}

interface LineDrag {
  dragged: Id | null
  /** Where the drop indicator is drawn, from the top of the list; null = a drop changes nothing. */
  lineAt: number | null
  start: (e: React.DragEvent<HTMLElement>, id: Id) => void
  end: () => void
  listProps: Pick<React.HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDrop' | 'onDragLeave'>
}

/** A line dragged by its handle: the list is the one drop target. */
function useLineDrag(
  listRef: React.RefObject<HTMLUListElement>,
  actions: readonly QuickAction[],
  onMove: (id: Id, to: number) => void
): LineDrag {
  const [dragged, setDragged] = useState<Id | null>(null)
  const [lineAt, setLineAt] = useState<number | null>(null)

  const end = (): void => {
    setDragged(null)
    setLineAt(null)
  }

  const resolve = (clientY: number): { to: number; lineAt: number | null } | null => {
    const list = listRef.current
    const from = actions.findIndex((a) => a.id === dragged)
    if (!list || from < 0) return null
    const top = list.getBoundingClientRect().top + list.clientTop
    const edges = [...list.querySelectorAll('[data-quick-action]')].map((el) => {
      const r = el.getBoundingClientRect()
      return { top: r.top - top, bottom: r.bottom - top }
    })
    const to = dropIndex(edges, from, clientY - top)
    if (to === from) return { to, lineAt: null }
    const rest = edges.filter((_, i) => i !== from)
    const at = to < rest.length ? rest[to].top : rest[rest.length - 1].bottom
    // Whole inside the frame, which clips it, at either end of the list.
    return { to, lineAt: Math.max(1, Math.min(at, list.clientHeight - 1)) }
  }

  return {
    dragged,
    lineAt,
    start: (e, id) => {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData(DRAG_MIME, id)
      const line = e.currentTarget.parentElement
      if (line) {
        const r = line.getBoundingClientRect()
        e.dataTransfer.setDragImage(line, e.clientX - r.left, e.clientY - r.top)
      }
      setDragged(id)
    },
    end,
    listProps: {
      onDragOver: (e) => {
        const at = resolve(e.clientY)
        if (!at) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setLineAt(at.lineAt)
      },
      onDrop: (e) => {
        const at = resolve(e.clientY)
        if (!at || dragged === null) return
        e.preventDefault()
        onMove(dragged, at.to)
        end()
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setLineAt(null)
      }
    }
  }
}
