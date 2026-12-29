// Pomade — T-405: the apps' rows first in a top-level group (`group-rows.ts`) — Crew's Group Leader —
// and the folded group's two numbers. A row is the app's icon and title in bold accent text with a
// line under the rows, its number in the red counter, and an accent border while its screen is in
// front; a click opens the app's screen for the group. A folded group shows the numbers of the rows
// it does not show in its red bubble and the rest of its unread count as a small "+N" at the bubble's
// upper right corner (alone, the rest is a quiet grey pill).

import type { Group } from '@shared/types'
import { AppIcon } from '../apps/AppIcon'
import { AttentionCounter } from './projects-panel-parts'
import { groupRowScreenId, openGroupRow, type GroupRowApp } from './group-rows'
import type { ProjectsPanelCtx } from './tree-context'
import styles from './ProjectsPanel.module.css'

/** The apps whose row `group` shows: those not hidden for it. */
export function shownRowApps(group: Group, ctx: Pick<ProjectsPanelCtx, 'groupRowApps'>): GroupRowApp[] {
  const hidden = group.hiddenAppRows ?? []
  return ctx.groupRowApps.filter((a) => !hidden.includes(a.id))
}

export function GroupRows({
  group,
  folded,
  ctx
}: {
  group: Group
  folded: boolean
  ctx: ProjectsPanelCtx
}): React.JSX.Element | null {
  const rows = shownRowApps(group, ctx)
  if (rows.length === 0) return null
  return (
    // Under a folded header the rows are all that shows of the group below it: a drag over them is
    // over this group. Above an expanded group's projects they are no drop row of their own.
    <div
      className={styles.groupRows}
      data-testid={`group-rows-${group.id}`}
      data-dnd-row={folded ? 'group-rows' : undefined}
      data-dnd-id={folded ? group.id : undefined}
    >
      {rows.map((app) => {
        const active = ctx.shownScreenId === groupRowScreenId(app, group.id)
        return (
          <button
            key={app.id}
            type="button"
            className={`${styles.groupRow} ${active ? styles.groupRowActive : ''}`}
            data-testid={`group-row-${group.id}-${app.id}`}
            data-group-row={groupRowScreenId(app, group.id)}
            data-active={active}
            aria-current={active ? 'page' : undefined}
            onClick={() => openGroupRow(app, group.id)}
          >
            <span className={styles.groupRowIcon}>
              <AppIcon appId={app.id} groupRow />
            </span>
            <span className={styles.name}>{app.groupRow.title}</span>
            <AttentionCounter
              count={ctx.groupRowCounts[group.id]?.[app.id] ?? 0}
              testId={`group-row-count-${group.id}-${app.id}`}
            />
          </button>
        )
      })}
    </div>
  )
}

/** A folded group's numbers. Without group rows: the subtree's unread count, as ever. With them: the
 *  numbers of the rows not on screen in red (every row's, or the hidden rows' alone while a folded
 *  group keeps its rows), the rest beside them. */
export function FoldedGroupCount({
  group,
  rest,
  ctx
}: {
  group: Group
  rest: number
  ctx: ProjectsPanelCtx
}): React.JSX.Element | null {
  const withRows = ctx.groupRowApps.length > 0 && group.parentId === undefined
  if (!withRows) return <AttentionCounter count={rest} testId={`group-attention-${group.id}`} />
  const byApp = ctx.groupRowCounts[group.id] ?? {}
  const onScreen = ctx.groupRowsAlwaysVisible ? shownRowApps(group, ctx) : []
  const counted = ctx.groupRowApps.filter((a) => !onScreen.includes(a))
  const rows = counted.reduce((sum, a) => sum + (byApp[a.id] ?? 0), 0)
  if (rows === 0 && rest === 0) return null
  if (rows === 0) {
    return (
      <span className={styles.restPill} data-testid={`group-attention-${group.id}`} aria-label={`${rest} awaiting attention`}>
        {rest}
      </span>
    )
  }
  return (
    <span
      className={styles.foldedCount}
      data-testid={`group-folded-count-${group.id}`}
      title={rest > 0 ? `${rows} on ${counted.map((a) => a.groupRow.title).join(', ')}, ${rest} others` : undefined}
    >
      <AttentionCounter count={rows} testId={`group-row-attention-${group.id}`} />
      {rest > 0 && (
        <span className={styles.foldedRest} data-testid={`group-attention-${group.id}`} aria-label={`${rest} more awaiting attention`}>
          +{rest}
        </span>
      )}
    </span>
  )
}
