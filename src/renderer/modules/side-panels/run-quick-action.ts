// Pomade — E-067: what a click on a quick action does. `runQuickAction` is the one place that runs one; a
// kind is one case of `run`. It acts in the project the click was made in and leaves the side panel alone.
// What cannot be done is told in a toast, and then nothing has been opened. An action an app offers either
// opens the app's overlay or calls the app and is at work until it answers; what went wrong with it stays on
// the screen until the user has read it.

import { quickActionRoute } from 'pomade-kit/protocol'
import { create } from 'zustand'

import { isWebAddress, parseAddress } from '@shared/browser'
import type { FileStat, HostedApp, Project, QuickAction, QuickActionDoes } from '@shared/types'
import { useToastStore } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import { useAppsStore } from '../../stores/apps-store'
import { useTabsStore } from '../../stores/tabs-store'
import { useTerminalsStore } from '../../stores/terminals-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { openAppView } from '../apps/open-app'
import { useOverlayStore } from '../apps/overlay-store'
import { openBrowserTab } from '../browser/web-links'
import { launchAgent } from '../terminal/agent-launch'
import { offeredAction, projectFilePath } from './quick-action-view'

type AppAction = Extract<QuickActionDoes, { kind: 'app-action' }>

/** What is at a workspace-relative path; null when nothing is. */
const statOf = (path: string): Promise<FileStat | null> => window.pomade.fs.stat(path).catch(() => null)

/** An app that can be asked, or why it cannot. */
function appFor(appId: string): { app: HostedApp } | { problem: string } {
  const app = useAppsStore.getState().apps.find((a) => a.id === appId)
  if (!app) return { problem: `The app “${appId}” is not installed.` }
  if (app.disabled) return { problem: `${app.name} is disabled.` }
  if (app.unavailable) return { problem: `${app.name} is unavailable: ${app.unavailable}` }
  return { app }
}

/** Run `action` in `project`. Answers what stood in the way, in words for the user; null when it is done. */
async function run(name: string, does: Exclude<QuickActionDoes, AppAction>, project: Project): Promise<string | null> {
  switch (does.kind) {
    case 'terminal':
      await useTerminalsStore.getState().newTerminal(project)
      return null
    case 'command': {
      // A shell whose folder is gone opens in the workspace folder: no place to run this command in.
      const folder = project.rootPath
      if (folder !== '' && (await statOf(folder))?.isFile !== false) {
        return `The folder of ${project.name} is not there: “${folder}”. The command did not run.`
      }
      await useTerminalsStore.getState().newCommandTerminal(project.id, {
        cwd: folder,
        command: does.command.trim(),
        ...(name.trim() ? { title: name.trim() } : {})
      })
      return null
    }
    case 'agent': {
      const agent = (await window.pomade.agents.roster()).find((a) => a.id === does.agentId)
      if (!agent) return `There is no agent “${does.agentId}” any more.`
      await launchAgent(project, agent)
      return null
    }
    case 'file': {
      const path = projectFilePath(project.rootPath, does.path)
      if (path === null) return `“${does.path}” is not in the folder of ${project.name}.`
      const file = await statOf(path)
      if (!file?.isFile) return `There is no file “${does.path}” in ${project.name}.`
      useTabsStore.getState().openDocByPath(project.id, path, { symlink: file.isSymbolicLink })
      return null
    }
    case 'web': {
      const address = parseAddress(does.url)
      if (address?.kind !== 'url' || !isWebAddress(address.url)) return `“${does.url}” is not a web address.`
      openBrowserTab(project.id, { url: address.url })
      return null
    }
    case 'app-page': {
      const found = appFor(does.appId)
      if ('problem' in found) return found.problem
      const { app } = found
      if (does.view !== 'main' && !app.tabViews.some((v) => v.id === does.view)) {
        return `${app.name} has no page “${does.view}” any more.`
      }
      openAppView(project.id, app, does.view)
      return null
    }
  }
}

/** The actions at work, by id: an app was called and has not answered. Their buttons take no click. */
export const useActionsAtWork = create<{ ids: readonly string[] }>(() => ({ ids: [] }))

/** What a click on an app's action says; null when the overlay it opens says it all. */
type Said = { done: string } | { notYet: string } | { problem: string } | null

async function runAppAction(name: string, does: AppAction, projectId: string): Promise<Said> {
  const found = appFor(does.appId)
  if ('problem' in found) return found
  const { app } = found
  const action = offeredAction(app, does.action)
  if (!action) return { problem: `${app.name} no longer offers this action.` }
  if (action.detail && !does.detail) return { problem: `${name}: ${action.detail.title} is not chosen. Choose it in Settings.` }
  const detail = action.detail && does.detail?.value
  if (action.action === 'overlay') {
    useOverlayStore.getState().show(app.id, quickActionRoute(action.route, detail), {
      openedBy: { kind: 'quick-action', id: action.id },
      ...(action.height !== undefined ? { height: action.height } : {})
    })
    return null
  }
  const ended = await window.pomade.apps.runQuickAction(app.id, action.id, projectId, detail)
  if (ended.ok) return { done: ended.message ?? `${name.trim() || action.title} — done` }
  return ended.late ? { notYet: ended.message } : { problem: ended.message }
}

async function clickAppAction({ id, name }: QuickAction, does: AppAction, projectId: string): Promise<void> {
  if (useActionsAtWork.getState().ids.includes(id)) return
  useActionsAtWork.setState((s) => ({ ids: [...s.ids, id] }))
  const said = await runAppAction(name, does, projectId)
    .catch((err: unknown): Said => ({ problem: cleanIpcError(err) }))
    .finally(() => useActionsAtWork.setState((s) => ({ ids: s.ids.filter((i) => i !== id) })))
  if (!said) return
  // One toast an action: what it says now replaces what it said before.
  const tell = useToastStore.getState().push
  const tag = `quick-action-${id}`
  if ('done' in said) tell(said.done, 'info', { tag })
  else if ('notYet' in said) tell(said.notYet, 'info', { tag, stays: true })
  else tell(said.problem, 'error', { tag, stays: true })
}

/** A click on a quick action, in the project `projectId`. */
export async function runQuickAction(action: QuickAction, projectId: string): Promise<void> {
  const { name, does } = action
  if (does.kind === 'app-action') return clickAppAction(action, does, projectId)
  const project = useWorkspaceStore.getState().projectById(projectId)
  if (!project) return
  const tell = (message: string): void => useToastStore.getState().push(message, 'error')
  try {
    // The project's tabs load first, so a tab opened now is never replaced by them.
    await useTabsStore.getState().hydrateProject(projectId)
    const problem = await run(name, does, project)
    if (problem !== null) tell(problem)
  } catch (err) {
    tell(`${name}: ${cleanIpcError(err)}`)
  }
}
