// Pomade — one group section in the expanded Projects panel (E-015 nested groups). Recursive: a gap
// strip, the group's header row (a drag source), then — when expanded — its member project rows and
// its child GroupSections. Its rows carry `data-dnd-row` / `data-dnd-section` marks for the panel's
// one drop resolver (drop-resolver.ts), which decides every drop. `depth` (1-based) drives the tier
// icon size and indentation, and gates "New sub-group" at max depth.

import type { Group } from '@shared/types'
import { childGroups, MAX_GROUP_DEPTH } from './reorder'
import {
  colorMenuItem,
  GroupIcon,
  IconBtn,
  INDENT_STEP,
  KebabButton,
  rowColorVars,
  TrashGlyph,
  type KebabItem
} from './projects-panel-parts'
import { ChevronIcon } from '../filetree/icons'
import { ProjectRow } from './ProjectRow'
import { FoldedGroupCount, GroupRows } from './GroupRows'
import { groupRowToggleLabel, takesGroupRows } from './group-rows'
import { AppIcon } from '../apps/AppIcon'
import type { ProjectsPanelCtx } from './tree-context'
import styles from './ProjectsPanel.module.css'

/**
 * The GAP strip that opens a section (a group at any depth, or Ungrouped): the space between two
 * sections. For a group drag it is the slot "before this section, at its level" — the drop resolver
 * reads it as a `gap` row, indented like the section it opens.
 */
export function Gap({
  sectionId,
  testId,
  depth
}: {
  sectionId: string
  testId: string
  depth: number
}): React.JSX.Element {
  return (
    <div
      className={styles.gap}
      data-testid={testId}
      data-dnd-row="gap"
      data-dnd-id={sectionId}
      style={
        depth > 1
          ? { marginLeft: `calc(var(--space-2) + ${(depth - 1) * INDENT_STEP}px)` }
          : undefined
      }
    />
  )
}

export function GroupSection({
  group,
  depth,
  ctx
}: {
  group: Group
  depth: number
  ctx: ProjectsPanelCtx
}): React.JSX.Element {
  const { groups, projectsByGroup, collapsedGroupSet, dnd } = ctx
  const members = projectsByGroup.get(group.id) ?? []
  const kids = childGroups(groups, group.id)
  const collapsed = collapsedGroupSet.has(group.id)
  const siblings = childGroups(groups, group.parentId)
  const gi = siblings.findIndex((s) => s.id === group.id)
  // T-190 — color tone vars + indent on the header (the painted element AND the .rowActions parent,
  // so its kebab fade slab inherits --row-fill). A group is never "active" — fill only, no border.
  const headerIndent = {
    paddingLeft: `calc(var(--space-3) + ${(depth - 1) * INDENT_STEP}px)`,
    ...rowColorVars(group.color, group.highlighted)
  }
  return (
    <section
      className={styles.group}
      data-testid={`group-${group.id}`}
      data-depth={depth}
      data-dnd-section={group.id}
    >
      <Gap sectionId={group.id} testId={`group-gap-${group.id}`} depth={depth} />
      <div
        className={styles.groupHeader}
        style={headerIndent}
        data-testid={`group-header-${group.id}`}
        data-dnd-row="group"
        data-dnd-id={group.id}
        data-color={group.color}
        // T-145 — the WHOLE header row toggles this group's collapse on a plain click, the same
        // fold/unfold as the icon-hover chevron (T-140). The nested controls opt out via
        // stopPropagation on their own handlers (collapse toggle, "+" menu, kebab), and drag
        // never fires a click — so this only ever catches a click on the row's inert areas
        // (name, empty space). The icon-hover affordance stays as an extra hint.
        onClick={() => ctx.toggleGroupCollapsed(group.id)}
        {...dnd.groupHeaderHandlers(group)}
      >
        {/* T-140 — the collapse toggle is HIDDEN BEHIND the group icon and revealed on hover:
            the icon cross-fades to a rotating chevron (▸ collapsed → ▾ open), reusing the file
            tree's chevron vocabulary. Clicking toggles this group's collapse (stopPropagation so
            it never triggers the header's drag/selection). No always-visible extra control. */}
        <button
          type="button"
          className={styles.groupCollapseToggle}
          data-testid={`group-collapse-${group.id}`}
          aria-label={collapsed ? `Expand ${group.name}` : `Collapse ${group.name}`}
          aria-expanded={!collapsed}
          draggable={false}
          onClick={(e) => {
            e.stopPropagation()
            ctx.toggleGroupCollapsed(group.id)
          }}
        >
          <GroupIcon group={group} depth={depth} />
          <span
            className={`${styles.groupCollapseChevron} ${collapsed ? '' : styles.groupCollapseChevronOpen}`}
            data-testid={`group-collapse-chevron-${group.id}`}
            aria-hidden="true"
          >
            <ChevronIcon />
          </span>
        </button>
        <span
          className={`${styles.groupName} ${group.highlighted ? styles.highlighted : ''}`}
          data-testid={`group-name-${group.id}`}
          data-highlighted={group.highlighted ? 'true' : undefined}
          title={group.description}
        >
          {group.name}
        </span>
        {/* T-186 — collapsed only: the subtree's summed unread-tab count stands in for the
            now-hidden per-project badges. Expanded shows none (the members' own badges do). */}
        {/* T-405 — with apps' group rows, the rows' numbers in red and the rest beside them. */}
        {collapsed && <FoldedGroupCount group={group} rest={ctx.groupAttentionCounts[group.id] ?? 0} ctx={ctx} />}
        {/* E-015 — "+" is a menu: New project / New sub-group (sub-group hidden at max depth). */}
        <span className={styles.rowActions}>
          <IconBtn
            label="Add to group"
            glyph="+"
            testId={`group-add-${group.id}`}
            onClick={(e) => {
              const items: KebabItem[] = [
                {
                  label: 'New project',
                  glyph: '📄',
                  testId: `group-new-project-${group.id}`,
                  onClick: () => ctx.setModal({ kind: 'project', defaultGroupId: group.id })
                }
              ]
              if (depth < MAX_GROUP_DEPTH) {
                items.push({
                  label: 'New sub-group',
                  glyph: '📁',
                  testId: `group-new-subgroup-${group.id}`,
                  onClick: () => ctx.setModal({ kind: 'group', parentId: group.id })
                })
              }
              ctx.openRowMenu(e, items)
            }}
          />
          <KebabButton
            testId={`group-menu-${group.id}`}
            onOpen={(e) =>
              ctx.openRowMenu(e, [
                {
                  label: 'Move up',
                  glyph: '↑',
                  disabled: gi <= 0,
                  testId: `group-move-up-${group.id}`,
                  onClick: () => ctx.moveGroupBtn(group, -1)
                },
                {
                  label: 'Move down',
                  glyph: '↓',
                  disabled: gi >= siblings.length - 1,
                  testId: `group-move-down-${group.id}`,
                  onClick: () => ctx.moveGroupBtn(group, 1)
                },
                {
                  label: 'Edit',
                  glyph: '✎',
                  testId: `group-edit-${group.id}`,
                  onClick: () => ctx.setModal({ kind: 'group', group })
                },
                {
                  // T-183 — highlight toggle on groups AND sub-groups; label names the current-
                  // state action (house rule). Works at any depth (same kebab for both tiers).
                  label: group.highlighted ? 'Remove highlight' : 'Highlight',
                  glyph: '✦',
                  testId: `group-highlight-${group.id}`,
                  onClick: () => ctx.updateGroup(group.id, { highlighted: !group.highlighted })
                },
                // T-405 — a top-level group shows or hides each app's row; nothing else changes.
                ...(takesGroupRows(group)
                  ? ctx.groupRowApps.map((app): KebabItem => {
                      const hidden = (group.hiddenAppRows ?? []).includes(app.id)
                      return {
                        label: groupRowToggleLabel(app.groupRow.title, hidden),
                        glyph: <AppIcon appId={app.id} groupRow />,
                        testId: `group-row-toggle-${group.id}-${app.id}`,
                        onClick: () => {
                          const rest = (group.hiddenAppRows ?? []).filter((id) => id !== app.id)
                          const next = hidden ? rest : [...rest, app.id]
                          ctx.updateGroup(group.id, { hiddenAppRows: next.length > 0 ? next : undefined })
                        }
                      }
                    })
                  : []),
                // T-190 — "Change color" on groups & sub-groups (depth-agnostic, same kebab).
                colorMenuItem(
                  group.color,
                  (color) => ctx.updateGroup(group.id, { color }),
                  `group-${group.id}`
                ),
                {
                  label: 'Delete',
                  glyph: <TrashGlyph />,
                  danger: true,
                  testId: `group-delete-${group.id}`,
                  onClick: () => ctx.setModal({ kind: 'confirm-group', group })
                }
              ] satisfies KebabItem[])
            }
          />
        </span>
      </div>
      {/* T-440 — the apps' rows fold away with the group unless the setting keeps them under its header. */}
      {takesGroupRows(group) && (!collapsed || ctx.groupRowsAlwaysVisible) && (
        <GroupRows group={group} folded={collapsed} ctx={ctx} />
      )}
      {/* T-140 — a collapsed group hides its child projects AND sub-groups. Nested sub-groups keep
          their own independent collapse state, restored when the parent expands again (their ids
          persist regardless of ancestor collapse). */}
      {!collapsed && (
        <>
          {members.length > 0 ? (
            <ul className={styles.list} data-testid={`group-list-${group.id}`}>
              {members.map((p) => (
                <ProjectRow key={p.id} project={p} siblings={members} depth={depth} ctx={ctx} />
              ))}
            </ul>
          ) : (
            kids.length === 0 && (
              <div
                className={styles.groupEmpty}
                style={{ paddingLeft: `calc(var(--space-6) + ${(depth - 1) * INDENT_STEP}px)` }}
                data-testid={`group-empty-${group.id}`}
                data-dnd-row="empty"
                data-dnd-id={group.id}
              >
                No projects
              </div>
            )
          )}
          {kids.map((k) => (
            <GroupSection key={k.id} group={k} depth={depth + 1} ctx={ctx} />
          ))}
        </>
      )}
    </section>
  )
}
