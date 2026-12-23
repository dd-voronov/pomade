// Pomade — T-411 the agents that apps' backends say are in the middle of work (docs/HOST-API.md §4
// `work`), which the quit question counts. Pure.

import type { WorkingAgent } from 'pomade-kit/protocol'

export class WorkReports {
  private readonly apps = new Map<string, { sessionId: string; agents: WorkingAgent[] }>()

  /** `work.report`: it replaces the app's report before, and lasts as long as its connection. */
  report(appId: string, sessionId: string, agents: WorkingAgent[]): void {
    this.apps.set(appId, { sessionId, agents })
  }

  /** A connection ended: the report it made goes, one made over another connection stays. */
  endSession(sessionId: string): void {
    for (const [appId, r] of [...this.apps]) if (r.sessionId === sessionId) this.apps.delete(appId)
  }

  /** Every app's agents, app by app in the order of their ids. */
  agents(): WorkingAgent[] {
    return [...this.apps].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([, r]) => r.agents)
  }
}

export const workReports = new WorkReports()
