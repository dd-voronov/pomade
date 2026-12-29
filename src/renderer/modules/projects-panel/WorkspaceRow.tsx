// Pomade — T-449: the pinned Workspace row of the Projects panel and its menu. Tight as one block, up to
// three lines: the name; the uncommitted files and the commits to push, while there are any; the row of
// each app that has one (`workspace-rows.ts`, Crew's First Mate), unless the user hid it. The unread tabs'
// counter stands at the right edge, centered on however many lines there are. A click anywhere opens the
// Workspace project; on an app's line, that app's screen; on the icon, it folds the lines under the name
// away or brings them back (`workspace-ui-store`), and with nothing to fold opens Workspace too. Folded, a
// dot on the icon says that a line under it has a number. The Workspace project cannot be hidden or deleted.

import { useState } from 'react'

import { WORKSPACE_PROJECT_ID, type Id, type WorkspaceIdentity } from '@shared/types'
import { summarizeScope } from '@shared/git-state'
import { ContextMenu } from '../../components/ContextMenu'
import { Tooltip } from '../../components/Tooltip'
import { useToast } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { WORKSPACE_PROJECT } from '../../stores/workspace-store'
import { useWorkspaceUiStore } from '../../stores/workspace-ui-store'
import { AppIcon } from '../apps/AppIcon'
import { GitBadge, useGitSnapshot } from '../git/GitBadge'
import { withWorkspaceRow } from '../settings/placement-edits'
import { AttentionCounter, WorkspaceIcon } from './projects-panel-parts'
import type { ProjectsPanelDnd } from './useProjectsPanelDnd'
import { pickProject } from './useRevealActiveProject'
import {
  openWorkspaceRow,
  workspaceRowLabel,
  workspaceRowScreenId,
  workspaceRowToggleLabel,
  type WorkspaceRowLine
} from './workspace-rows'
import { WorkspaceIconModal } from './WorkspaceIconModal'
import styles from './ProjectsPanel.module.css'

const openWorkspace = (): void => pickProject(WORKSPACE_PROJECT_ID)

export function WorkspaceRow({
  lines,
  identity,
  shownProjectId,
  shownScreenId,
  flashing,
  unread,
  dnd,
  onContextMenu
}: {
  lines: WorkspaceRowLine[]
  identity: WorkspaceIdentity | undefined
  /** The project in front; null while an app's screen is. */
  shownProjectId: Id | null
  shownScreenId: string | null
  /** T-311 — Pomade just switched to the Workspace project. */
  flashing: boolean
  unread: number
  dnd: Pick<ProjectsPanelDnd, 'tabDropTargetId' | 'tabDragOverRow' | 'tabDropOnRow'>
  onContextMenu: (e: React.MouseEvent) => void
}): React.JSX.Element {
  const stored = useWorkspaceUiStore((s) => s.workspaceRowFolded)
  const setFolded = useWorkspaceUiStore((s) => s.setWorkspaceRowFolded)
  const git = summarizeScope(useGitSnapshot(), null)
  const shown = lines.filter((l) => !l.hidden)
  const folds = git.uncommitted > 0 || git.unpushed > 0 || shown.length > 0
  const folded = stored && folds
  const waiting = folded ? shown.filter((l) => l.count > 0) : []
  // While a screen whose line is not drawn is in front, the row stands for it.
  const undrawn = folded ? lines : lines.filter((l) => l.hidden)
  const active = shownProjectId === WORKSPACE_PROJECT_ID || undrawn.some((l) => workspaceRowScreenId(l.app) === shownScreenId)
  const dropTarget = dnd.tabDropTargetId === WORKSPACE_PROJECT_ID
  const iconDoes = !folds ? 'Open' : folded ? 'Unfold' : 'Fold'
  return (
    <div className={styles.workspaceTop}>
      <div
        className={`${styles.workspaceRow} ${dropTarget ? styles.tabDropTarget : ''} ${flashing ? styles.revealFlash : ''}`}
        data-testid={`project-${WORKSPACE_PROJECT_ID}`}
        data-project-row={WORKSPACE_PROJECT_ID}
        data-reveal-flash={flashing ? 'true' : undefined}
        data-active={active}
        data-tab-drop-target={dropTarget ? 'true' : undefined}
        onClick={openWorkspace}
        onContextMenu={onContextMenu}
        // T-104 — a tab dragged off the strip moves to the Workspace project here; the row takes no reorder drop.
        onDragOver={(e) => dnd.tabDragOverRow(e, WORKSPACE_PROJECT_ID)}
        onDrop={(e) => dnd.tabDropOnRow(e, WORKSPACE_PROJECT_ID)}
      >
        <Tooltip lines={[folds ? iconDoes : `Open ${WORKSPACE_PROJECT.name}`]}>
          <button
            type="button"
            className={styles.workspaceIconBtn}
            aria-label={[`${iconDoes} ${WORKSPACE_PROJECT.name}`, ...waiting.map(workspaceRowLabel)].join(', ')}
            aria-expanded={folds ? !folded : undefined}
            data-testid="workspace-icon-button"
            onClick={(e) => {
              e.stopPropagation()
              if (folds) setFolded(!folded)
              else openWorkspace()
            }}
          >
            <WorkspaceIcon
              identity={identity}
              chipClass={styles.workspaceIcon}
              emojiClass={styles.workspaceIconEmoji}
              testId="workspace-icon"
            />
            {waiting.length > 0 && <span className={styles.workspaceDot} data-testid="workspace-dot" aria-hidden="true" />}
          </button>
        </Tooltip>
        <span className={styles.workspaceLines}>
          <button
            type="button"
            className={styles.workspaceName}
            aria-current={shownProjectId === WORKSPACE_PROJECT_ID ? 'page' : undefined}
            data-testid="workspace-name"
            onClick={(e) => {
              e.stopPropagation()
              openWorkspace()
            }}
          >
            {WORKSPACE_PROJECT.name}
          </button>
          {!folded && <GitBadge scopeRoot={null} testId={`project-git-${WORKSPACE_PROJECT_ID}`} ownLine />}
          {!folded &&
            shown.map((line) => {
              const { app, count } = line
              const inFront = workspaceRowScreenId(app) === shownScreenId
              return (
                <button
                  key={app.id}
                  type="button"
                  className={styles.workspaceApp}
                  aria-label={workspaceRowLabel(line)}
                  aria-current={inFront ? 'page' : undefined}
                  data-active={inFront}
                  data-testid={`workspace-app-${app.id}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    openWorkspaceRow(app)
                  }}
                >
                  <span className={styles.workspaceAppIcon}>
                    <AppIcon appId={app.id} workspaceRow />
                  </span>
                  <span className={styles.workspaceAppTitle}>{app.workspaceRow.title}</span>
                  <AttentionCounter count={count} testId={`workspace-app-count-${app.id}`} />
                </button>
              )
            })}
        </span>
        <AttentionCounter count={unread} testId={`project-attention-${WORKSPACE_PROJECT_ID}`} />
      </div>
    </div>
  )
}

/** The Workspace row's menu, for the row and the collapsed rail's launchers: change the icon, hide or show
 *  each app's row. `element` draws the menu and the icon dialog; `open` takes the right click. */
export function useWorkspaceMenu(
  lines: WorkspaceRowLine[],
  identity: WorkspaceIdentity | undefined,
  saveIdentity: (identity: WorkspaceIdentity | undefined) => void
): { open: (e: React.MouseEvent) => void; element: React.JSX.Element } {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const [pickingIcon, setPickingIcon] = useState(false)
  const setAppPlacement = useAppSettingsStore((s) => s.setAppPlacement)
  const toast = useToast()

  const toggle = ({ app, hidden }: WorkspaceRowLine): void => {
    const placement = useAppSettingsStore.getState().appPlacement[app.id]
    setAppPlacement(app.id, withWorkspaceRow(placement, hidden ? 'shown' : 'hidden') ?? {}).catch((err: unknown) =>
      toast(cleanIpcError(err), 'error')
    )
  }

  return {
    open: (e) => {
      e.preventDefault()
      setAt({ x: e.clientX, y: e.clientY })
    },
    element: (
      <>
        {at && (
          <ContextMenu
            x={at.x}
            y={at.y}
            onClose={() => setAt(null)}
            testId="workspace-context-menu"
            scrimTestId="workspace-menu-scrim"
            ariaLabel={WORKSPACE_PROJECT.name}
            takesFocus
            items={[
              { label: 'Change icon', glyph: '✎', testId: 'workspace-change-icon', onSelect: () => setPickingIcon(true) },
              ...(lines.length > 0 ? [{ separator: true }] : []),
              ...lines.map((line) => ({
                label: workspaceRowToggleLabel(line),
                glyph: <AppIcon appId={line.app.id} workspaceRow />,
                testId: `workspace-app-toggle-${line.app.id}`,
                onSelect: () => toggle(line)
              }))
            ]}
          />
        )}
        {pickingIcon && <WorkspaceIconModal identity={identity} onSave={saveIdentity} onClose={() => setPickingIcon(false)} />}
      </>
    )
  }
}
