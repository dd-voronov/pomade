// Pomade — T-412 the Mac stays awake while an app's agents work (docs/HOST-API.md §4 `power`).
//
// The hold is Electron's `prevent-app-suspension` blocker: on macOS a `NoIdleSleepAssertion`, which
// stops the sleep that comes with nobody at the Mac, on battery too. The screen still goes dark, and a
// closed lid, the Apple menu's Sleep and an empty battery still put the Mac to sleep. Electron asks
// macOS on a thread of its own and only logs a refusal, so Pomade reads macOS's own list afterwards.
// The blocker goes with the process, so nothing outlives a Pomade that crashed.
//
// A test run never holds the Mac: its hold is a line in the file `POMADE_TEST_POWER_LOG` names.

import { execFile } from 'node:child_process'
import { appendFileSync, existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

import { powerMonitor, powerSaveBlocker } from 'electron'

import { publishPlatformEvent } from './event-bus'
import { idleSleepAssertions, PowerHolds, type SystemHold } from './power-holds'

/** How long macOS's list may take to show a new hold. */
const GRANT_TIMEOUT_MS = 2000
const GRANT_POLL_MS = 50

/** This process's holds in macOS's list; null when the list cannot be read. */
function ownAssertions(): Promise<Set<string> | null> {
  return new Promise((resolve) =>
    execFile('/usr/bin/pmset', ['-g', 'assertions'], { timeout: GRANT_TIMEOUT_MS }, (err, out) =>
      resolve(err ? null : idleSleepAssertions(out, process.pid))
    )
  )
}

function holdMac(): SystemHold {
  let id: number | null = null
  let stopped = false
  const ask = async (): Promise<boolean> => {
    const before = await ownAssertions()
    if (stopped) return true
    id = powerSaveBlocker.start('prevent-app-suspension')
    // Without the list a refusal cannot be told from a hold.
    if (!before) return true
    for (const end = Date.now() + GRANT_TIMEOUT_MS; Date.now() < end && !stopped; await sleep(GRANT_POLL_MS)) {
      const now = await ownAssertions()
      if (!now || [...now].some((a) => !before.has(a))) return true
    }
    return stopped
  }
  return {
    granted: ask().catch((err: unknown) => {
      console.error('[power] the hold failed', err)
      return false
    }),
    stop: () => {
      stopped = true
      if (id !== null) powerSaveBlocker.stop(id)
      id = null
    }
  }
}

/** The stand-in of a test run: `hold` and `release` lines in the log; refused while `<log>.refuse` exists. */
function holdForTest(): SystemHold {
  const log = process.env['POMADE_TEST_POWER_LOG']
  const refused = !!log && existsSync(`${log}.refuse`)
  const say = (line: string): void => {
    if (log && !refused) appendFileSync(log, `${line}\n`)
  }
  say('hold')
  return { granted: Promise.resolve(!refused), stop: () => say('release') }
}

export const powerHolds = new PowerHolds(process.env['NODE_ENV'] === 'test' ? holdForTest : holdMac)

/** `power.sleep` and `power.wake` for the apps that subscribe. Run once the app is ready. */
export function registerPowerEvents(): void {
  powerMonitor.on('suspend', () => publishPlatformEvent('power.sleep', {}))
  powerMonitor.on('resume', () => publishPlatformEvent('power.wake', {}))
}
