// Pomade — E-052: an app that is gone leaves no keeper running (docs/modules/core/app-backends.md
// "Removing an app"). After every registry change — and right after the first scan, which finds the
// keepers of apps removed while Pomade was closed — every keeper socket or keeper state folder in
// this Pomade's user data whose app the registry does not know is stopped for good: its sessions
// first, then the keeper process, its socket and its state (`app-teardown-core.ts#stopKeeper`).
// It runs once the app's backend is stopped (`app-backends.ts`, `app-launchd.ts`), which would
// otherwise start the keeper again. An app still known — a dev link removed while an installed
// copy remains — keeps its keeper.

import { app } from 'electron'

import { backendsSettled } from './app-backends'
import { loginItemsSettled } from './app-launchd'
import { appsScanned, knownAppIds, onAppsChanged } from './app-registry'
import { keeperAppIds, stopKeeper } from './app-teardown-core'

async function sweep(): Promise<void> {
  await Promise.all([loginItemsSettled(), backendsSettled()])
  const userData = app.getPath('userData')
  const known = new Set(knownAppIds())
  for (const appId of await keeperAppIds(userData)) {
    if (known.has(appId)) continue
    const stopped = await stopKeeper(userData, appId)
    if (stopped) console.log(`[keepers] stopped the keeper of ${appId} (pid ${stopped.pid ?? 'none'}, ${stopped.sessions} sessions) — the app is gone`)
  }
}

let queue: Promise<void> = Promise.resolve()
function scheduleSweep(): void {
  queue = queue.then(sweep).catch((err: unknown) => console.error('[keepers] sweep failed', err))
}

/** Follow the registry (after the backends' and login items' own listeners). */
export function registerAppKeepers(): void {
  onAppsChanged(scheduleSweep)
  void appsScanned().then(scheduleSweep)
}
