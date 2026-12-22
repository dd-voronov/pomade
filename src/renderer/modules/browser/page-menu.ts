// Pomade — E-054: the right-click menu of a page. PageView says what is under the pointer (`PageSpot`);
// this file turns it into the menu's items, in groups: the selection or the field, the link, the image,
// the page. A new item joins its group and gets its action in `PageMenuActions`.

import { SELECTION_TEXT_MAX } from 'pomade-kit/page-comments'

import { isWebAddress, sourcePage } from '@shared/browser'
import { isLocalPageUrl, parseFileAddress, shownAddress } from '@shared/local-pages'
import type { QuotedWords } from '@shared/page-quote'
import type { AgentInfo } from '@shared/types'
import type { MenuItem } from '../../components/ContextMenu'
import { agentChatItem } from '../terminal/agent-chat'

/** The spot of a page that was right-clicked. */
export interface PageSpot {
  /** Where the menu opens, in Pomade's window. */
  x: number
  y: number
  /** The same spot as Electron reports it and `PageHandle.inspect` takes it. */
  reported: { x: number; y: number }
  /** The page's address. */
  address: string
  /** The selected text; '' for none. */
  selection: string
  /** The page's words to hand to an agent: the selection, else the block of text under the pointer; null
   *  for neither. */
  quote: QuotedWords | null
  /** What the field under the pointer can do; null outside a field. */
  field: { cut: boolean; copy: boolean; paste: boolean } | null
  /** Where the link under the pointer leads, as Pomade shows addresses; null when there is none or this
   *  page may not lead there. */
  link: string | null
  /** The address the image under the pointer is downloaded from. */
  image: string | null
}

/** A link's address when the page at `pageUrl` may lead there: the web, and a local file only from a
 *  local page. */
export function menuLink(url: string, pageUrl: string): string | null {
  if (isWebAddress(url) || sourcePage(url) !== null) return url
  if (!isLocalPageUrl(url) && !parseFileAddress(url)) return null
  return isLocalPageUrl(pageUrl) ? shownAddress(url) : null
}

/** An image's address when the page at `pageUrl` can have it saved: one of the web's, one made by the
 *  page itself, and a local file only from a local page. */
export function menuImage(url: string, pageUrl: string): string | null {
  if (isWebAddress(url) || /^(data:image\/|blob:)/i.test(url)) return url
  return isLocalPageUrl(url) && isLocalPageUrl(pageUrl) ? url : null
}

/** Whether `menu`, the selection a menu opens on, is `told`, the selection the page's comment script told of: the same
 *  words, which the script trims, and cuts when long. */
export function isToldSelection(menu: string, told: string): boolean {
  const words = (text: string): string => text.replace(/\s+/g, ' ').trim()
  const [all, said] = [words(menu), words(told)]
  return said !== '' && (all === said || (told.length >= SELECTION_TEXT_MAX && all.startsWith(said)))
}

export interface PageMenuActions {
  edit: (action: 'cut' | 'copy' | 'paste') => void
  /** Absent when the spot has nothing to quote. */
  quote?: { copy: () => void; agents: AgentInfo[]; newChat: (agent: AgentInfo) => void }
  /** Absent when nothing is selected that a comment can hang on, or the page takes none. */
  comment?: () => void
  openLink: (url: string) => void
  copyLink: (url: string) => void
  saveImage: (url: string) => void
  /** Absent where the page is a source itself. */
  viewSource?: () => void
  inspect: (at: { x: number; y: number }) => void
}

export function pageMenuItems(spot: PageSpot, act: PageMenuActions): MenuItem[] {
  const { field, link, image } = spot
  const quoteItems: MenuItem[] = act.quote
    ? [
        { label: 'Copy for agent', testId: 'page-menu-copy-for-agent', onSelect: act.quote.copy },
        agentChatItem({
          label: 'New agent chat',
          testId: 'page-menu-new-agent-chat',
          agents: act.quote.agents,
          onPick: act.quote.newChat
        })
      ]
    : []
  const edit: MenuItem[] = field
    ? [
        { label: 'Cut', testId: 'page-menu-cut', disabled: !field.cut || !spot.selection, onSelect: () => act.edit('cut') },
        { label: 'Copy', testId: 'page-menu-copy', disabled: !field.copy || !spot.selection, onSelect: () => act.edit('copy') },
        { label: 'Paste', testId: 'page-menu-paste', disabled: !field.paste, onSelect: () => act.edit('paste') }
      ]
    : spot.selection
      ? [{ label: 'Copy', testId: 'page-menu-copy', onSelect: () => act.edit('copy') }]
      : []
  const comment: MenuItem[] =
    act.comment && spot.selection ? [{ label: 'Comment', testId: 'page-menu-comment', onSelect: act.comment }] : []
  const groups: MenuItem[][] = [
    [...edit, ...comment, ...quoteItems],
    link
      ? [
          { label: 'Open link in new tab', testId: 'page-menu-open-link', onSelect: () => act.openLink(link) },
          { label: 'Copy link address', testId: 'page-menu-copy-link', onSelect: () => act.copyLink(link) }
        ]
      : [],
    image ? [{ label: 'Save image…', testId: 'page-menu-save-image', onSelect: () => act.saveImage(image) }] : [],
    [
      ...(act.viewSource ? [{ label: 'View page source', testId: 'page-menu-source', onSelect: act.viewSource }] : []),
      { label: 'Inspect', testId: 'page-menu-inspect', onSelect: () => act.inspect(spot.reported) }
    ]
  ]
  return groups.filter((g) => g.length > 0).flatMap((g, i) => (i > 0 ? [{ separator: true }, ...g] : g))
}
