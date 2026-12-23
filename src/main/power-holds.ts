// Pomade — T-412 which apps keep the Mac awake (docs/HOST-API.md §4 `power`), and the one hold on
// macOS that stands for all of them: taken with the first app's hold, let go with the last one's.
// Pure: the hold on macOS itself is handed in (`power.ts`), so no unit test keeps a Mac awake.

/** One hold on macOS. */
export interface SystemHold {
  /** Whether macOS granted it. Never rejects. */
  granted: Promise<boolean>
  stop(): void
}

interface AppHold {
  /** The connection the hold lasts as long as. */
  sessionId: string
  /** What goes on, for people. */
  reason: string
}

export class PowerHolds {
  private readonly apps = new Map<string, AppHold>()
  private system: SystemHold | null = null

  constructor(private readonly take: () => SystemHold) {}

  /** `power.hold`: one hold per app; a second one gives the reason anew. False = macOS refused, and the
   *  app holds nothing. */
  async hold(appId: string, sessionId: string, reason: string): Promise<boolean> {
    const mine: AppHold = { sessionId, reason }
    this.apps.set(appId, mine)
    const system = (this.system ??= this.take())
    if (await system.granted) return true
    if (this.apps.get(appId) === mine) this.apps.delete(appId)
    // The next hold asks macOS again.
    if (this.system === system) this.system = null
    system.stop()
    return false
  }

  /** `power.release`; nothing held is fine. */
  release(appId: string): void {
    this.apps.delete(appId)
    this.settle()
  }

  /** A connection ended: the hold it made goes, one made over another connection stays. */
  endSession(sessionId: string): void {
    for (const [appId, h] of [...this.apps]) if (h.sessionId === sessionId) this.apps.delete(appId)
    this.settle()
  }

  private settle(): void {
    if (this.apps.size > 0 || !this.system) return
    this.system.stop()
    this.system = null
  }
}

/** The ids of the assertions that keep the Mac from idle sleep and belong to process `pid`, in the
 *  output of `pmset -g assertions`. Electron's blocker asks for `NoIdleSleepAssertion`, macOS's older
 *  name of `PreventUserIdleSystemSleep`. */
export function idleSleepAssertions(pmset: string, pid: number): Set<string> {
  const ids = new Set<string>()
  for (const line of pmset.split('\n')) {
    const m = /^\s*pid (\d+)\(.*\): \[(0x[0-9a-f]+)\] \S+ (\w+)/.exec(line)
    if (m && Number(m[1]) === pid && (m[3] === 'NoIdleSleepAssertion' || m[3] === 'PreventUserIdleSystemSleep')) ids.add(m[2])
  }
  return ids
}
