// Pomade — T-420: the way in to the pages apps' agents work on (`service.ts`). The service loads on its
// first use — an app's call or a view — and the engine only with the first page; until then this file is
// all there is, so an app that opens no pages costs nothing. Only a sign-in the user did not keep, left by a
// quit or a crash, loads them by itself, a moment after the start: it is cleared then. It also tells the service what happens around
// it: an app's backend comes or goes, an app is removed, another workspace opens, Pomade quits.

import { app } from 'electron'

import type { AgentPage, AgentPageRef } from '@shared/agent-pages'
import { EV } from '@shared/ipc-api'
import { readRemovals } from '../app-install-core'
import { appManifest, appsScanned, backendManifest, enabledAppIds, knownAppIds, onAppsChanged } from '../app-registry'
import { removedApps } from '../app-scope-folders-core'
import { configStore, onWorkspaceTeardown, pomadeStartId } from '../config-store'
import { publishPlatformEventTo } from '../event-bus'
import { onBackendSession, socketSessionsOf } from '../host-socket'
import { safeBroadcast } from '../windows'
import type { AgentPages } from './service'
import { signOutsLeft } from './sign-outs'

/** Pomade's window opens first. */
const SIGN_OUT_MS = 5_000

let service: AgentPages | null = null
let loading: Promise<AgentPages> | null = null
let quitting = false

async function load(): Promise<AgentPages> {
  const [{ AgentPages: Service }, { pagesStore }] = await Promise.all([import('./service'), import('./store')])
  service = new Service({
    session: pomadeStartId(),
    store: pagesStore(app.getPath('userData')),
    loadRules: async (hooks) => (await import('./rules')).startRules(hooks, () => configStore.getRoot()),
    root: () => configStore.getRoot(),
    commandOf: (appId) => backendManifest(appId)?.browsers?.command ?? null,
    publish: publishPlatformEventTo,
    onView: (ref: AgentPageRef, page: AgentPage | null) => safeBroadcast(EV.agentPageChanged, { ...ref, page })
  })
  if (quitting) service.closeAll()
  return service
}

/** The one owner of every agent's page, loaded on first use. */
export function agentPages(): Promise<AgentPages> {
  loading ??= load().catch((err: unknown) => {
    loading = null
    throw err
  })
  return loading
}

/** Whether the app has no pages any more: it is gone or disabled, or its manifest does not ask for them. One that is
 *  only broken for a moment, as in an update, keeps them for as long as its backend may stay away. */
function mayHaveNone(appId: string): boolean {
  if (!enabledAppIds().includes(appId)) return true
  const manifest = appManifest(appId)
  return manifest !== null && manifest.browsers === null
}

/** Apps the user removed leave nothing behind, also when they were removed while no page was open. */
async function sweepRemoved(): Promise<void> {
  const userData = app.getPath('userData')
  await appsScanned()
  const gone = removedApps(await readRemovals(userData), knownAppIds())
  if (gone.size === 0) return
  const store = service ? null : (await import('./store')).pagesStore(userData)
  for (const appId of gone) {
    if (service) service.removeApp(appId)
    else store?.removeApp(appId)
  }
}

export function registerAgentPages(): void {
  onBackendSession((appId) => {
    if (!quitting) service?.backend(appId, socketSessionsOf(appId).some((s) => s.role === 'backend'))
  })
  onAppsChanged(() => {
    service?.appsChanged(mayHaveNone)
    void sweepRemoved().catch((err: unknown) => console.error('[agent-pages] sweep failed', err))
  })
  onWorkspaceTeardown(() => service?.closeWorkspace())
  if (!signOutsLeft(app.getPath('userData'))) return
  setTimeout(() => {
    if (quitting) return
    agentPages()
      .then((pages) => pages.signOutUnkept())
      .catch((err: unknown) => console.error('[agent-pages] could not clear a sign-in', err))
  }, SIGN_OUT_MS)
}

/** Pomade quits: every page closes now, before the windows do. Nothing waits for it. */
export function closeAgentPages(): void {
  quitting = true
  try {
    service?.closeAll()
  } catch (err) {
    console.error('[agent-pages] could not close every page', err)
  }
}
