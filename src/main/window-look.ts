// Pomade — how the window itself is painted behind the page: in the theme's colour, or, with a theme
// whose background is see-through, as macOS's window material with the desktop blurred behind it. Both
// can change on a live window.

import type { BrowserWindow } from 'electron'

import { backgroundInUse, tokensInUse, type ThemeSettings } from '@shared/themes'

export interface WindowLook {
  /** Seen before the page paints and at the edges of a resize. */
  backgroundColor: string
  /** Absent: an ordinary, opaque window. */
  vibrancy?: 'under-window'
}

/** `opaque`: a window that is never see-through, whatever the theme (test windows; not macOS). */
export function windowLook(settings: ThemeSettings, opaque: boolean): WindowLook {
  if (backgroundInUse(settings).seeThrough && !opaque) return { backgroundColor: '#00000000', vibrancy: 'under-window' }
  return { backgroundColor: tokensInUse(settings)['--bg'] }
}

/** Give a live window its look. The material is touched only when it comes or goes. */
export function showWindowLook(
  win: Pick<BrowserWindow, 'setBackgroundColor' | 'setVibrancy'>,
  look: WindowLook,
  before: WindowLook
): void {
  if (look.vibrancy !== before.vibrancy) win.setVibrancy(look.vibrancy ?? null)
  if (look.backgroundColor !== before.backgroundColor) win.setBackgroundColor(look.backgroundColor)
}
