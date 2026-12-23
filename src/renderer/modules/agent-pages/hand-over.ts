// Pomade — T-420: a page an agent works on comes to the user from its app's card (`browsers.take`,
// `browsers.useSignIn`, docs/HOST-API.md §4 `browsers`). The page shows first — beside the main popup when
// a screen calls, as the main popup when none is open, else as a tab — and then changes hands; with a kept
// sign-in it shows once that is used. A browser that is not the one the card spoke of opens nothing. The caller has checked that the frame is shown.

import { openPopups, popupKey, type BrowserHandle } from 'pomade-kit/protocol'

import type { AgentPage } from '@shared/agent-pages'
import { WORKSPACE_PROJECT_ID, type AppCallOutcome, type AppDelegatedCall } from '@shared/types'
import { popupsModelOf, usePopupsStore } from '../../stores/popups-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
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

async function show(page: AgentPage, screenId: string | undefined): Promise<void> {
  const { appId, key, title, projectId } = page
  if (screenId !== undefined) return showPopup(screenId, key)
  const known = useWorkspaceStore.getState().projects.some((p) => p.id === projectId)
  await openAgentPageTab({ appId, key, title, projectId: known ? projectId : WORKSPACE_PROJECT_ID }, 'front')
}

export async function serveHandOver(call: HandOver, screenId: string | undefined): Promise<AppCallOutcome> {
  const { agentPages } = window.pomade
  const { key, handle } = call.params
  const ref = { appId: call.appId, key }
  const page = await agentPages.get(ref)
  if (call.method === 'browsers.useSignIn') {
    const used = await agentPages.useSignIn(ref, handle, call.params.site)
    if (used.used && page) await show(page, screenId)
    return { ok: true, value: used }
  }
  // Shown while the agent's running step still ends, so the press has an effect at once.
  if (page?.browser.state === 'open' && same(page.browser.handle, handle)) await show(page, screenId)
  const taken = await agentPages.take(ref, handle)
  return { ok: true, value: taken.taken ? { taken: true } : { taken: false, reason: taken.reason } }
}
