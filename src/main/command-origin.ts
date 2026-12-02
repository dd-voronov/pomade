// Pomade — T-332: the terminal tab a command runs in, as the command presents it — in its socket
// `hello` (`client.tabId`, `client.projectId`) and in a notice it queues while Pomade is closed
// (`tabId`, `projectId`). Both come from the command's environment (`POMADE_TAB_ID`,
// `POMADE_PROJECT_ID`), which only Pomade's pty sets. Optional: without a usable tab id there is no
// origin, and the command's notice belongs to the Workspace project. Electron-free.

import type { CommandOrigin } from '@shared/types'

/** Longer ids are not Pomade's (tab and project ids are short tokens). */
const ID_MAX_LENGTH = 200

function id(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' && value.length <= ID_MAX_LENGTH ? value : undefined
}

/** The origin `value` names — an object with a non-empty `tabId` and, optionally, a `projectId`; a
 *  malformed `projectId` is dropped, a missing or malformed `tabId` means no origin. */
export function readCommandOrigin(value: unknown): CommandOrigin | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const o = value as { tabId?: unknown; projectId?: unknown }
  const tabId = id(o.tabId)
  if (tabId === undefined) return undefined
  const projectId = id(o.projectId)
  return projectId === undefined ? { tabId } : { tabId, projectId }
}
