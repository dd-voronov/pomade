// Pomade — T-421: the agents' pages as the window knows them now, by app and key: loaded when something
// first shows one, then kept in step by main's events. Also the mark of a tab whose agent asks for help.
//
// The mark is the tab's own red dot (`attention`), as a terminal tab's that needs you: on while the agent
// waits and the tab is not in front, off once control is taken or the agent takes its request back. A tab
// left while the agent still waits gets it again.

import { useEffect } from 'react'
import { create } from 'zustand'

import type { AgentPage, AgentPageRef } from '@shared/agent-pages'
import type { AgentPageTab } from '@shared/types'
import { useScreenStore } from '../../stores/screen-store'
import { isTabInFront } from '../../stores/tab-in-front'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { holderOf, pageTitleOf } from './page-words'

interface AgentPagesState {
  /** Absent: not asked yet. Null: no page yet. */
  pages: Readonly<Record<string, AgentPage | null>>
  /** The title each page had last: a stopped one has none of its own. */
  titles: Readonly<Record<string, string>>
  set: (ref: AgentPageRef, page: AgentPage | null) => void
}

const idOf = ({ appId, key }: AgentPageRef): string => JSON.stringify([appId, key])

export const useAgentPagesStore = create<AgentPagesState>((set) => ({
  pages: {},
  titles: {},
  set: (ref, page) =>
    set((s) => {
      const id = idOf(ref)
      const title = page?.browser.state === 'open' ? pageTitleOf(page) : null
      return {
        pages: { ...s.pages, [id]: page },
        titles: title === null || title === s.titles[id] ? s.titles : { ...s.titles, [id]: title }
      }
    })
}))

function load(ref: AgentPageRef): void {
  void window.pomade.agentPages.get(ref).then(
    (page) => {
      // An event that came meanwhile is the later word.
      if (useAgentPagesStore.getState().pages[idOf(ref)] === undefined) useAgentPagesStore.getState().set(ref, page)
    },
    () => undefined
  )
}

/** The page now; undefined while main has not answered, and without a name. */
export function useAgentPage(appId: string | undefined, key: string | undefined): AgentPage | null | undefined {
  const page = useAgentPagesStore((s) => (appId === undefined || key === undefined ? undefined : s.pages[idOf({ appId, key })]))
  const known = page !== undefined
  useEffect(() => {
    if (!known && appId !== undefined && key !== undefined) load({ appId, key })
  }, [appId, key, known])
  return page
}

/** What the strip calls the page's tab: the user's own name for it, else its page's title. */
export function useAgentPageTitle(tab: AgentPageTab): string {
  const page = useAgentPage(tab.appId, tab.key)
  const last = useAgentPagesStore((s) => s.titles[idOf(tab)])
  if (tab.renamed || page === undefined) return tab.title
  return pageTitleOf(page) ?? last ?? tab.title
}

const waits = (page: AgentPage | null | undefined): boolean => !!page && holderOf(page) === 'help'

const agentPageTabs = (): AgentPageTab[] =>
  Object.values(useTabsStore.getState().tabsByProject).flatMap((tabs) => tabs.filter((t): t is AgentPageTab => t.kind === 'agent-page'))

function markWaiting(): void {
  const { pages } = useAgentPagesStore.getState()
  for (const tab of agentPageTabs()) {
    if (tab.attention || !waits(pages[idOf(tab)]) || isTabInFront(tab.projectId, tab.id)) continue
    useTabsStore.getState().markUnread(tab.projectId, tab.id)
  }
}

/** Follow the pages and mark their tabs. Returns the stop function; mounted once, in `App`. */
export function startAgentPageMarks(): () => void {
  let queued = false
  // Once the whole move is done: a project and its tab come in front one after the other.
  const later = (): void => {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      markWaiting()
    })
  }
  const offs = [
    window.pomade.agentPages.onChanged(({ appId, key, page }) => {
      const ref = { appId, key }
      const waited = waits(useAgentPagesStore.getState().pages[idOf(ref)])
      useAgentPagesStore.getState().set(ref, page)
      if (waited && !waits(page)) {
        for (const tab of agentPageTabs()) {
          if (tab.appId === appId && tab.key === key) useTabsStore.getState().clearTabAttention(tab.projectId, tab.id)
        }
      }
      later()
    }),
    useScreenStore.subscribe(later),
    useWorkspaceStore.subscribe(later),
    useTabsStore.subscribe((s, prev) => {
      if (s.tabsByProject !== prev.tabsByProject || s.activeTabByProject !== prev.activeTabByProject) later()
    })
  ]
  return () => offs.forEach((off) => off())
}
