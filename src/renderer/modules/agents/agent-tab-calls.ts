// Pomade — E-033: the `agentTabs.*` Host API calls (docs/HOST-API.md §4 `agentTabs`), served
// against the stores once main has gated the capability and checked the params (and a launch or
// resume folder on disk).
//
//   agentTabs.list     — every agent tab, or one project's (`agent-tabs.ts`)
//   agentTabs.setTitle — an app's title (`appTitled`), or `null`: the session is unnamed — the
//                        default title (the agent's name) with the unnamed mark
//   agentTabs.focus    — the tab's project becomes active, the tab its active tab
//   agentTabs.launch   — a roster agent in a new tab: its mode's args, a model, a folder, a first prompt
//   agentTabs.resume   — the session in a new tab; a live tab already bound to it, or one of an earlier
//                        run waiting to come back on it, is focused instead (two CLIs on one transcript
//                        would interleave it) — `resumeAgentSession`,
//                        which the Git panel's session link (E-043) uses too
//
// T-385 — a launch or a resume with `background: true` brings nothing to the front: not the project,
// not the tab, not a tab already bound to the session (`background-start.ts`).
// S-071 — a resume of a session that a tab of an earlier run holds while it waits to come back brings
// that tab back (`reviveSessionTab`), in front unless `background`: never a second tab on the session.
//   agentTabs.sendText — a text to the running agent as one message (`agent-tab-send.ts`)
//   agentTabs.close    — end the agent of a tab the caller opened and close the tab (`agent-tab-close.ts`)
//   agentTabs.interrupt — end the current turn of the agent of a tab the caller opened (`agent-tab-interrupt.ts`)
//
// T-397 — an app's launch or resume starts only an agent its project offers (`Project.visibleAgents`,
// which `project.setAgents` writes; the Workspace project offers every agent): another is
// `capability-denied` (`agentStartRefusal`). The Owner's own starts are not checked: the "+" menu, the
// Git panel's session link and a comment delivery pass no app, and the roster app's Roster and
// Sessions view start what the Owner picks.
//
// T-403 — `groupId` on a launch or resume starts a group's session (`@shared/group-sessions`): its tab is
// kept under the group's own key, in no project's strip, and never comes to the front. Its folder is the
// app's choice (default the workspace root) and every agent may run there: no project's list applies.

import { agentStartRefusal, groupSessionProblem, type ProjectRef } from 'pomade-kit/protocol'

import { groupOfTabsKey, groupTabsKey } from '@shared/group-sessions'

import {
  WORKSPACE_PROJECT_ID,
  type AgentInfo,
  type AppCallOutcome,
  type AppDelegatedCall,
  type Id,
  type Project,
  type TerminalTab
} from '@shared/types'
import { useTabsStore } from '../../stores/tabs-store'
import { reviveSessionTab, useTerminalsStore } from '../../stores/terminals-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { closeAgentTabForApp } from './agent-tab-close'
import { interruptAgentTabForApp } from './agent-tab-interrupt'
import { sendTextToAgent } from './agent-tab-send'
import { takeBackgroundPlace } from './background-start'
import { commandNamesModel } from '../terminal/agent-commands'
import { currentAgentTabs } from './agent-tabs'

type AgentTabsCall = Extract<AppDelegatedCall, { method: `agentTabs.${string}` }>

function error(code: 'not-found' | 'invalid-params', message: string): AppCallOutcome {
  return { ok: false, error: { code, message } }
}

/** The project a call targets (default `home`, the calling surface's project), the Workspace project included. */
function targetProject(projectId: string | undefined, home: ProjectRef): Project | null {
  return useWorkspaceStore.getState().projectById(projectId ?? home.id) ?? null
}

/** Where a launch or resume with `groupId` starts: the group's session home, as a project whose id is the
 *  group's tabs key, at the workspace root and offering every agent; or the refusal. */
function groupHome(groupId: string): { ok: true; project: Project } | { ok: false; outcome: AppCallOutcome } {
  const groups = useWorkspaceStore.getState().groups
  const problem = groupSessionProblem(groupId, (id) => {
    const g = groups.find((x) => x.id === id)
    return g === undefined ? undefined : (g.parentId ?? null)
  })
  if (problem) return { ok: false, outcome: error(problem.code, problem.message) }
  const group = groups.find((g) => g.id === groupId)
  return { ok: true, project: { id: groupTabsKey(groupId), name: group?.name ?? groupId, rootPath: '', visibleAgents: ['*'], order: 0 } }
}

/** An agent tab anywhere in the workspace, with its project. */
function findAgentTab(tabId: Id): { projectId: Id; tab: TerminalTab } | null {
  for (const [projectId, tabs] of Object.entries(useTabsStore.getState().tabsByProject)) {
    const tab = tabs.find((t) => t.id === tabId)
    if (tab) return tab.kind === 'agent' ? { projectId, tab } : null
  }
  return null
}

/** Load `projectId`'s tabs, so a tab opened now is never replaced by hydration, and show the project
 *  — unless `stayPut`: the project in front stays in front. */
async function showProject(projectId: Id, stayPut = false): Promise<void> {
  await useTabsStore.getState().hydrateProject(projectId)
  if (!stayPut) useWorkspaceStore.getState().setActiveProject(projectId)
}

/** An app's start of an agent its project does not offer: the refusal; else null. */
function notOffered(project: Project, agentId: string, startedByApp: string | undefined): AppCallOutcome | null {
  if (startedByApp === undefined) return null
  const refused = agentStartRefusal({ appId: startedByApp, projectName: project.name, visibleAgents: project.visibleAgents, agentId })
  return refused ? { ok: false, error: refused } : null
}

async function rosterAgent(agentId: string): Promise<AgentInfo | undefined> {
  return (await window.pomade.agents.roster()).find((a) => a.id === agentId)
}

/** A launch or resume folder: the call's, else the project's (workspace-relative). */
function folderOf(cwd: string | undefined, project: Project): string {
  return cwd ?? project.rootPath
}

/** The live tab bound to `agentId`'s session `sessionId`, if one is. */
function boundTab(agentId: string, sessionId: string): { tabId: Id; projectId: Id; groupId?: string } | undefined {
  return currentAgentTabs().find((t) => t.agentId === agentId && t.sessionId === sessionId && t.state !== 'exited')
}

/** A resume's answer with a tab that already holds the session: focused unless `background`. A group's
 *  session is in no strip: it is returned as it runs, never shown. `projectId`: a project's id, or the
 *  tabs key a tab is kept under (a group's, for a group's session). */
async function returnTab(tab: { tabId: Id; projectId: Id; groupId?: string }, background: boolean | undefined): Promise<AppCallOutcome> {
  if (!background && tab.groupId === undefined && groupOfTabsKey(tab.projectId) === null) {
    await showProject(tab.projectId)
    useTabsStore.getState().setActive(tab.projectId, tab.tabId)
  }
  return { ok: true, value: { tabId: tab.tabId } }
}

/** Resume an agent's session in a new tab of `project` — or focus the live tab already bound to
 *  it, as it runs. `cwd`: where the session ran (workspace-relative or absolute); default the
 *  project's folder. The agent must be in the roster and the session in its store for that folder.
 *  `mode` (T-395): one of the agent's modes, whose args go with the resume command; default none.
 *  `model` and `effort` (T-395): as for a launch, on the resume command; default the agent's own.
 *  A tab of an earlier run that the call brings back keeps its own unless the call names them.
 *  A tab of an earlier run that holds the session and waits to come back is brought back and focused
 *  instead of a new one. `background`: a tab opens, or is found, without coming to the front. `crewmate` (T-404): the tab it
 *  opens is a crewmate, as for a launch; a tab it returns or brings back keeps its own mark. `startedByApp`:
 *  the calling app, which may resume only an agent the project offers — a live tab bound to the session too. */
export async function resumeAgentSession(
  project: Project,
  {
    agentId,
    sessionId,
    cwd,
    mode,
    model,
    effort,
    background,
    crewmate
  }: { agentId: string; sessionId: string; cwd?: string; mode?: string; model?: string; effort?: string; background?: boolean; crewmate?: boolean },
  stayPut = false,
  startedByApp?: string
): Promise<AppCallOutcome> {
  // Before the first await: a row of background tabs stands in the order its calls arrived.
  const place = background ? takeBackgroundPlace() : undefined
  const agent = await rosterAgent(agentId)
  if (!agent) return error('not-found', `No agent ${JSON.stringify(agentId)} in the roster`)
  const refused = notOffered(project, agentId, startedByApp)
  if (refused) return refused
  if (mode !== undefined && !agent.modes.some((m) => m.id === mode)) {
    return error('invalid-params', `Agent ${JSON.stringify(agentId)} has no mode ${JSON.stringify(mode)}`)
  }
  if (model !== undefined && commandNamesModel(agent)) {
    return error('invalid-params', `The command of ${JSON.stringify(agentId)} (${agent.command}) names its own model; Codex takes one model flag`)
  }
  const bound = boundTab(agentId, sessionId)
  if (bound) return returnTab(bound, background)
  const folder = folderOf(cwd, project)
  const root = useWorkspaceStore.getState().root ?? ''
  const probe = await window.pomade.fs.probePath(folder === '' ? root : folder, root)
  const exists = probe !== null && (await window.pomade.agents.validateSession(agentId, probe.abs, sessionId))
  if (!exists) return error('not-found', `No session ${JSON.stringify(sessionId)} of ${JSON.stringify(agentId)} in ${JSON.stringify(folder)}`)
  // Looked up again with no await before `reviveSessionTab` looks: a tab of an earlier run that its
  // project's revive brought back during the checks above is bound by now; one still coming back is
  // `reviveSessionTab`'s to wait for.
  const boundNow = boundTab(agentId, sessionId)
  if (boundNow) return returnTab(boundNow, background)
  const choice = { ...(mode !== undefined ? { mode } : {}), ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }
  const revived = await reviveSessionTab(agentId, sessionId, choice)
  if (revived !== null) return returnTab(revived, background)
  await showProject(project.id, stayPut || background)
  const tabId = await useTerminalsStore.getState().startAgent(project, agent, sessionId, {
    cwd: folder,
    background,
    ...choice,
    ...(place !== undefined ? { place } : {}),
    ...(startedByApp !== undefined ? { startedByApp } : {}),
    ...(crewmate ? { crewmate } : {})
  })
  return { ok: true, value: { tabId } }
}

/** Start a new session of an agent in a new tab of `project`; `cwd` and `background` as in
 *  `resumeAgentSession`. The agent must be in the roster and its command found; `startedByApp`, the
 *  calling app, may launch only an agent the project offers. `crewmate` (T-404): the tab does not add
 *  to its project's unread count. */
export async function launchAgentTab(
  project: Project,
  {
    agentId,
    mode,
    model,
    effort,
    prompt,
    cwd,
    background,
    crewmate
  }: {
    agentId: string
    mode?: string
    model?: string
    effort?: string
    prompt?: string
    cwd?: string
    background?: boolean
    crewmate?: boolean
  },
  stayPut = false,
  startedByApp?: string
): Promise<AppCallOutcome> {
  // Before the first await: a row of background tabs stands in the order its calls arrived.
  const place = background ? takeBackgroundPlace() : undefined
  const agent = await rosterAgent(agentId)
  if (!agent) return error('not-found', `No agent ${JSON.stringify(agentId)} in the roster`)
  const refused = notOffered(project, agentId, startedByApp)
  if (refused) return refused
  if (mode !== undefined && !agent.modes.some((m) => m.id === mode)) {
    return error('invalid-params', `Agent ${JSON.stringify(agentId)} has no mode ${JSON.stringify(mode)}`)
  }
  if (model !== undefined && commandNamesModel(agent)) {
    return error('invalid-params', `The command of ${JSON.stringify(agentId)} (${agent.command}) names its own model; Codex takes one model flag`)
  }
  if (!agent.resolved) return error('not-found', `The command of ${JSON.stringify(agentId)} (${agent.command}) is not found`)
  await showProject(project.id, stayPut || background)
  const tabId = await useTerminalsStore.getState().startAgent(project, agent, undefined, {
    cwd: folderOf(cwd, project),
    background,
    ...(place !== undefined ? { place } : {}),
    ...(mode !== undefined ? { mode } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
    ...(startedByApp !== undefined ? { startedByApp } : {}),
    ...(crewmate ? { crewmate } : {})
  })
  return { ok: true, value: { tabId } }
}

export async function serveAgentTabs(
  call: AgentTabsCall,
  home: ProjectRef,
  /** The call came from a tab frame and names no project: a new tab opens in `home` without
   *  bringing it forward. */
  stayPut: boolean
): Promise<AppCallOutcome> {
  switch (call.method) {
    case 'agentTabs.list': {
      const { projectId } = call.params
      if (projectId !== undefined && projectId !== WORKSPACE_PROJECT_ID && !targetProject(projectId, home)) {
        return error('not-found', `No project ${JSON.stringify(projectId)}`)
      }
      const tabs = currentAgentTabs().filter((t) => projectId === undefined || t.projectId === projectId)
      return { ok: true, value: { tabs } }
    }
    case 'agentTabs.setTitle': {
      const found = findAgentTab(call.params.tabId)
      if (!found) return error('not-found', `No agent tab ${JSON.stringify(call.params.tabId)}`)
      const { projectId, tab } = found
      const { title } = call.params
      if (title === null) {
        const agent = await rosterAgent(tab.agentId ?? '')
        useTabsStore.getState().updateTab(projectId, tab.id, {
          title: agent?.name ?? tab.agentId ?? tab.title,
          unnamed: true,
          appTitled: undefined,
          renamed: undefined
        })
      } else {
        useTabsStore.getState().updateTab(projectId, tab.id, { title, appTitled: true, unnamed: undefined, renamed: undefined })
      }
      return { ok: true, value: {} }
    }
    case 'agentTabs.focus': {
      const found = findAgentTab(call.params.tabId)
      if (!found) return error('not-found', `No agent tab ${JSON.stringify(call.params.tabId)}`)
      if (groupOfTabsKey(found.projectId) !== null) {
        return error('invalid-params', `Agent tab ${JSON.stringify(call.params.tabId)} is a group's session: it is in no tab strip`)
      }
      await showProject(found.projectId)
      useTabsStore.getState().setActive(found.projectId, found.tab.id)
      return { ok: true, value: {} }
    }
    case 'agentTabs.launch': {
      const { groupId, ...params } = call.params
      if (groupId !== undefined) {
        const group = groupHome(groupId)
        if (!group.ok) return group.outcome
        return launchAgentTab(group.project, { ...params, background: true }, true, call.appId)
      }
      const project = targetProject(params.projectId, home)
      if (!project) return error('not-found', `No project ${JSON.stringify(params.projectId)}`)
      return launchAgentTab(project, params, stayPut, call.appId)
    }
    case 'agentTabs.resume': {
      const { groupId, ...params } = call.params
      if (groupId !== undefined) {
        const group = groupHome(groupId)
        if (!group.ok) return group.outcome
        return resumeAgentSession(group.project, { ...params, background: true }, true, call.appId)
      }
      const project = targetProject(params.projectId, home)
      if (!project) return error('not-found', `No project ${JSON.stringify(params.projectId)}`)
      return resumeAgentSession(project, params, stayPut, call.appId)
    }
    case 'agentTabs.sendText':
      return sendTextToAgent(call.params)
    case 'agentTabs.close':
      return closeAgentTabForApp(call.params, call.appId)
    case 'agentTabs.interrupt':
      return interruptAgentTabForApp(call.params, call.appId)
  }
}
