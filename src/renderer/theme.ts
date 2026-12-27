// Pomade — the theme on the page. CSS follows the tokens on the root element by itself; what takes its
// colours once, or needs to know light from dark, listens here (`onThemeShown`): terminals and
// CodeMirror. The preload has put the theme on the page before its first paint (`env.look`).

import { backgroundInUse, DEFAULT_THEME_ID, putTheme, sameTheme, themeDef, type ThemeSettings } from '@shared/themes'
import { useAppSettingsStore } from './stores/app-settings-store'

let shown: ThemeSettings = { theme: DEFAULT_THEME_ID, themeBackgrounds: {} }
const listeners = new Set<() => void>()

/** Called before the app renders: the store starts with the theme on the page, and the page follows the
 *  store from here on. */
export function startTheme(): void {
  shown = window.pomade.env.look
  useAppSettingsStore.setState(shown)
  useAppSettingsStore.subscribe(({ theme, themeBackgrounds }) => {
    const next = { theme, themeBackgrounds }
    if (sameTheme(next, shown)) return
    shown = next
    showAtOnce(next)
    for (const listener of [...listeners]) listener()
  })
  window.pomade.app.onSettingsChanged(() => void useAppSettingsStore.getState().readTheme())
}

/** All of the page in one frame: controls that fade between their states would lag behind the rest. */
function showAtOnce(look: ThemeSettings): void {
  const root = document.documentElement
  root.toggleAttribute('data-theme-changing', true)
  putTheme(root, look.theme, backgroundInUse(look))
  // Reading a style works the new ones out now, while nothing fades.
  void getComputedStyle(document.body).color
  root.toggleAttribute('data-theme-changing', false)
}

export function isDarkTheme(): boolean {
  return themeDef(shown.theme).base === 'dark'
}

/** Hear each change of the theme or its background, once its tokens are on the page. Returns unsubscribe. */
export function onThemeShown(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
