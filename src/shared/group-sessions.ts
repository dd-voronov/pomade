// Pomade — T-403: a group's session (docs/HOST-API.md §4 `agentTabs`, `groupId`). An app's agent session
// that belongs to a top-level group, not to a project — Crew's Group Leader. Its tab is kept in the tabs
// store under a key of its own per group (`groupTabsKey`), beside the projects' keys: no project's tab
// strip, counter, bulk close or reopen stack ever sees it, while everything that holds tabs as such —
// the panes (hidden, never unmounted), the PTY reaper, persistence (`.pomade/state/<key>.json`), the
// session binding, the agent tabs' list and events, the quit count — takes it as any tab. To the Host
// API it belongs to no project: its `projectId` is the Workspace project's, with its `groupId`.

import { WORKSPACE_PROJECT_ID } from 'pomade-kit/protocol'

const PREFIX = '__group__'

/** The tabs store key of `groupId`'s session tabs. Matches the state file key rule (`[A-Za-z0-9_-]`),
 *  as every group id Pomade makes does. */
export function groupTabsKey(groupId: string): string {
  return `${PREFIX}${groupId}`
}

/** The group whose session tabs `key` holds, or null for a project's key. */
export function groupOfTabsKey(key: string): string | null {
  return key.startsWith(PREFIX) && key.length > PREFIX.length ? key.slice(PREFIX.length) : null
}

/** The project a tab under `key` belongs to, as the Host API and an agent's environment name it: the
 *  project's own id, the Workspace project's for a group's session. */
export function publicProjectId(key: string): string {
  return groupOfTabsKey(key) === null ? key : WORKSPACE_PROJECT_ID
}
