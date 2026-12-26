// Pomade — the icon of a quick action, on the icon strip and in Settings: the one the user gave it (a library
// icon or an emoji), else the one of what it does. Every one is sized by the font size of the box it stands
// in, an app's image by the box's own rule.

import type { QuickActionDoes } from '@shared/types'
import { AppIcon } from '../apps/AppIcon'
import { getLibraryIcon, isLibraryIcon } from '../projects-panel/icon-library'
import { LibraryGlyph } from '../projects-panel/IconGlyph'
import { kindIcon } from './quick-action-view'

/** The icon of what an action does: for a page of an app the app's, once one is chosen, and for an action an
 *  app offers that action's own, else the app's. */
export function DoesGlyph({ does }: { does: QuickActionDoes }): React.JSX.Element {
  const id = kindIcon(does.kind)
  if (id) return <LibraryGlyph id={id} />
  if (does.kind === 'app-action') return <AppIcon appId={does.appId} quickAction={does.action} />
  if ('appId' in does && does.appId !== '') return <AppIcon appId={does.appId} />
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-does-glyph="app-page"
    >
      <rect x="2.8" y="3.8" width="18.4" height="16.4" rx="2" />
      <path d="M2.8 8.8h18.4" />
    </svg>
  )
}

export function QuickActionIcon({ icon, does }: { icon?: string; does: QuickActionDoes }): React.JSX.Element {
  if (isLibraryIcon(icon)) return getLibraryIcon(icon) ? <LibraryGlyph id={icon} /> : <DoesGlyph does={does} />
  return icon ? <span aria-hidden="true">{icon}</span> : <DoesGlyph does={does} />
}
