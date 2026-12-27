// The theme on the page before its first paint. The page's own script runs after the document is
// parsed, which may be after it was painted once; the preload runs before the parser makes the root
// element, so the theme is put on it as it appears (a mutation observer's callback comes before the
// next paint).

import { backgroundInUse, putTheme, type ThemeRoot, type ThemeSettings } from '@shared/themes'

/** What this file uses of the DOM, whose types the preload is compiled without. */
interface PageGlobals {
  document: { documentElement: ThemeRoot | null }
  MutationObserver: new (cb: () => void) => { observe(node: unknown, options: { childList: true }): void; disconnect(): void }
}

export function paintFirstFrame(look: ThemeSettings): void {
  const { document, MutationObserver } = globalThis as unknown as PageGlobals
  const paint = (): boolean => {
    if (!document.documentElement) return false
    putTheme(document.documentElement, look.theme, backgroundInUse(look))
    return true
  }
  if (paint()) return
  const observer = new MutationObserver(() => {
    if (paint()) observer.disconnect()
  })
  observer.observe(document, { childList: true })
}
