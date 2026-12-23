// Pomade — T-402: the popups over an app's screen (docs/HOST-API.md §4 `popups`), laid over the screen
// frame inside its slot. The app's own card is the app's to draw, where the frame hears it is
// (`popups.changed`); this layer draws the rest — a terminal, a file or the frame of a view of the
// app's own (T-414) as the main popup, the stack beside the main popup (the open one, the others
// rolled up to a line each), the divider between the two sides, and a header dragged across to swap
// them. Where everything lies is the kit's layout (`layoutPopups`), the same numbers the app hears for
// its card and its views, so both sides meet exactly. Between and around the popups the pointer reaches
// the frame: a click on the screen's background is the app's.
//
// A popup shows the very tab — a terminal, kept running, or the file's tab in Pomade's own viewer —
// by lending the tab's pane body into its box while the screen is in front (`pane-lend-store.ts`).
//
// A view's inside is a hole: the app draws it on its own screen, in the rectangle it hears
// (`PopupsState.views`), and pointer, wheel and focus there go to the frame under this layer. The rest
// of the view's side — header, edge, rolled lines, the gaps between them — stays Pomade's, so a click
// there never lands on the app's scrim. A view that comes to show takes the keyboard, as a terminal
// does: the screen frame gets it, and Esc typed there is the app's.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  closePopups,
  openBesideAt,
  popupRatioAt,
  arrangePopups,
  popupKey,
  popupsState,
  type AppPage,
  type PopupItem,
  type PopupMain,
  type PopupRect,
  type PopupsModel
} from 'pomade-kit/protocol'

import type { AgentPage } from '@shared/agent-pages'
import { WORKSPACE_PROJECT_ID, type Tab } from '@shared/types'
import { groupOfTabsKey } from '@shared/group-sessions'
import { usePaneLendStore } from '../../stores/pane-lend-store'
import { popupsLayoutOf, usePopupsStore } from '../../stores/popups-store'
import { useScreenStore } from '../../stores/screen-store'
import { useTabsStore } from '../../stores/tabs-store'
import { buildAllProjects, useWorkspaceStore } from '../../stores/workspace-store'
import { cleanIpcError } from '../../lib/ipc-errors'
import { useToastStore } from '../../hooks/useToast'
import { openAgentPageTab } from '../agent-pages/agent-page-tabs'
import { useAgentPage } from '../agent-pages/agent-pages-store'
import { AgentPageView } from '../agent-pages/AgentPageView'
import { AgentStar } from '../agent-pages/icons'
import { focusAppFrame } from './frame-keyboard'
import { openAppPage } from './delegated-calls'
import { WORKSPACE_REF } from './project-ref'
import styles from './PopupLayer.module.css'

/** A header dragged this far (px) is a drag, not a click. */
const DRAG_SLOP = 6

function useTab(tabId: string | undefined): Tab | undefined {
  return useTabsStore((s) => {
    if (tabId === undefined) return undefined
    for (const tabs of Object.values(s.tabsByProject)) {
      const t = tabs.find((x) => x.id === tabId)
      if (t) return t
    }
    return undefined
  })
}

/** The tab a popup item shows: a terminal's own, a file's tab in its project. */
function useItemTabId(item: PopupItem): string | undefined {
  const doc = usePopupsStore((s) => (item.kind === 'file' ? s.docs[item.path]?.tabId : undefined))
  return item.kind === 'terminal' ? item.tabId : doc
}

/** The agent's page a popup item shows: one of the app whose screen it lies over. */
function useItemPage(screenId: string, item: PopupItem): { appId: string | undefined; page: AgentPage | null } {
  const appId = useScreenStore((s) => s.frames.find((f) => f.id === screenId)?.appId)
  const page = useAgentPage(appId, item.kind === 'browser' ? item.key : undefined)
  return { appId, page: page ?? null }
}

/** "Candle shop · Discount code in the cart": the page's project, and what its app calls it. */
function pageLabel(page: AgentPage | null): string {
  if (!page) return ''
  const project = buildAllProjects(useWorkspaceStore.getState().projects).find((p) => p.id === page.projectId)
  return [project?.name, page.title].filter(Boolean).join(' · ')
}

/** What the header and the rolled-up line say: the word on the label (a view's own, or none) and the title. */
function itemLabel(item: PopupItem, tab: Tab | undefined, page: AgentPage | null): { kind: string | undefined; title: string } {
  if (item.kind === 'view') return { kind: item.label, title: item.title }
  if (item.kind === 'file') return { kind: 'File', title: item.path.slice(item.path.lastIndexOf('/') + 1) }
  if (item.kind === 'browser') return { kind: 'Agent’s page', title: pageLabel(page) }
  return { kind: 'Terminal', title: tab?.title ?? '' }
}

function Kind({ item, word }: { item: PopupItem; word: string }): React.JSX.Element {
  return (
    <span className={`${styles.kind} ${item.kind === 'browser' ? styles.agentKind : ''}`} data-testid="popup-kind">
      {item.kind === 'browser' && <AgentStar />}
      {word}
    </span>
  )
}

function rectStyle(r: PopupRect): React.CSSProperties {
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}

/** "Open in project" of a view: the page its app named, as the app's own call from this screen opens it. */
async function openViewPage(screenId: string, page: AppPage): Promise<void> {
  const appId = useScreenStore.getState().frames.find((f) => f.id === screenId)?.appId
  if (appId === undefined) return
  try {
    const res = await openAppPage(appId, page, WORKSPACE_REF)
    if (!res.ok) useToastStore.getState().push(res.error.message, 'error')
  } catch (err) {
    useToastStore.getState().push(cleanIpcError(err), 'error')
  }
}

/** All of `box` but `hole` (both in the screen frame's px), as a clip in the box's own px. */
function clipAround(box: PopupRect, hole: PopupRect): string {
  const x = hole.left - box.left
  const y = hole.top - box.top
  return `path(evenodd, "M0 0H${box.width}V${box.height}H0Z M${x} ${y}H${x + hole.width}V${y + hole.height}H${x}Z")`
}

interface Ctx {
  screenId: string
  shown: boolean
  model: PopupsModel
  change: (model: PopupsModel) => void
  /** Give the keyboard back to the screen frame (a popup that had it closed). */
  focusFrame: () => void
}

/** "Open in project" where the header has no room for the words. */
function OpenGlyph(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.5 3.5H4a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h7.5a1 1 0 0 0 1-1V9.5M9 3h4v4M13 3 7.5 8.5" />
    </svg>
  )
}

/** One popup Pomade draws, open: a header, and the tab's pane lent into its body or a view's see-through one. */
function PopupBox({
  ctx,
  item,
  side,
  onHeaderDown
}: {
  ctx: Ctx
  item: PopupItem
  side: 'main' | 'beside'
  onHeaderDown?: (e: React.PointerEvent<HTMLElement>) => void
}): React.JSX.Element {
  const tabId = useItemTabId(item)
  const tab = useTab(tabId)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const { appId, page } = useItemPage(ctx.screenId, item)
  const label = itemLabel(item, tab, page)

  // While the screen is in front the popup shows the tab itself; otherwise the tab is back in its pane.
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!ctx.shown || tabId === undefined || !body) return
    usePaneLendStore.getState().lend(tabId, body)
    return () => usePaneLendStore.getState().giveBack(tabId, body)
  }, [ctx.shown, tabId])

  // A view that comes to show — opened, unrolled, back in front — takes the keyboard.
  const { focusFrame } = ctx
  const viewKey = item.kind === 'view' ? item.key : undefined
  const focusRef = useRef(focusFrame)
  focusRef.current = focusFrame
  useEffect(() => {
    if (!ctx.shown || viewKey === undefined) return
    const raf = requestAnimationFrame(() => focusRef.current())
    return () => cancelAnimationFrame(raf)
  }, [ctx.shown, viewKey])

  const close = (): void => {
    const hadFocus = bodyRef.current?.parentElement?.contains(document.activeElement) ?? false
    ctx.change(closePopups(ctx.model, { item }))
    if (hadFocus) ctx.focusFrame()
  }
  const expanded = ctx.model.expanded === side
  // T-403 — a group's session has no project to open it in.
  const canOpen =
    item.kind === 'view' ? item.page !== undefined : item.kind === 'browser' ? page !== null : tab !== undefined && groupOfTabsKey(tab.projectId) === null
  const openInProject = (): void => {
    if (item.kind === 'view' && item.page) void openViewPage(ctx.screenId, item.page)
    if (page) {
      const known = buildAllProjects(useWorkspaceStore.getState().projects).some((p) => p.id === page.projectId)
      void openAgentPageTab({ ...page, projectId: known ? page.projectId : WORKSPACE_PROJECT_ID }, 'front')
      return
    }
    if (!tab) return
    useWorkspaceStore.getState().setActiveProject(tab.projectId)
    useTabsStore.getState().setActive(tab.projectId, tab.id)
  }

  return (
    <section
      className={`${styles.pop} ${item.kind === 'view' ? styles.view : ''} ${item.kind === 'browser' ? styles.agentPage : ''}`}
      // Focusable, so a click on its header gives it the keyboard (Esc).
      tabIndex={-1}
      data-testid="popup"
      data-kind={item.kind}
      data-side={side}
      data-tab-id={tabId ?? ''}
      aria-label={[label.kind, label.title].filter(Boolean).join(' ')}
      onKeyDown={(e) => {
        // Esc closes a file's popup, an agent's page while the user does not have it, and a view's from its
        // header; in a terminal it is the agent's, on a page the user has the page's, inside a
        // view the app's (its frame has the keyboard then, and nothing arrives here).
        if (e.key !== 'Escape' || e.defaultPrevented || item.kind === 'terminal') return
        if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
        e.preventDefault()
        close()
      }}
    >
      <header
        className={`${styles.head} ${onHeaderDown ? styles.grab : ''}`}
        data-testid="popup-header"
        onPointerDown={onHeaderDown}
      >
        {label.kind !== undefined && <Kind item={item} word={label.kind} />}
        <span className={styles.title} data-testid="popup-title">
          {label.title}
        </span>
        {canOpen && (
          <button
            type="button"
            className={styles.btn}
            data-testid="popup-open-in-project"
            title="Open in project"
            aria-label="Open in project"
            onClick={openInProject}
          >
            <OpenGlyph />
            <span>Open in project</span>
          </button>
        )}
        <button
          type="button"
          className={styles.icon}
          data-testid="popup-expand"
          title={expanded ? 'Back beside' : 'Expand'}
          aria-label={expanded ? 'Back beside' : 'Expand'}
          aria-pressed={expanded}
          onClick={() => {
            const next = arrangePopups(ctx.model, { expanded: expanded ? null : side })
            if (next.ok) ctx.change(next.model)
          }}
        >
          ⤢
        </button>
        <button type="button" className={styles.icon} data-testid="popup-close" title="Close" aria-label="Close" onClick={close}>
          ×
        </button>
      </header>
      {item.kind === 'file' && (
        <div className={styles.path} data-testid="popup-path" title={item.path}>
          {item.path}
        </div>
      )}
      <div ref={bodyRef} className={styles.body} data-testid="popup-body">
        {item.kind === 'browser' && appId !== undefined && (
          <AgentPageView key={item.key} appId={appId} pageKey={item.key} enlarged={expanded} />
        )}
      </div>
    </section>
  )
}

/** Takes the pointer on a view's side everywhere but inside the view. */
function Rim({ box, hole }: { box: PopupRect; hole: PopupRect }): React.JSX.Element {
  return (
    <div
      className={styles.rim}
      style={{ clipPath: clipAround(box, hole) }}
      data-testid="popup-rim"
      // Not a click that moves focus: the app's frame keeps typing.
      onMouseDown={(e) => e.preventDefault()}
    />
  )
}

/** A popup rolled up to one line: a click opens it in its place, its × closes it. */
function RolledLine({ ctx, item, index }: { ctx: Ctx; item: PopupItem; index: number }): React.JSX.Element {
  const tab = useTab(useItemTabId(item))
  const { page } = useItemPage(ctx.screenId, item)
  const label = itemLabel(item, tab, page)
  return (
    <div className={styles.roll} data-testid="popup-rolled" data-kind={item.kind}>
      <button
        type="button"
        className={styles.rollOpen}
        title="Open"
        data-testid="popup-unroll"
        onClick={() => ctx.change(openBesideAt(ctx.model, index))}
      >
        {label.kind !== undefined && <Kind item={item} word={label.kind} />}
        <span className={styles.rollTitle}>{label.title}</span>
      </button>
      <button
        type="button"
        className={styles.icon}
        data-testid="popup-rolled-close"
        title="Close"
        aria-label="Close"
        onClick={() => ctx.change(closePopups(ctx.model, { item }))}
      >
        ×
      </button>
    </div>
  )
}

export function PopupLayer({ screenId, shown }: { screenId: string; shown: boolean }): React.JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  const model = usePopupsStore((s) => s.models[screenId])
  const size = usePopupsStore((s) => s.sizes[screenId])
  const [dragX, setDragX] = useState<{ side: 'main' | 'beside'; dx: number } | null>(null)
  // While the divider or a header is dragged a shield covers the screen, so the frame under the
  // pointer does not take the moves.
  const [shield, setShield] = useState<'col-resize' | 'grabbing' | null>(null)

  // The frame's size places the popups (the same box as the frame's viewport).
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = (): void => {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) usePopupsStore.getState().setSize(screenId, { width: Math.round(r.width), height: Math.round(r.height) })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [screenId])

  useEffect(() => () => setDragX(null), [model?.main])

  if (!model || model.main === null) return <div ref={ref} className={styles.layer} data-testid="popup-layer" data-screen-id={screenId} />

  const layout = popupsLayoutOf(model, size)
  const ctx: Ctx = {
    screenId,
    shown,
    model,
    change: (m) => usePopupsStore.getState().set(screenId, m),
    focusFrame: () => {
      const frame = ref.current?.parentElement?.querySelector('iframe')
      if (frame) focusAppFrame(frame)
    }
  }
  const two = model.beside.length > 0 && model.expanded === null

  /** A header dragged sideways past a quarter of the area swaps the two sides. */
  const headerDown =
    (side: 'main' | 'beside') =>
    (e: React.PointerEvent<HTMLElement>): void => {
      if (!two || e.button !== 0 || (e.target as HTMLElement).closest('button')) return
      const area = layout.main && layout.beside ? Math.max(layout.main.left + layout.main.width, layout.beside.left + layout.beside.width) - Math.min(layout.main.left, layout.beside.left) : 0
      const x0 = e.clientX
      const popup = e.currentTarget.closest<HTMLElement>('[data-testid="popup"]')
      e.preventDefault()
      setShield('grabbing')
      const move = (v: PointerEvent): void => {
        const dx = v.clientX - x0
        setDragX(Math.abs(dx) > DRAG_SLOP ? { side, dx } : null)
      }
      const up = (v: PointerEvent): void => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
        setShield(null)
        setDragX(null)
        // A click, not a drag: the popup takes the keyboard (Esc) as it does alone; a terminal keeps its own.
        if (v.type === 'pointerup' && Math.abs(v.clientX - x0) <= DRAG_SLOP && popup?.dataset.kind !== 'terminal') popup?.focus()
        if (v.type === 'pointerup' && Math.abs(v.clientX - x0) > area / 4) {
          const current = usePopupsStore.getState().models[screenId]
          if (!current) return
          const next = arrangePopups(current, { swapped: !current.swapped })
          if (next.ok) usePopupsStore.getState().set(screenId, next.model)
        }
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', up)
    }

  const dividerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.preventDefault()
    setShield('col-resize')
    const origin = ref.current?.getBoundingClientRect().left ?? 0
    const move = (v: PointerEvent): void => {
      const current = usePopupsStore.getState().models[screenId]
      if (!current || !size) return
      const ratio = popupRatioAt(current, size.width, v.clientX - origin)
      if (ratio !== current.ratio) usePopupsStore.getState().set(screenId, { ...current, ratio })
    }
    const up = (): void => {
      setShield(null)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  // Where the app draws its views, as it hears it: the holes in this layer.
  const views = size ? popupsState(model, size.width, size.height).views : []
  const holeOf = (item: PopupMain | undefined): PopupRect | undefined =>
    item?.kind === 'view' ? views.find((v) => v.key === item.key)?.rect : undefined
  const mainHole = holeOf(model.main)
  const besideHole = holeOf(model.beside[model.open])
  const colClass = (side: 'main' | 'beside', hole: PopupRect | undefined): string =>
    `${styles.col} ${hole ? styles.through : ''} ${dragX?.side === side ? styles.dragged : ''}`

  const shift = (side: 'main' | 'beside'): React.CSSProperties =>
    dragX?.side === side ? { transform: `translateX(${dragX.dx}px)`, zIndex: 2, opacity: 0.9 } : {}

  return (
    <div
      ref={ref}
      className={styles.layer}
      data-testid="popup-layer"
      data-screen-id={screenId}
      data-two={two}
      data-swapped={model.swapped}
      data-expanded={model.expanded ?? ''}
    >
      {model.main.kind !== 'card' && layout.main && (
        <div className={colClass('main', mainHole)} style={{ ...rectStyle(layout.main), ...shift('main') }} data-testid="popup-main">
          {mainHole && <Rim box={layout.main} hole={mainHole} />}
          <PopupBox ctx={ctx} item={model.main} side="main" {...(two ? { onHeaderDown: headerDown('main') } : {})} />
        </div>
      )}
      {layout.divider && model.expanded === null && (
        <div
          className={styles.divider}
          style={rectStyle(layout.divider)}
          data-testid="popup-divider"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize popups"
          onPointerDown={dividerDown}
        />
      )}
      {shield && <div className={styles.shield} style={{ cursor: shield }} data-testid="popup-drag-shield" />}
      {layout.beside && (
        <div className={colClass('beside', besideHole)} style={{ ...rectStyle(layout.beside), ...shift('beside') }} data-testid="popup-beside">
          {besideHole && <Rim box={layout.beside} hole={besideHole} />}
          {model.beside.map((item, i) =>
            i === model.open ? (
              <PopupBox
                key={popupKey(item)}
                ctx={ctx}
                item={item}
                side="beside"
                {...(two ? { onHeaderDown: headerDown('beside') } : {})}
              />
            ) : (
              <RolledLine key={popupKey(item)} ctx={ctx} item={item} index={i} />
            )
          )}
        </div>
      )}
    </div>
  )
}
