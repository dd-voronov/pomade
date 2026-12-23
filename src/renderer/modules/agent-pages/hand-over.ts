// Pomade — T-420: a page an agent works on comes to the user from its app's card (`browsers.take`,
// `browsers.useSignIn`, docs/HOST-API.md §4 `browsers`). The page shows first — beside the main popup when
// a screen calls, as the main popup when none is open, else as a tab — and then changes hands. A browser
// that is not the one the card spoke of opens nothing. The caller has checked that the frame is shown.

import { openPopups, popupKey, type BrowserHandle } from 'pomade-kit/protocol'

import type { AppCallOutcome, AppDelegatedCall } from '@shared/types'
import { popupsModelOf, usePopupsStore } from '../../stores/popups-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { WORKSPACE_PROJECT_ID } from '@shared/types'
import { openAgentPageTab } from './agent-page-tabs'

type HandOver = Extract<AppDelegatedCall, { method: 'browsers.take' | 'browsers.useSignIn' }>

const same = (a: BrowserHandle, b: BrowserHandle): boolean => a.session === b.session && a.generation === b.generation

function showPopup(screenId: string, key: string): void {
  const item = { kind: 'browser', key } as const
  const model = popupsModelOf(screenId)
  const isMain = model.main === null || popupKey(model.main) === popupKey(item)
  const next = openPopups(model, isMain ? { main: item } : { beside: item })
  if (next.ok) usePopupsStore.getState().set(screenId, next.model)
}

export async function serveHandOver(call: HandOver, screenId: string | undefined): Promise<AppCallOutcome> {
  const { key, handle } = call.params
  const ref = { appId: call.appId, key }
  const page = await window.pomade.agentPages.get(ref)
  if (page?.browser.state === 'open' && same(page.browser.handle, handle)) {
    if (screenId !== undefined) showPopup(screenId, key)
    else {
      const known = useWorkspaceStore.getState().projects.some((p) => p.id === page.projectId)
      await openAgentPageTab({ ...ref, title: page.title, projectId: known ? page.projectId : WORKSPACE_PROJECT_ID }, 'front')
    }
  }
  if (call.method === 'browsers.useSignIn') {
    return { ok: true, value: await window.pomade.agentPages.useSignIn(ref, handle, call.params.site) }
  }
  const taken = await window.pomade.agentPages.take(ref, handle)
  return { ok: true, value: taken.taken ? { taken: true } : { taken: false, reason: taken.reason } }
}
