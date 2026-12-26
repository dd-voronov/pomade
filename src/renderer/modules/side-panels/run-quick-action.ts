// Pomade — E-067: what a click on a quick action does. `runQuickAction` is the one place that runs one; a
// kind is one case of `run`. It acts in the project the click was made in and leaves the side panel alone.
// What cannot be done is told in a toast, and then nothing has been opened.

import { isWebAddress, parseAddress } from '@shared/browser'
import type { FileStat, Project, QuickAction } from '@shared/types'
import { useToastStore } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'
import { useAppsStore } from '../../stores/apps-store'
import { useTabsStore } from '../../stores/tabs-store'
import { useTerminalsStore } from '../../stores/terminals-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { openAppView } from '../apps/open-app'
import { openBrowserTab } from '../browser/web-links'
import { launchAgent } from '../terminal/agent-launch'
import { projectFilePath } from './quick-action-view'

/** What is at a workspace-relative path; null when nothing is. */
const statOf = (path: string): Promise<FileStat | null> => window.pomade.fs.stat(path).catch(() => null)

/** Run `action` in `project`. Answers what stood in the way, in words for the user; null when it is done. */
async function run({ name, does }: QuickAction, project: Project): Promise<string | null> {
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
      const app = useAppsStore.getState().apps.find((a) => a.id === does.appId)
      if (!app) return `The app “${does.appId}” is not installed.`
      if (app.disabled) return `${app.name} is disabled.`
      if (app.unavailable) return `${app.name} is unavailable: ${app.unavailable}`
      if (does.view !== 'main' && !app.tabViews.some((v) => v.id === does.view)) {
        return `${app.name} has no page “${does.view}” any more.`
      }
      openAppView(project.id, app, does.view)
      return null
    }
    case 'app-action':
      return null
  }
}

/** A click on a quick action, in the project `projectId`. */
export async function runQuickAction(action: QuickAction, projectId: string): Promise<void> {
  const project = useWorkspaceStore.getState().projectById(projectId)
  if (!project) return
  const tell = (message: string): void => useToastStore.getState().push(message, 'error')
  try {
    // The project's tabs load first, so a tab opened now is never replaced by them.
    await useTabsStore.getState().hydrateProject(projectId)
    const problem = await run(action, project)
    if (problem !== null) tell(problem)
  } catch (err) {
    tell(`${action.name}: ${cleanIpcError(err)}`)
  }
}
