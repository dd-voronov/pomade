// Pomade — T-387 (E-057): the project's agent tabs as the session picker takes them, live.

import { useMemo } from 'react'
import type { AgentTabInfo } from 'pomade-kit/protocol'

import type { Id } from '@shared/types'
import { useAgentLiveStore } from '../../stores/agent-live-store'
import { useTabsStore } from '../../stores/tabs-store'
import { currentAgentTabs } from '../agents/agent-tabs'

export function useProjectSessions(projectId: Id): AgentTabInfo[] {
  const tabs = useTabsStore((s) => s.tabsByProject[projectId])
  const states = useAgentLiveStore((s) => s.states)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `currentAgentTabs` reads these two stores
  return useMemo(() => currentAgentTabs().filter((t) => t.projectId === projectId), [projectId, tabs, states])
}
