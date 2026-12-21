// Pomade — "New agent chat": the submenu of a project's agents and the hand-off to the one picked. The
// right-click menus of the Editor and of a page (E-054) share it, so both read and act the same.

import { useEffect, useMemo, useState } from 'react'

import type { AgentInfo, Project } from '@shared/types'
import type { MenuItem } from '../../components/ContextMenu'
import { useToastStore } from '../../hooks/useToast'
import { useTerminalsStore } from '../../stores/terminals-store'
import styles from './agent-chat.module.css'

/** The agents `project` shows: all, or the ones picked in its settings. */
export function visibleAgentsFor(project: Project, roster: AgentInfo[]): AgentInfo[] {
  if (project.visibleAgents.includes('*')) return roster
  return roster.filter((a) => project.visibleAgents.includes(a.id))
}

/** The agents `project` shows, for its menus. */
export function useProjectAgents(project: Project | undefined): AgentInfo[] {
  const [roster, setRoster] = useState<AgentInfo[]>([])
  useEffect(() => {
    let cancelled = false
    void window.pomade.agents
      .roster()
      .then((r) => {
        if (!cancelled) setRoster(r)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])
  return useMemo(() => (project ? visibleAgentsFor(project, roster) : []), [project, roster])
}

/** The `New agent chat ▸` row. The flyout opens to the left when there is no room on the right. */
export function agentChatItem(opts: {
  label: string
  testId: string
  agents: AgentInfo[]
  onPick: (agent: AgentInfo) => void
  preserveFocus?: boolean
}): MenuItem {
  return {
    label: opts.label,
    testId: opts.testId,
    submenuTestId: 'menu-agent-submenu',
    preserveFocus: opts.preserveFocus,
    submenuEmpty: 'No agents available',
    submenuEmptyTestId: 'menu-agent-empty',
    submenu: opts.agents.map<MenuItem>((agent) => ({
      label: agent.name,
      testId: `menu-agent-${agent.id}`,
      trailing: !agent.resolved ? (
        <span className={styles.badge} title="Command not found — will report in the terminal">
          !
        </span>
      ) : undefined,
      onSelect: () => opts.onPick(agent)
    }))
  }
}

/** Start `agent` in `project` with the file at `path` (if any) as its first, submitted instruction, and
 *  `text` typed into its input for the Owner to edit and send. */
export function startAgentChat(project: Project, agent: AgentInfo, about: { path?: string; text?: string }): void {
  void useTerminalsStore.getState().startAgentWithContext(project, agent, {
    ...(about.path ? { instruction: `Read ${about.path}` } : {}),
    ...(about.text ? { typeText: about.text } : {})
  })
  useToastStore.getState().push(`Starting ${agent.name}…`)
}
