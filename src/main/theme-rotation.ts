// Pomade — themes take turns: main's side. Main owns the clock, not the window: it holds the settings files
// and can decide and save in one step, it knows sleep, wake and focus, and at start it has the next theme
// ready before the window paints its first frame. When and which: `shared/theme-rotation.ts`.

import { powerMonitor } from 'electron'

import { EV } from '@shared/ipc-api'
import { localDay, turnNow } from '@shared/theme-rotation'
import { configStore } from './config-store'
import { safeBroadcast } from './windows'

/** How often a window in use is asked. A look at the clock, not a timer set for the day: a timer stands still
 *  while the Mac sleeps and knows nothing of a clock that was set. */
const LOOK_EVERY_MS = 60_000

/** Node keeps the time zone it started with. Deleting `TZ` makes it look again, set or not; one the user
 *  started Pomade with stays. */
function followTimeZone(): void {
  if (process.env.TZ === undefined) delete process.env.TZ
}

/** Take the next theme if its turn has come, and tell the window. Called when Pomade is in use. */
export async function takeThemeTurn(): Promise<void> {
  followTimeZone()
  try {
    const taken = await configStore.updateAppSettings(({ theme, themeRotation }) => {
      const turn = turnNow(themeRotation, theme, new Date(), Math.random)
      return turn && { theme: turn.theme, themeRotation: { ...themeRotation, since: turn.since } }
    })
    if (taken) safeBroadcast(EV.appSettingsChanged)
  } catch (err) {
    console.error(`[theme] the theme due on ${localDay(new Date())} was not saved`, err)
  }
}

/** Look at the clock while the window has the focus, and as soon as the Mac wakes with it. The window's
 *  owner calls `takeThemeTurn` when it gets the focus. */
export function registerThemeRotation(windowFocused: () => boolean): void {
  const look = (): void => {
    if (windowFocused()) void takeThemeTurn()
  }
  setInterval(look, LOOK_EVERY_MS).unref()
  powerMonitor.on('resume', look)
  powerMonitor.on('unlock-screen', look)
}
