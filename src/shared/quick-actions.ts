// Pomade — E-067: the quick actions a workspace keeps (`AppSettings.quickActions`). Pure.

import type { QuickAction, QuickActionDoes } from './types'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The details each kind holds, all strings. */
const DETAILS: { [K in QuickActionDoes['kind']]: readonly string[] } = {
  terminal: [],
  command: ['command'],
  agent: ['agentId'],
  file: ['path'],
  web: ['url'],
  'app-page': ['appId', 'view'],
  'app-action': ['appId', 'action']
}

function isDoes(v: unknown): v is QuickActionDoes {
  if (!isRecord(v) || typeof v.kind !== 'string' || !Object.prototype.hasOwnProperty.call(DETAILS, v.kind)) return false
  if (!DETAILS[v.kind as QuickActionDoes['kind']].every((k) => typeof v[k] === 'string')) return false
  const { detail } = v
  return detail === undefined || (isRecord(detail) && typeof detail.value === 'string' && typeof detail.label === 'string')
}

/** The stored list with what is no quick action left out: one of a kind this Pomade does not know, one without
 *  its id or name, a second one of the same id. */
export function quickActionsFrom(raw: unknown): QuickAction[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  return raw.filter((v): v is QuickAction => {
    if (!isRecord(v) || typeof v.id !== 'string' || typeof v.name !== 'string' || !isDoes(v.does) || seen.has(v.id)) return false
    if (v.icon !== undefined && typeof v.icon !== 'string') return false
    if (v.shown !== undefined && !isRecord(v.shown)) return false
    seen.add(v.id)
    return true
  })
}

/** Whether every detail is chosen. Whether an app's action asks for one more (`detail`) is the app's to say
 *  (`HostedApp`), so it is not looked at here. */
export function isFinished(does: QuickActionDoes): boolean {
  const values = does as unknown as Record<string, string>
  return DETAILS[does.kind].every((k) => values[k].trim() !== '')
}
