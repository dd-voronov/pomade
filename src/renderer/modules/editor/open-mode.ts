// Pomade E-024 — the ONE place that decides which mode a freshly-opened doc gets.
// Every opener (file tree, symlink popover, terminal links, go-to-path, editor-internal
// opens) calls initialDocMode, so the two settings compose in exactly one spot:
//   • "New markdown opens as" (raw ⇄ rich) picks WHETHER markdown opens rich;
//   • a CSV opens as its table, an html file as its page, a picture as a picture;
//   • "Editing markdown: Keep/Adjust formatting" (E-024) picks WHICH rich view —
//     Keep → 'live' (byte-true CodeMirror), Adjust → 'rendered' (Milkdown, E-023 contract).
// Read from the store at OPEN time only — a setting change never re-renders open docs,
// and restored tabs bypass this entirely (they keep their persisted mode).

import { isSvgPath } from '@shared/pictures'
import type { Id } from '@shared/types'
import { useAppSettingsStore } from '../../stores/app-settings-store'
import { richKindFor, type RichKind } from './doc-kind'

/** The rich view the current "Keep/Adjust formatting" setting selects. */
export function richViewDefault(): 'live' | 'rendered' {
  return useAppSettingsStore.getState().markdownFormatting === 'adjust' ? 'rendered' : 'live'
}

/** The mode a freshly-opened doc at `path` starts in: a CSV opens as its table, an html file as its page,
 *  a picture as a picture, markdown follows "New markdown opens as", every other file is raw. */
export function initialDocMode(path: string): 'raw' | 'rendered' | 'live' {
  const kind = richKindFor(path)
  if (kind === 'table' || kind === 'page' || kind === 'picture') return 'rendered'
  if (kind !== 'markdown') return 'raw'
  if (useAppSettingsStore.getState().markdownDefaultMode === 'raw') return 'raw'
  return richViewDefault()
}

/** The file types that have both a raw and a rendered view — the ones the file tree's `Open raw` /
 *  `Open rendered` item applies to. A new type joins by adding its kind here. */
const BOTH_VIEWS: ReadonlySet<NonNullable<RichKind>> = new Set(['markdown', 'table', 'page'])

export function hasBothViews(path: string): boolean {
  const kind = richKindFor(path)
  // Of the pictures only an SVG is text too.
  return kind === 'picture' ? isSvgPath(path) : kind !== null && BOTH_VIEWS.has(kind)
}

/** What the file tree's open-in-the-other-view item offers for `path`, or null when the file has
 *  one view only. It opens the view a plain open does not: Raw — except for markdown while "New
 *  markdown opens as" is Raw, where it is the rich view. */
export function otherViewAction(path: string): { view: 'raw' | 'rich'; label: 'Open raw' | 'Open rendered' } | null {
  if (!hasBothViews(path)) return null
  return initialDocMode(path) === 'raw'
    ? { view: 'rich', label: 'Open rendered' }
    : { view: 'raw', label: 'Open raw' }
}

/** The mode of `view` for `path`: Raw, or the rich one — a CSV's table, an html file's page, an SVG's
 *  picture, markdown's `richView` (the tab's own, when it has one) else the "Keep/Adjust formatting"
 *  default. A picture that is no text has no Raw. */
export function modeForView(
  path: string,
  view: 'raw' | 'rich',
  richView?: 'live' | 'rendered'
): 'raw' | 'rendered' | 'live' {
  if (view === 'raw' && (richKindFor(path) !== 'picture' || isSvgPath(path))) return 'raw'
  return richKindFor(path) === 'markdown' ? (richView ?? richViewDefault()) : 'rendered'
}

// A tab the Owner opened rendered on purpose (the tree's `Open rendered`) must survive the
// raw-default coercion that a markdown pane applies once on mount. Runtime only: a restored tab
// is coerced as before.
const explicitRich = new Set<Id>()

export function markExplicitRich(tabId: Id): void {
  explicitRich.add(tabId)
}

/** True once for a tab marked by `markExplicitRich`. */
export function takeExplicitRich(tabId: Id): boolean {
  return explicitRich.delete(tabId)
}
