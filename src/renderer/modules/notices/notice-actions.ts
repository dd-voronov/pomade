// Pomade — E-032: what clicking a notice does. Each action is the Host API call it names, served by
// the same code the call uses (`serveDelegated`): `openFile` is `tabs.openFile`, `openTerminal` is
// `tabs.openTerminal`, `openAttached` is `tabs.openAttached`, `openApp` is the posting app's
// `tabs.openApp` (→ `openAppRoute`), `openPage` the posting app's own page — a keyed tab, a screen —
// checked against its manifest at the click (`openAppPage`); `revealInFinder`, which only Pomade's own notices carry, shows the
// file in Finder (`app.showItemInFolder`). A click that cannot run (the project or the app is gone) says
// why in a toast.

import type { AppCallOutcome, AppDelegatedCall } from '@shared/types'
import { openAppPage, serveDelegated } from '../apps/delegated-calls'
import { activeProjectRef, projectRefOf } from '../apps/project-ref'
import type { Notice } from './notice-model'

function callFor(notice: Notice): AppDelegatedCall | null {
  const action = notice.action
  if (!action || action.kind === 'revealInFinder' || action.kind === 'openPage') return null
  const project = action.projectId !== undefined ? { projectId: action.projectId } : {}
  switch (action.kind) {
    case 'openFile':
      return { method: 'tabs.openFile', params: { path: action.path, ...project } }
    case 'openTerminal': {
      const { cwd, command, title } = action
      return {
        method: 'tabs.openTerminal',
        params: { cwd, ...(command !== undefined ? { command } : {}), ...(title !== undefined ? { title } : {}), ...project },
        appId: notice.source
      }
    }
    case 'openAttached': {
      const { session, title } = action
      return { method: 'tabs.openAttached', params: { session, ...(title !== undefined ? { title } : {}), ...project } }
    }
    case 'openApp':
      return { method: 'tabs.openApp', params: { route: action.route ?? '', ...project }, appId: notice.source }
  }
}

/** Run the notice's click action; `{ ok: true }` when it has none. */
export async function runNoticeAction(notice: Notice): Promise<AppCallOutcome> {
  if (notice.action?.kind === 'revealInFinder') {
    await window.pomade.app.showItemInFolder(notice.action.path)
    return { ok: true, value: {} }
  }
  if (notice.action?.kind === 'openPage') {
    return openAppPage(notice.source, notice.action.page, projectRefOf(notice.projectId))
  }
  const call = callFor(notice)
  if (!call) return { ok: true, value: {} }
  return serveDelegated(call, activeProjectRef(), '')
}
