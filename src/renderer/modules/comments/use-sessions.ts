// Pomade — T-387, T-388 (E-057): the session a document's comments go to, for the pane of any tab with comments:
// the picker's props, live, and the send to whatever is chosen. The choice is kept on the document's tab
// (`commentsTo`), so it lasts over a restart and ends with the tab.

import { useEffect, useMemo } from 'react'
import type { AgentTabInfo } from 'pomade-kit/protocol'

import type { ReviewSubject, SessionChoice } from '@shared/doc-comments'
import type { Id } from '@shared/types'
import { useAgentLiveStore } from '../../stores/agent-live-store'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { currentAgentTabs } from '../agents/agent-tabs'
import { sendComments } from './delivery-engine'
import { sendToNewSession, sendToResumedSession } from './delivery-start'
import { lastUsedAgent, tabChoice, targetOf } from './session-choice'
import type { SessionPickerProps } from './SessionPicker'
import { readSessionSources, sourcesOf, useSessionSources } from './session-sources'

/** Every agent tab, live. */
function useAgentTabs(): AgentTabInfo[] {
  const tabs = useTabsStore((s) => s.tabsByProject)
  const states = useAgentLiveStore((s) => s.states)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `currentAgentTabs` reads these two stores
  return useMemo(() => currentAgentTabs(), [tabs, states])
}

function choose(projectId: Id, tabId: Id, choice: SessionChoice): void {
  useTabsStore.getState().updateTab(projectId, tabId, { commentsTo: choice })
}

/** `open`: the Comments panel shows. */
export function useSessionChoice({ projectId, tabId, open }: { projectId: Id; tabId: Id; open: boolean }): {
  picker: SessionPickerProps
  /** Send the unsent comments of `subject` to the chosen session. */
  send: (subject: ReviewSubject) => void
} {
  const projects = useWorkspaceStore((s) => s.projects)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `projectById` reads `projects`
  const project = useMemo(() => useWorkspaceStore.getState().projectById(projectId), [projectId, projects])
  const all = useAgentTabs()
  // T-403 — a group's session (shown as the Workspace project's) is no session of this project.
  const tabs = useMemo(() => all.filter((t) => t.projectId === projectId && t.groupId === undefined), [all, projectId])
  const choice = useTabsStore((s) => {
    const tab = s.tabsByProject[projectId]?.find((t) => t.id === tabId)
    return ((tab?.kind === 'doc' || tab?.kind === 'browser') && tab.commentsTo) || null
  })
  const { agents, sessions } = useSessionSources((s) => sourcesOf(s.byProject, projectId))
  const agentId = useMemo(() => lastUsedAgent((agents ?? []).map((a) => a.id), tabs, sessions), [agents, tabs, sessions])
  const target = targetOf(choice, all, agentId)

  useEffect(() => {
    if (open && project) void readSessionSources(project)
  }, [open, project])

  // The session of a chosen tab is known only after its first prompt, and its title changes.
  useEffect(() => {
    if (choice?.kind !== 'session' || target.kind !== 'tab') return
    const now = tabChoice(target.tab, choice)
    if (JSON.stringify(now) !== JSON.stringify(choice)) choose(projectId, tabId, now)
  }, [choice, target, projectId, tabId])

  return {
    picker: {
      agents: agents ?? [],
      agentId: target.kind === 'new' ? target.agentId : agentId,
      tabs,
      allTabs: all,
      sessions,
      target,
      onPick: (c) => choose(projectId, tabId, c),
      onOpen: () => {
        if (project) void readSessionSources(project)
      }
    },
    send: (subject) => {
      if (!project) return
      const onTab = (tab: AgentTabInfo): void => choose(projectId, tabId, tabChoice(tab))
      if (target.kind === 'tab') {
        sendComments(subject, target.tab)
        onTab(target.tab)
      } else if (target.kind === 'session') sendToResumedSession(subject, project, target, onTab)
      else if (target.agentId !== null) sendToNewSession(subject, project, target.agentId, onTab)
    }
  }
}
