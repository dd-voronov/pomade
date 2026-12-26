// Pomade — T-432: disabling an app (docs/HOST-API.md §2 "Disabling an app"). The mark is
// kept per Mac in `<userData>/app-disabled.json` (`app-install-core.ts`); the registry reads it and
// everything that runs or shows an app follows the registry, so nothing here stops or starts anything.

import { app, type IpcMain } from 'electron'

import { CH } from '@shared/ipc-api'
import { markDisabled } from './app-install-core'
import { keepersSettled } from './app-keepers'
import { isDisabled, knownAppIds, refreshApps } from './app-registry'
import { defineHandler } from './ipc'

/** Changes run one at a time: each reads the file as the last left it. */
let queue: Promise<unknown> = Promise.resolve()

/** Disable or enable `appId`; resolves once the registry follows. */
export function setDisabled(appId: string, disabled: boolean): Promise<void> {
  const run = queue.then(async () => {
    if (!knownAppIds().includes(appId)) throw new Error(`The app "${appId}" is not installed or linked`)
    // An app starts again only once all it ran is gone: a keeper still being stopped would take the new
    // backend's sessions and socket with it.
    if (!disabled) await keepersSettled()
    await markDisabled(app.getPath('userData'), appId, disabled)
    await refreshApps()
    if (knownAppIds().includes(appId) && isDisabled(appId) !== disabled) {
      throw new Error('The change is saved, but Pomade cannot read its apps right now; it follows as soon as it can')
    }
  })
  queue = run.catch(() => undefined)
  return run
}

export function registerAppDisabling(ipc: IpcMain): void {
  defineHandler(ipc, CH.apps.setDisabled, (_e, appId, disabled) => {
    if (typeof appId !== 'string' || typeof disabled !== 'boolean') throw new Error('setDisabled takes an app id and true or false')
    return setDisabled(appId, disabled)
  })
}
