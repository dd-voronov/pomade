// Pomade — starting an agent the user picked: the + menu's items and a quick action (E-067) go through
// `launchAgent`. An agent whose command is not found gets the mapping dialog first and starts once the saved
// command works. `AgentMappingHost` draws that dialog, mounted once in App.

import { create } from 'zustand'

import type { AgentInfo, Project } from '@shared/types'
import { useTerminalsStore } from '../../stores/terminals-store'
import { AgentMappingDialog } from './AgentMappingDialog'

interface AgentLaunchState {
  /** The launch waiting for its agent's command. */
  mapping: { project: Project; agent: AgentInfo } | null
}

export const useAgentLaunchStore = create<AgentLaunchState>(() => ({ mapping: null }))

/** Start `agent` in `project`, or ask for its command. */
export async function launchAgent(project: Project, agent: AgentInfo): Promise<void> {
  if (agent.resolved) await useTerminalsStore.getState().startAgent(project, agent)
  else useAgentLaunchStore.setState({ mapping: { project, agent } })
}

export function AgentMappingHost(): React.JSX.Element | null {
  const mapping = useAgentLaunchStore((s) => s.mapping)
  if (!mapping) return null
  const close = (): void => useAgentLaunchStore.setState({ mapping: null })
  return (
    <AgentMappingDialog
      agent={mapping.agent}
      onClose={close}
      onSaved={(updated) => {
        close()
        if (updated.resolved) void useTerminalsStore.getState().startAgent(mapping.project, updated)
      }}
    />
  )
}
