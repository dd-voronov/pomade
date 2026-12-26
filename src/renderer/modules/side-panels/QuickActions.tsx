// Pomade — E-067: the user's quick actions on the icon strip, below its line; nothing at all, the line
// included, when none is shown in the project in front. A click runs one (`run-quick-action.ts`); they are
// made and changed only in Settings, which a right-click opens at the button's action.

import { useEffect, useMemo, useState } from 'react'

import type { HostedApp } from '@shared/types'
import { ContextMenu } from '../../components/ContextMenu'
import { Tooltip } from '../../components/Tooltip'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { useSettingsStore } from '../settings/settings-store'
import { groupsOf } from './app-placement'
import { QuickActionIcon } from './quick-action-glyphs'
import { actionLines, actionWords, stripActions } from './quick-action-view'
import { runQuickAction, useActionsAtWork } from './run-quick-action'
import styles from './SidePanel.module.css'

/** The roster's names by agent id, read when `ids` (the shown actions' agents) change. */
function useAgentNames(ids: string): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!ids) return
    let cancelled = false
    window.pomade.agents.roster().then(
      (roster) => {
        if (!cancelled) setNames(Object.fromEntries(roster.map((a) => [a.id, a.name])))
      },
      () => {
        /* no roster now: the tooltip names the agent by its id */
      }
    )
    return () => {
      cancelled = true
    }
  }, [ids])
  return names
}

export function QuickActions({ projectId, apps }: { projectId: string; apps: readonly HostedApp[] }): React.JSX.Element | null {
  const stored = useAppSettingsStore((s) => s.quickActions)
  const projects = useWorkspaceStore((s) => s.projects)
  const groups = useWorkspaceStore((s) => s.groups)
  const openSettings = useSettingsStore((s) => s.openSettings)
  const atWork = useActionsAtWork((s) => s.ids)
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)

  const actions = useMemo(
    () => stripActions(stored, apps, projectId, groupsOf(projectId, projects, groups)),
    [stored, apps, projectId, projects, groups]
  )
  const agentNames = useAgentNames(actions.flatMap(({ does }) => (does.kind === 'agent' ? [does.agentId] : [])).join('\n'))

  if (actions.length === 0) return null
  return (
    <>
      <div className={styles.line} role="separator" data-testid="quick-actions-line" />
      {actions.map((action) => {
        const busy = atWork.includes(action.id)
        const lines = actionLines(action.name, actionWords(action.does, apps, agentNames))
        return (
          <Tooltip key={action.id} lines={busy ? [...lines, { text: 'Working…', muted: true }] : lines} testId={`quick-action-tip-${action.id}`}>
            <button
              type="button"
              className={styles.stripBtn}
              aria-label={lines[0]}
              aria-busy={busy || undefined}
              aria-disabled={busy || undefined}
              data-testid={`quick-action-${action.id}`}
              // The keyboard stays where it is: an overlay gives it back there, and a method moves nothing.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void runQuickAction(action, projectId)}
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ x: e.clientX, y: e.clientY, id: action.id })
              }}
            >
              <span className={styles.actionIcon} aria-hidden="true">
                <QuickActionIcon icon={action.icon} does={action.does} />
              </span>
            </button>
          </Tooltip>
        )
      })}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          testId="quick-action-menu"
          items={[
            {
              label: 'Edit in Settings',
              testId: 'quick-action-edit',
              onSelect: () => openSettings('quickactions', menu.id)
            }
          ]}
        />
      )}
    </>
  )
}
