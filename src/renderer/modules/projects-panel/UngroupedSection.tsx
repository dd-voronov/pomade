// Pomade — the Ungrouped pseudo-group (E-015): a DRAGGABLE header participating in top-level
// ordering (but never nestable/renamable/deletable), plus its project rows. T-074: rendered ONLY
// when it actually holds projects — an empty "Ungrouped / Drop a project here" placeholder is
// noise. A project can still be moved OUT of every group while the section is hidden: a project
// dropped on the zone below everything is un-grouped.

import type { Project } from '@shared/types'
import { Gap } from './GroupSection'
import { UNGROUPED_ID } from './reorder'
import { ProjectRow } from './ProjectRow'
import type { ProjectsPanelCtx } from './tree-context'
import styles from './ProjectsPanel.module.css'

export function UngroupedSection({
  ungrouped,
  ctx
}: {
  ungrouped: Project[]
  ctx: ProjectsPanelCtx
}): React.JSX.Element | null {
  const { dnd } = ctx
  if (ungrouped.length === 0) return null
  return (
    <section
      className={styles.group}
      data-testid="ungrouped-section"
      data-dnd-section={UNGROUPED_ID}
    >
      <Gap sectionId={UNGROUPED_ID} testId="ungrouped-gap" depth={1} />
      <div
        className={styles.groupHeader}
        data-testid="ungrouped-header"
        data-dnd-row="ungrouped"
        data-dnd-id={UNGROUPED_ID}
        {...dnd.ungroupedHeaderHandlers()}
      >
        <span className={styles.groupName}>Ungrouped</span>
      </div>
      <ul className={styles.list}>
        {ungrouped.map((p) => (
          <ProjectRow key={p.id} project={p} siblings={ungrouped} depth={0} ctx={ctx} />
        ))}
      </ul>
    </section>
  )
}
