// Pomade — E-054: reads what a right-click in a page points at, for the page quote (shared/page-quote.ts).
// The script runs in Pomade's isolated world (`main/browser.ts`), so the page neither sees nor changes it.
//
// `watchSpots` notes, at each right-click, the text selected before the press and the element under the
// pointer, in the page and in its frames of the same site. A frame of another site is out of
// its reach (Electron runs isolated scripts in a page's top frame only): there only the selected text is
// known, which Chromium reports itself.

import type { WebContents } from 'electron'

import { QUOTE_MAX, type PageSpotRead } from '@shared/page-quote'

/** More than a quote keeps, so that it can tell it is cut. */
const READ_MAX = QUOTE_MAX * 3

const WATCH = `(() => {
  if (globalThis.pomadeSpot) return
  const MAX = ${READ_MAX}
  let last = null
  const windowOf = (node) => node.ownerDocument.defaultView
  // The word macOS selected by itself at a right-click. It stays when the menu closes, and is still nobody's
  // selection at the next one.
  let word = null
  const selected = (target) => {
    const s = windowOf(target).getSelection()
    return { text: String(s).slice(0, MAX), at: [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] }
  }
  const same = (a, b) => a !== null && a.text === b.text && a.at.every((part, i) => part === b.at[i])
  const press = (e) => {
    if (!e.isTrusted) return
    if (e.button !== 2 && !e.ctrlKey) {
      word = null
      return
    }
    const target = e.composedPath()[0]
    last = null
    if (!(target instanceof windowOf(target).Node)) return
    const now = selected(target)
    last = { before: same(word, now) ? '' : now.text, target: null }
  }
  const open = (e) => {
    const target = e.composedPath()[0]
    if (e.isTrusted && target.nodeType === 1) last = { before: last && last.before, target, at: performance.now() }
  }
  const watch = (doc) => {
    if (!doc) return
    doc.defaultView.addEventListener('mousedown', press, true)
    doc.defaultView.addEventListener('contextmenu', open, true)
    doc.addEventListener('load', loaded, true)
    for (const frame of doc.querySelectorAll('iframe, frame')) watch(frame.contentDocument)
  }
  const loaded = (e) => {
    if (e.target.localName === 'iframe' || e.target.localName === 'frame') watch(e.target.contentDocument)
  }
  watch(document)

  const words = (el) => ('innerText' in el ? el.innerText : el.textContent) || ''
  const inline = (el) => /^(inline|contents|ruby)/.test(windowOf(el).getComputedStyle(el).display)
  const parent = (el) => el.parentElement || el.getRootNode().host || null

  // The innermost block, and for a table cell its whole row; a block that only holds other blocks is no text itself.
  const block = (target) => {
    let el = target
    while (el && (!('innerText' in el) || inline(el))) el = parent(el)
    if (!el) return ''
    const text = words(el)
    if (!text.trim()) return ''
    for (const inner of el.querySelectorAll('*'))
      if ('innerText' in inner && !inline(inner) && inner.checkVisibility() && words(inner).trim()) return ''
    // A cell means little without its row.
    const cell = el.closest('td, th')
    return cell && words(cell).trim() === text.trim() ? words(cell.closest('tr') || cell) : text
  }

  // The last heading in the text's order that holds or precedes the spot; one in a menu, a sidebar or a
  // footer counts only there. Outwards through shadow roots and frames.
  const ASIDE = 'nav, aside, footer, dialog'
  const heading = (spot) => {
    for (let at = spot; at; ) {
      const root = at.getRootNode()
      const all = [...root.querySelectorAll('h1, h2, h3, h4, h5, h6, [role=heading]')]
      for (let h = all.pop(); h; h = all.pop()) {
        if (!h.contains(at) && !(h.compareDocumentPosition(at) & 4)) continue
        const aside = h.closest(ASIDE)
        if (aside && !aside.contains(at)) continue
        if (h.checkVisibility({ visibilityProperty: true }) && words(h).trim()) return words(h).slice(0, 1000)
      }
      at = root.host || (root.defaultView && root.defaultView.frameElement)
    }
    return ''
  }

  // Where the selection starts; a field's own is where the field is.
  const start = (target) => {
    if (target.closest('input, textarea')) return target
    const selection = windowOf(target).getSelection()
    if (!selection.rangeCount) return target
    const { startContainer: node, startOffset } = selection.getRangeAt(0)
    return (node.nodeType === 1 && node.childNodes[startOffset]) || node
  }

  globalThis.pomadeSpot = () => {
    const spot = last
    last = null
    if (!spot || !spot.target || performance.now() - spot.at > 2000) return null
    // Read here: macOS selects the word after the page's own listeners have run.
    const now = selected(spot.target)
    word = spot.before !== null && spot.before !== now.text ? now : null
    return {
      selected: spot.before,
      selectionHeading: heading(start(spot.target)),
      block: block(spot.target).slice(0, MAX),
      blockHeading: heading(spot.target)
    }
  }
})()`

/** Begin noting right-clicks in the page that has just loaded. */
export function watchSpots(page: WebContents, world: number): void {
  void page.executeJavaScriptInIsolatedWorld(world, [{ code: WATCH }]).catch(() => undefined) // the page is gone
}

/** What the page's last right-click points at; null when that is not known. */
export async function readSpot(page: WebContents, world: number): Promise<PageSpotRead | null> {
  return (await page.executeJavaScriptInIsolatedWorld(world, [
    { code: 'globalThis.pomadeSpot ? pomadeSpot() : null' }
  ])) as PageSpotRead | null
}
