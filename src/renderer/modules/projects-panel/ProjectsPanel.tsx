// Pomade — Projects panel (Wave 2a; E-010 identity + organization; E-015 nested groups). The
// Workspace project is pinned & undeletable at the very top; then the TOP-LEVEL
// ordering of groups + the draggable Ungrouped pseudo-group; groups form a TREE (max depth 4)
// with tier-scaled icons (40/32/24/16px) and per-depth indentation. Create/edit/delete groups
// & projects via modals; a group's "+" is a menu (New project / New sub-group).
// Drag and drop: the scrolling list is the one drop target; the pure resolver (drop-resolver.ts)
// maps the pointer's Y to the nearest legal slot and draws its indicator. Selecting a project
// flips activeProjectId (the PaneHost invariant).
//
// This file is the orchestrator: store wiring, the derived view data, and the top-level layout.
// The Workspace row lives in WorkspaceRow, the recursive row/section markup in ProjectRow / GroupSection / UngroupedSection (fed the
// shared `ProjectsPanelCtx`), the two interleaved DnD systems in `useProjectsPanelDnd`, and the presentational
// leaves + the collapsed rail's icons in `projects-panel-parts`.

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'

import { WORKSPACE_PROJECT_ID, type Group, type Id, type Project } from '@shared/types'
import { groupTabsKey } from '@shared/group-sessions'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { useNewProjectStore } from '../../stores/new-project-store'
import { useMarksStore, useProjectRowCounts } from '../../stores/marks-store'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceUiStore } from '../../stores/workspace-ui-store'
import { useScreenStore } from '../../stores/screen-store'
import { useGroupRowApps, useGroupRowCounts, withoutStaleGroupRows } from './group-rows'
import { UNGROUPED_ID, childGroups, subtreeAttentionSum, topLevelTokens } from './reorder'
import { GroupModal } from './GroupModal'
import { ProjectModal } from './ProjectModal'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { WorkspaceRow, useWorkspaceMenu } from './WorkspaceRow'
import { useWorkspaceRowLines } from './workspace-rows'
import { useSettingsStore } from '../settings'
import { ContextMenu, type MenuItem } from '../../components/ContextMenu'
import { Tooltip } from '../../components/Tooltip'
import { IconBtn, type KebabItem } from './projects-panel-parts'
import { GroupSection } from './GroupSection'
import { UngroupedSection } from './UngroupedSection'
import { ProjectsPanelRail } from './ProjectsPanelRail'
import type { ModalState, ProjectsPanelCtx } from './tree-context'
import { useProjectsPanelDnd } from './useProjectsPanelDnd'
import type { DropIndicator } from './drop-resolver'
import { pickProject, useRevealActiveProject } from './useRevealActiveProject'
import styles from './ProjectsPanel.module.css'

/** T-403 — what deleting a group does to its sessions (an app's agent sessions that belong to it). */
function groupSessionsNote(n: number): string {
  if (n === 0) return ''
  return n === 1 ? ' Its agent session ends.' : ` Its ${n} agent sessions end.`
}

/** T-060 / T-190 — map a KebabItem onto the shared ContextMenu's MenuItem, recursively for the
 *  "Change color" submenu (radio rows via `checked`). One mapper for every row-menu row. */
function kebabToMenuItem(it: KebabItem): MenuItem {
  return {
    label: it.label,
    glyph: it.glyph,
    testId: it.testId,
    disabled: it.disabled,
    danger: it.danger,
    checked: it.checked,
    onSelect: it.onClick,
    submenu: it.submenu?.map(kebabToMenuItem),
    submenuTestId: it.submenuTestId
  }
}

/** Swap the order values of the item and its neighbour in `siblings`, within `full`. */
function moveWithin<T extends { id: string; order: number }>(
  full: T[],
  siblings: T[],
  id: string,
  dir: -1 | 1
): T[] {
  const idx = siblings.findIndex((s) => s.id === id)
  const j = idx + dir
  if (idx < 0 || j < 0 || j >= siblings.length) return full
  const a = siblings[idx]
  const b = siblings[j]
  return full.map((p) =>
    p.id === a.id ? { ...p, order: b.order } : p.id === b.id ? { ...p, order: a.order } : p
  )
}

/** The reorder drag's one indicator — an insertion line or a box over the row that takes the
 *  drop — placed in the list's content coordinates, exactly where the resolver says. */
function DropIndicatorView({ indicator }: { indicator: DropIndicator | null }): React.JSX.Element | null {
  if (!indicator) return null
  if (indicator.kind === 'line') {
    return (
      <div
        className={styles.dropLine}
        data-testid="projects-panel-drop-indicator"
        data-kind="line"
        style={{ top: indicator.y - 1, left: indicator.left, width: indicator.right - indicator.left }}
      />
    )
  }
  return (
    <div
      className={`${styles.dropBox} ${indicator.first ? styles.dropBoxFirst : ''}`}
      data-testid="projects-panel-drop-indicator"
      data-kind={indicator.first ? 'into-first' : 'into'}
      style={{
        top: indicator.top,
        left: indicator.left,
        width: indicator.right - indicator.left,
        height: indicator.bottom - indicator.top
      }}
    />
  )
}

export function ProjectsPanel(): React.JSX.Element {
  const groups = useWorkspaceStore((s) => s.groups)
  const projects = useWorkspaceStore((s) => s.projects)
  const ungroupedOrder = useWorkspaceStore((s) => s.ungroupedOrder)
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId)
  // T-401 — while an app's screen is in front no project row is drawn active; a click on any row,
  // the active project's included, brings that project in front again.
  const shownScreenId = useScreenStore((s) => s.shown)
  const shownProjectId = shownScreenId !== null ? null : activeProjectId
  const addGroup = useWorkspaceStore((s) => s.addGroup)
  const updateGroup = useWorkspaceStore((s) => s.updateGroup)
  const deleteGroup = useWorkspaceStore((s) => s.deleteGroup)
  const addProject = useWorkspaceStore((s) => s.addProject)
  const updateProject = useWorkspaceStore((s) => s.updateProject)
  const deleteProject = useWorkspaceStore((s) => s.deleteProject)
  const reorder = useWorkspaceStore((s) => s.reorder)
  const identity = useWorkspaceStore((s) => s.identity)
  const setWorkspaceIdentity = useWorkspaceStore((s) => s.setWorkspaceIdentity)

  // T-311 — a switch Pomade makes on its own reveals and flashes the row; the panel's own picks
  // go through `pickProject` so they don't.
  const flashProjectId = useRevealActiveProject(activeProjectId)

  // T-140 — collapsed group/sub-group ids (workspace-scoped, persisted). Every real group can
  // collapse independently of its parent; the Workspace row is excluded (it has no toggle).
  const collapsedGroups = useWorkspaceUiStore((s) => s.collapsedGroups)
  const toggleGroupCollapsed = useWorkspaceUiStore((s) => s.toggleGroupCollapsed)
  const collapsedGroupSet = useMemo(() => new Set(collapsedGroups), [collapsedGroups])

  const openSettings = useSettingsStore((s) => s.openSettings)

  // E-007 (T-030) — collapse to a thin rail. When collapsed the Projects panel renders only the
  // always-visible expand affordance (never a vanished panel).
  const collapsed = useAppSettingsStore((s) => s.layout.projectsPanelCollapsed)
  const toggleCollapsed = useAppSettingsStore((s) => s.toggleProjectsPanelCollapsed)

  // E-011 / T-151 — per-project attention counts, LIVE-DERIVED from the tab set: a project's
  // count = the number of its tabs currently carrying the unread dot (`tab.attention`, all kinds).
  // No gating on the active project (a mark-unread in the open project shows immediately) and no
  // reset on open (the count decrements naturally as unread tabs are activated — setActive clears
  // the dot on the activation edge). E-032 — read through the marks mechanism (marks-store): the
  // tab dots are the rows' derived source, combined with any marks set on project rows. T-181 —
  // the derivation runs inside a shallow-compared selector, so an unrelated tab field change keeps
  // the same counts object and the Projects panel does not re-render for it.
  const attentionCounts = useProjectRowCounts()

  // T-186 — a COLLAPSED group's header shows the SUM of `attentionCounts` across every project
  // in its subtree (sub-groups included, recursive) in place of the now-hidden per-project
  // badges; an expanded group shows none (its members' own badges are visible instead). Purely
  // derived from `attentionCounts` (T-151) and the group tree — no new persisted state.
  const groupAttentionCounts = useMemo(() => {
    const out: Record<Id, number> = {}
    for (const g of groups) out[g.id] = subtreeAttentionSum(groups, projects, g.id, attentionCounts)
    return out
  }, [groups, projects, attentionCounts])

  // T-405 — apps' group rows (Crew's Group Leader): the apps that declare one, and their numbers. A group
  // that stops taking rows (removed, or moved under another) drops its numbers, so none comes back stale.
  const groupRowApps = useGroupRowApps()
  const groupRowCounts = useGroupRowCounts(groups, groupRowApps)
  const groupRowsAlwaysVisible = useAppSettingsStore((s) => s.groupRowsAlwaysVisible)
  useEffect(() => {
    const { marks } = useMarksStore.getState()
    const next = withoutStaleGroupRows(marks, groups)
    if (next !== marks) useMarksStore.setState({ marks: next })
  }, [groups])

  const [modal, setModal] = useState<ModalState>({ kind: 'none' })
  const close = (): void => setModal({ kind: 'none' })

  // T-182 — the file tree's "Start new project from here" dispatches a request through the
  // new-project store; open the create-project wizard pre-filled at that folder, in existing-
  // folder mode. The `nonce` guard makes each fresh request (incl. the same folder twice) reopen.
  const newProjectRequest = useNewProjectStore((s) => s.request)
  const lastNewProjectNonce = useRef<number | null>(null)
  useEffect(() => {
    if (!newProjectRequest || newProjectRequest.nonce === lastNewProjectNonce.current) return
    lastNewProjectNonce.current = newProjectRequest.nonce
    setModal({
      kind: 'project',
      initialRootPath: newProjectRequest.rootPath,
      initialCreateMode: 'existing'
    })
  }, [newProjectRequest])

  // T-082 — the running app's version, shown next to Settings in the footer (packaged:
  // Info.plist version; dev: package.json). Fetched once; '' until it arrives.
  const [appVersion, setAppVersion] = useState('')
  useEffect(() => {
    let live = true
    void window.pomade.app.version().then((v) => {
      if (live) setAppVersion(v)
    })
    return () => {
      live = false
    }
  }, [])

  // T-449 — the apps' rows under Workspace (Crew's First Mate), and the Workspace row's menu.
  const workspaceLines = useWorkspaceRowLines()
  const workspaceMenu = useWorkspaceMenu(workspaceLines, identity, setWorkspaceIdentity)

  // T-060 — the ONE open kebab / "+" menu. Held at the ProjectsPanel level so the menu keeps
  // rendering after the mouse leaves the row. Positioned from the trigger's bounding box.
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; items: KebabItem[] } | null>(
    null
  )
  const openRowMenu = (e: React.MouseEvent, items: KebabItem[]): void => {
    e.stopPropagation()
    const r = e.currentTarget.getBoundingClientRect()
    setRowMenu({ x: r.left, y: r.bottom + 2, items })
  }

  // E-010/E-015/T-073 reorder DnD + T-104 tab-drop DnD, both interleaved, in one hook.
  const moveTabToProject = useTabsStore((s) => s.moveTabToProject)
  const dnd = useProjectsPanelDnd({
    groups,
    projects,
    ungroupedOrder,
    activeProjectId,
    reorder,
    moveTabToProject
  })

  const groupsById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])
  const projectsByGroup = useMemo(() => {
    const map = new Map<string, Project[]>()
    for (const p of [...projects].sort((a, b) => a.order - b.order)) {
      const key = p.groupId ?? ''
      const list = map.get(key) ?? []
      list.push(p)
      map.set(key, list)
    }
    return map
  }, [projects])
  const ungrouped = projectsByGroup.get('') ?? []
  // E-015 — the top-level display order: top-level groups interleaved with the Ungrouped
  // pseudo-group at its stored position (UNGROUPED_ID sentinel).
  const topTokens = useMemo(
    () => topLevelTokens(groups, ungroupedOrder),
    [groups, ungroupedOrder]
  )
  // Groups in tree (pre-order) for the project modal's group <select> — labels stay plain
  // names (e2e matches them exactly), only the ORDER reflects the hierarchy.
  const groupsForModal = useMemo(() => {
    const out: Group[] = []
    const walk = (parentId: string | undefined): void => {
      for (const g of childGroups(groups, parentId)) {
        out.push(g)
        walk(g.id)
      }
    }
    walk(undefined)
    return out
  }, [groups])

  const saveGroup = (g: Group): void => {
    if (groups.some((x) => x.id === g.id)) updateGroup(g.id, g)
    else addGroup(g)
  }
  const saveProject = (p: Project): void => {
    if (projects.some((x) => x.id === p.id)) updateProject(p.id, p)
    else {
      addProject(p)
      pickProject(p.id)
    }
  }

  // Move a group up/down among its SIBLINGS (same parent); keyboard fallback via the kebab.
  const moveGroupBtn = (group: Group, dir: -1 | 1): void =>
    reorder(moveWithin(groups, childGroups(groups, group.parentId), group.id, dir), projects)
  const moveProjectBtn = (id: string, siblings: Project[], dir: -1 | 1): void =>
    reorder(groups, moveWithin(projects, siblings, id, dir))

  // The bundle threaded through the recursive expanded tree (rows + sections).
  const ctx: ProjectsPanelCtx = {
    groups,
    projectsByGroup,
    collapsedGroupSet,
    shownProjectId,
    attentionCounts,
    groupAttentionCounts,
    groupRowApps,
    groupRowCounts,
    groupRowsAlwaysVisible,
    shownScreenId,
    flashProjectId,
    setActiveProject: pickProject,
    toggleGroupCollapsed,
    updateProject,
    updateGroup,
    setModal,
    moveProjectBtn,
    moveGroupBtn,
    openRowMenu,
    dnd
  }

  // Collapsed: a thin rail (E-007/E-015) — the flattened launcher strip lives in ProjectsPanelRail.
  if (collapsed) {
    return (
      <>
        <ProjectsPanelRail
          workspaceLines={workspaceLines}
          onWorkspaceMenu={workspaceMenu.open}
          groupRowApps={groupRowApps}
          groupRowCounts={groupRowCounts}
          shownScreenId={shownScreenId}
          groups={groups}
          projects={projects}
          projectsByGroup={projectsByGroup}
          groupsById={groupsById}
          collapsedGroupSet={collapsedGroupSet}
          topTokens={topTokens}
          ungrouped={ungrouped}
          shownProjectId={shownProjectId}
          attentionCounts={attentionCounts}
          flashProjectId={flashProjectId}
          identity={identity}
          setActiveProject={pickProject}
          toggleCollapsed={toggleCollapsed}
          openSettings={openSettings}
        />
        {workspaceMenu.element}
      </>
    )
  }

  return (
    <nav className={styles.projectsPanel} aria-label="Projects">
      <div className={styles.header}>
        <span>Projects</span>
        <span className={styles.headerActions}>
          <IconBtn
            label="Collapse Projects panel"
            glyph="«"
            testId="projects-panel-collapse"
            onClick={() => void toggleCollapsed()}
          />
          <IconBtn
            label="New group"
            glyph="⊞"
            testId="new-group"
            onClick={() => setModal({ kind: 'group' })}
          />
          <IconBtn
            label="New project"
            glyph="+"
            testId="new-project"
            onClick={() => setModal({ kind: 'project' })}
          />
        </span>
      </div>

      {/* T-125 — only the project list scrolls; header above and footer below stay pinned
          (mirrors the rail's railList/railFooter split). */}
      <div
        className={styles.scroll}
        data-testid="projects-panel-scroll"
        data-reveal-scroll
        {...dnd.listProps}
      >
      <WorkspaceRow
        lines={workspaceLines}
        identity={identity}
        shownProjectId={shownProjectId}
        shownScreenId={shownScreenId}
        flashing={flashProjectId === WORKSPACE_PROJECT_ID}
        unread={attentionCounts[WORKSPACE_PROJECT_ID] ?? 0}
        dnd={dnd}
        onContextMenu={workspaceMenu.open}
      />

      {/* E-015 — top-level order: groups (each a subtree) interleaved with the draggable
          Ungrouped pseudo-group at its stored position. */}
      {topTokens.map((token) => {
        if (token === UNGROUPED_ID)
          return (
            <Fragment key="ungrouped">
              <UngroupedSection ungrouped={ungrouped} ctx={ctx} />
            </Fragment>
          )
        const group = groupsById.get(token)
        return group ? (
          <Fragment key={group.id}>
            <GroupSection group={group} depth={1} ctx={ctx} />
          </Fragment>
        ) : null
      })}

      {/* The zone below everything: a project dropped here leaves its group (→ Ungrouped), a
          group goes last in the top-level order. Grows to fill free space. */}
      <div className={styles.belowAll} data-testid="projects-panel-below-all" data-dnd-row="end" />
      <DropIndicatorView indicator={dnd.indicator} />
      </div>

      {/* Footer: the ONE obvious Settings entry (unified surface). Pinned bottom-left of the
          Projects panel with a text label beside the gear so it can't hide (T-028 discoverability). */}
      <div className={styles.footer}>
        <Tooltip lines={['Settings (Cmd+,)']}>
        <button
          type="button"
          className={styles.settingsBtn}
          aria-label="Settings"
          data-testid="projects-panel-settings"
          onClick={() => openSettings()}
        >
          <span className={styles.settingsGear} data-testid="settings-gear" aria-hidden="true">
            ⚙
          </span>
          <span>Settings</span>
        </button>
        </Tooltip>
        {/* T-082 — current app version, quiet and always in the same corner. */}
        {appVersion && (
          <span className={styles.version} data-testid="app-version">
            v{appVersion}
          </span>
        )}
      </div>

      {/* Modals. */}
      {modal.kind === 'group' && (
        <GroupModal
          group={modal.group}
          parentId={modal.parentId}
          nextOrder={
            childGroups(groups, modal.group?.parentId ?? modal.parentId).reduce(
              (m, g) => Math.max(m, g.order),
              -1
            ) + 1
          }
          onSave={saveGroup}
          onClose={close}
        />
      )}
      {modal.kind === 'project' && (
        <ProjectModal
          project={modal.project}
          groups={groupsForModal}
          projects={projects}
          defaultGroupId={modal.defaultGroupId}
          initialRootPath={modal.initialRootPath}
          initialCreateMode={modal.initialCreateMode}
          onSave={saveProject}
          onClose={close}
        />
      )}
      {modal.kind === 'confirm-project' && (
        <ConfirmDialog
          title="Delete project?"
          message={`“${modal.project.name}” will be removed from this workspace's config. Files on disk are left untouched.`}
          onConfirm={() => deleteProject(modal.project.id)}
          onClose={close}
        />
      )}
      {modal.kind === 'confirm-group' && (
        <ConfirmDialog
          title="Delete group?"
          message={`“${modal.group.name}” will be removed. Its projects move to Ungrouped and any sub-groups move up one level (nothing is deleted). Files on disk are untouched.${groupSessionsNote(useTabsStore.getState().tabsFor(groupTabsKey(modal.group.id)).length)}`}
          onConfirm={() => deleteGroup(modal.group.id)}
          onClose={close}
        />
      )}
      {workspaceMenu.element}

      {/* T-060 — the shared row kebab / "+" menu. Rendered here, at the ProjectsPanel level, so it
          outlives the hover-only .rowActions that hosts its trigger. */}
      {rowMenu && (
        <ContextMenu
          x={rowMenu.x}
          y={rowMenu.y}
          onClose={() => setRowMenu(null)}
          testId="row-menu"
          scrimTestId="row-menu-scrim"
          items={rowMenu.items.map<MenuItem>(kebabToMenuItem)}
        />
      )}
    </nav>
  )
}
