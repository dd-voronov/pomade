// Pomade — E-067: how the icon strip shows the user's quick actions: which are on it in a project, the icon
// of one without its own, and what its tooltip says. Pure; what a click does is `run-quick-action.ts`.

import type { HostedApp, Id, QuickAction, QuickActionDoes } from '@shared/types'
import { isFinished } from '@shared/quick-actions'
import { shownIn } from './app-placement'

/** The quick actions on the strip in a project (`groupIds`: its groups, the nearest first), in the stored
 *  order: the finished ones shown there. One of an app that is disabled or not installed is left out; one of
 *  an app that cannot run now stays, and its click says why. */
export function stripActions(
  actions: readonly QuickAction[],
  apps: readonly HostedApp[],
  projectId: Id,
  groupIds: readonly Id[]
): QuickAction[] {
  return actions.filter(({ does, shown }) => {
    if (does.kind === 'app-action' || !isFinished(does)) return false
    if (does.kind === 'app-page' && !apps.some((a) => a.id === does.appId && !a.disabled)) return false
    return shownIn(shown, projectId, groupIds)
  })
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
    case 'app-action':
      return [apps.find((a) => a.id === does.appId)?.name ?? does.appId]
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
