// Pomade — T-420: the tabs of the pages apps' agents work on: one per app and key, in the page's project.
// They follow the page: its title, until the user renames the tab; and they go, with the page's popups,
// once the app closed its key.

import { nanoid } from 'nanoid'
import { dropPopupItem } from 'pomade-kit/protocol'

import type { AgentPageChanged } from '@shared/agent-pages'
import type { AgentPageTab, Id, Tab } from '@shared/types'
import { usePopupsStore } from '../../stores/popups-store'
import { useScreenStore } from '../../stores/screen-store'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { openTabInBackground } from '../agents/background-start'

interface PageRef {
  appId: string
  key: string
}

const isTabOf =
  ({ appId, key }: PageRef) =>
  (t: Tab): t is AgentPageTab =>
    t.kind === 'agent-page' && t.appId === appId && t.key === key

/** Open or focus the page's tab in its project; `background` brings nothing in front. */
export async function openAgentPageTab(
  { appId, key, title, projectId }: PageRef & { title: string; projectId: Id },
  bring: 'front' | 'background'
): Promise<void> {
  await useTabsStore.getState().hydrateProject(projectId)
  const tabs = useTabsStore.getState()
  const open = tabs.tabsFor(projectId).find(isTabOf({ appId, key }))
  if (open) {
    if (!open.renamed && open.title !== title) tabs.updateTab(projectId, open.id, { title })
    if (bring === 'front') tabs.setActive(projectId, open.id)
  } else {
    const tab: AgentPageTab = { id: nanoid(), projectId, kind: 'agent-page', appId, key, title }
    if (bring === 'front') tabs.openTab(tab)
    else openTabInBackground(tab)
  }
  if (bring === 'front') useWorkspaceStore.getState().setActiveProject(projectId)
}

function follow({ appId, key, page }: AgentPageChanged): void {
  const tabs = useTabsStore.getState()
  for (const [projectId, open] of Object.entries(tabs.tabsByProject)) {
    for (const tab of open.filter(isTabOf({ appId, key }))) {
      if (!page) tabs.closeTab(projectId, tab.id)
      else if (!tab.renamed && tab.title !== page.title) tabs.updateTab(projectId, tab.id, { title: page.title })
    }
  }
  if (page) return
  const { models, set } = usePopupsStore.getState()
  for (const { id, appId: owner } of useScreenStore.getState().frames) {
    if (owner === appId && models[id]) set(id, dropPopupItem(models[id], { kind: 'browser', key }))
  }
}

/** Keep the tabs and popups of agents' pages in step with the pages. */
export function followAgentPages(): () => void {
  return window.pomade.agentPages.onChanged(follow)
}
