// Pomade — the theme in use, main's side. The setting (`AppSettings.theme`) decides it; from here come
// the window's own colour, the theme the preload paints the first frame with, and what apps are told
// (docs/HOST-API.md §3 `welcome.theme`, §4 `theme.changed`): the theme's base, `light` or `dark`, and the
// theme itself with its colours.
// Every app frame's welcome carries it, and each change reaches every frame (and every socket client
// that subscribed) as `theme.changed`.

import type { IpcMain } from 'electron'
import type { Theme, ThemeInfo } from 'pomade-kit/protocol'

import { CH } from '@shared/ipc-api'
import { DEFAULT_THEME_ID, themeDef, themeTokens, type ThemeId } from '@shared/themes'
import { configStore, onAppSettingsChanged, onWorkspaceReady } from './config-store'
import { publishPlatformEvent } from './event-bus'
import type { TerminalColours } from './terminal-theme'
import { takeThemeTurn } from './theme-rotation'
import { appWindows } from './windows'

let current: ThemeId = DEFAULT_THEME_ID

/** Whether the theme in use is light or dark. */
export function pomadeTheme(): Theme {
  return themeDef(current).base
}

/** What apps are told: whether Pomade's theme is light or dark, which one it is, and its colours. */
export function toldTheme(): { theme: Theme; themeInfo: ThemeInfo } {
  const { id, name, base } = themeDef(current)
  return { theme: base, themeInfo: { id, name, base, tokens: { ...themeTokens(id) } } }
}

/** The window's own colour, seen before the page paints and at the edges of a resize. */
export function windowColour(): string {
  return themeTokens(current)['--bg']
}

/** What a terminal shows its text, background and cursor in (the view's own: `buildTheme` in
 *  `useXtermSession.ts`). */
export function terminalColours(): TerminalColours {
  const tokens = themeTokens(current)
  return [tokens['--text'], tokens['--panel-raised'], tokens['--accent']]
}

const listeners = new Set<(baseChanged: boolean) => void>()

/** Hear each change of the theme in main; `baseChanged` when light turned dark or back. */
export function onPomadeThemeChanged(listener: (baseChanged: boolean) => void): void {
  listeners.add(listener)
}

function setPomadeTheme(id: ThemeId): void {
  if (id === current) return
  const before = pomadeTheme()
  current = id
  for (const win of appWindows()) if (!win.isDestroyed()) win.setBackgroundColor(windowColour())
  publishPlatformEvent('theme.changed', toldTheme())
  for (const listener of listeners) listener(themeDef(id).base !== before)
}

/** Follow the setting: every save of it, and the next workspace's on a switch. */
export function registerTheme(ipc: IpcMain): void {
  onAppSettingsChanged((settings) => setPomadeTheme(settings.theme))
  onWorkspaceReady(() => void readTheme())
  // Synchronous: the preload needs the theme before the page's first paint (preload/index.ts).
  ipc.on(CH.app.themeNow, (event) => {
    event.returnValue = current
  })
}

/** Take the theme from the settings files, the next one if its turn has come; awaited before the first
 *  window is made. */
export async function readTheme(): Promise<void> {
  await takeThemeTurn()
  setPomadeTheme((await configStore.getAppSettings()).theme)
}
