// Pomade — the theme on the page. CSS follows the tokens on the root element by itself; what takes its
// colours once, or needs to know light from dark, listens here (`onThemeShown`): terminals and
// CodeMirror. The preload has put the theme on the page before its first paint (`env.theme`).

import { DEFAULT_THEME_ID, putTheme, themeDef, type ThemeId } from '@shared/themes'
import { useAppSettingsStore } from './stores/app-settings-store'

let shown: ThemeId = DEFAULT_THEME_ID
const listeners = new Set<() => void>()

/** Called before the app renders: the store starts with the theme on the page, and the page follows the
 *  store from here on. */
export function startTheme(): void {
  shown = window.pomade.env.theme
  useAppSettingsStore.setState({ theme: shown })
  useAppSettingsStore.subscribe(({ theme }) => {
    if (theme === shown) return
    shown = theme
    showAtOnce(theme)
    for (const listener of [...listeners]) listener()
  })
  window.pomade.app.onSettingsChanged(() => void useAppSettingsStore.getState().readTheme())
}

/** All of the page in one frame: controls that fade between their states would lag behind the rest. */
function showAtOnce(theme: ThemeId): void {
  const root = document.documentElement
  root.toggleAttribute('data-theme-changing', true)
  putTheme(root, theme)
  // Reading a style works the new ones out now, while nothing fades.
  void getComputedStyle(document.body).color
  root.toggleAttribute('data-theme-changing', false)
}

export function isDarkTheme(): boolean {
  return themeDef(shown).base === 'dark'
}

/** Hear each change of the theme, once its tokens are on the page. Returns unsubscribe. */
export function onThemeShown(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
