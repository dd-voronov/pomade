// Pomade — T-423: what a click on an In progress row's session does, in words. The order is the one of
// `openUserSession` (`modules/agents/user-session.ts`), which does it.

import type { BranchSession } from '@shared/git-branches'
import { reportingApp } from '@shared/project-sessions'
import type { HostedApp } from '@shared/types'

export interface SessionClick {
  /** The link's name for a screen reader starts with it; '' = the click opens nothing. */
  verb: 'Go to' | 'Open' | 'Resume' | ''
  /** Follows the session's name in the row's tooltip. */
  how: string
}

/** `inTab`: a live agent tab shows the session. */
export function sessionClick({ live, reported }: Pick<BranchSession, 'live' | 'reported'>, inTab: boolean, apps: readonly Pick<HostedApp, 'id' | 'name' | 'unavailable'>[]): SessionClick {
  if (inTab) return { verb: 'Go to', how: 'click it to go to its tab' }
  if (reported) {
    const name = reportingApp(reported, apps)
    if (reported.app === null || reported.page === null) return { verb: '', how: `it belongs to ${name}, which named no page for it` }
    if (!apps.some((a) => a.id === reported.app && !a.unavailable)) return { verb: '', how: `it belongs to ${name}, which is not available` }
    return { verb: 'Open', how: `click it to open its page in ${name}` }
  }
  return live === 'closed' ? { verb: 'Resume', how: 'click it to resume it in a new tab' } : { verb: 'Go to', how: 'it runs without a tab' }
}
