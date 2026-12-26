// Pomade — E-067: how the icon strip shows the user's quick actions: which are on it in a project, the icon
// of one without its own, and what its tooltip says. Pure; what a click does is `run-quick-action.ts`.

import type { HostedApp, HostedQuickAction, Id, QuickAction, QuickActionDoes } from '@shared/types'
import { isFinished } from '@shared/quick-actions'
import { shownIn } from './app-placement'

/** The action `id` that `app` offers; undefined once it no longer does, and while its manifest cannot be read. */
export function offeredAction(app: HostedApp | undefined, id: string): HostedQuickAction | undefined {
  return app?.quickActions.find((a) => a.id === id)
}

/** Whether an action of an app has a button: not when the app is disabled or not installed, when it no longer
 *  offers the action, or when the action's detail is not chosen. One of an app that cannot run now has, and
 *  its click says why. */
function appCanBeAsked(does: Extract<QuickActionDoes, { appId: string }>, apps: readonly HostedApp[]): boolean {
  const app = apps.find((a) => a.id === does.appId)
  if (!app || app.disabled) return false
  if (does.kind === 'app-page' || app.unavailable !== null) return true
  const action = offeredAction(app, does.action)
  return action !== undefined && (action.detail === undefined || does.detail !== undefined)
}

/** The quick actions on the strip in a project (`groupIds`: its groups, the nearest first), in the stored
 *  order: the finished ones shown there, of apps that can be asked (`appCanBeAsked`). */
export function stripActions(
  actions: readonly QuickAction[],
  apps: readonly HostedApp[],
  projectId: Id,
  groupIds: readonly Id[]
): QuickAction[] {
  return actions.filter(
    ({ does, shown }) =>
      isFinished(does) && (!('appId' in does) || appCanBeAsked(does, apps)) && shownIn(shown, projectId, groupIds)
  )
}

/** The library icon of each kind; an app's kinds show the app's icon. */
const KIND_ICONS: Partial<Record<QuickActionDoes['kind'], string>> = {
  terminal: 'lib:action-terminal',
  command: 'lib:action-play',
  agent: 'lib:action-agent',
  file: 'lib:action-file',
  web: 'lib:action-web'
}

export function kindIcon(kind: QuickActionDoes['kind']): string | undefined {
  return KIND_ICONS[kind]
}

/** What an action does, in words: its kind, then its details. `agentNames`: the roster's names by id. */
export function actionWords(
  does: QuickActionDoes,
  apps: readonly HostedApp[],
  agentNames: Readonly<Record<string, string>> = {}
): string[] {
  switch (does.kind) {
    case 'terminal':
      return ['New terminal']
    case 'command':
      return ['Run a command', does.command]
    case 'agent':
      return ['Start an agent', agentNames[does.agentId] ?? does.agentId]
    case 'file':
      return ['Open a file', does.path]
    case 'web':
      return ['Open a web page', does.url]
    case 'app-page': {
      const app = apps.find((a) => a.id === does.appId)
      const view = does.view === 'main' ? undefined : app?.tabViews.find((v) => v.id === does.view)
      return ['Open an app page', app?.name ?? does.appId, ...(view ? [view.title] : [])]
    }
    case 'app-action': {
      const app = apps.find((a) => a.id === does.appId)
      const action = offeredAction(app, does.action)
      return [
        app?.name ?? does.appId,
        ...(action ? [action.title] : []),
        ...(action?.detail && does.detail ? [does.detail.label] : [])
      ]
    }
  }
}

/** The tooltip: the name, then of the words what the name does not say already. An action without a name is
 *  named by its words. */
export function actionLines(name: string, words: readonly string[]): string[] {
  const said = name.trim().toLowerCase()
  const rest = words.filter((w) => w.trim().toLowerCase() !== said).join(' · ')
  return [name.trim(), rest].filter((line) => line !== '')
}

/** The workspace-relative path of `path`, which is relative to the project's folder `rootPath`; null when it
 *  leads out of that folder or names none in it. */
export function projectFilePath(rootPath: string, path: string): string | null {
  const parts: string[] = []
  for (const part of path.trim().split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  if (parts.length === 0) return null
  return [...(rootPath ? [rootPath] : []), ...parts].join('/')
}
