// Pomade — the theme in use, main's side. The settings (`AppSettings.theme`, `themeBackgrounds`) decide it;
// from here come the window's own look, the theme the preload paints the first frame with, and what apps are
// told (docs/HOST-API.md §3 `welcome.theme`, §4 `theme.changed`): the theme's base, `light` or `dark`, and the
// theme itself with its colours, which correct themselves to its background.
// Every app frame's welcome carries it, and each change reaches every frame (and every socket client
// that subscribed) as `theme.changed`.

import type { IpcMain } from 'electron'
import type { TerminalTheme, Theme, ThemeInfo } from 'pomade-kit/protocol'
import { terminalThemeOf } from 'pomade-kit/terminal-theme'

import { CH } from '@shared/ipc-api'
import { DEFAULT_THEME_ID, sameTheme, themeDef, tokensInUse, type ThemeSettings } from '@shared/themes'
import { configStore, onAppSettingsChanged, onWorkspaceReady } from './config-store'
import { publishPlatformEvent } from './event-bus'
import { takeThemeTurn } from './theme-rotation'
import { showWindowLook, windowLook, type WindowLook } from './window-look'
import { appWindows } from './windows'

let current: ThemeSettings = { theme: DEFAULT_THEME_ID, themeBackgrounds: {} }

const OPAQUE = process.platform !== 'darwin' || process.env['NODE_ENV'] === 'test'

/** Whether the theme in use is light or dark. */
export function pomadeTheme(): Theme {
  return themeDef(current.theme).base
}

/** What apps are told: whether Pomade's theme is light or dark, which one it is, and its colours. */
export function toldTheme(): { theme: Theme; themeInfo: ThemeInfo } {
  const { id, name, base } = themeDef(current.theme)
  return { theme: base, themeInfo: { id, name, base, tokens: { ...tokensInUse(current) } } }
}

/** What the window is made with; from then on it follows the theme by itself. */
export function windowLookNow(): WindowLook {
  return windowLook(current, OPAQUE)
}

/** What the programs in Pomade's terminals hear: the base, and what a terminal shows its text, background and
 *  cursor in (the view's own: `buildTheme` in `useXtermSession.ts`). */
export function terminalTheme(): TerminalTheme | null {
  return terminalThemeOf(toldTheme().themeInfo)
}

const listeners = new Set<(baseChanged: boolean) => void>()

/** Hear each change of the theme or its background in main; `baseChanged` when light turned dark or back. */
export function onPomadeThemeChanged(listener: (baseChanged: boolean) => void): void {
  listeners.add(listener)
}

function setPomadeTheme({ theme, themeBackgrounds }: ThemeSettings): void {
  const next = { theme, themeBackgrounds }
  if (sameTheme(next, current)) {
    current = next // another theme's background may have changed: a page that loads asks for them all
    return
  }
  const base = pomadeTheme()
  const look = windowLookNow()
  current = next
  for (const win of appWindows()) if (!win.isDestroyed()) showWindowLook(win, windowLookNow(), look)
  publishPlatformEvent('theme.changed', toldTheme())
  for (const listener of listeners) listener(pomadeTheme() !== base)
}

/** Follow the settings: every save of them, and the next workspace's on a switch. */
export function registerTheme(ipc: IpcMain): void {
  onAppSettingsChanged(setPomadeTheme)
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
  setPomadeTheme(await configStore.getAppSettings())
}
