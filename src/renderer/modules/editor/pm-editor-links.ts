// Pomade T-184 — ProseMirror (Milkdown) link layer for the RENDERED editor.
//
// The rendered-mode counterpart of `cm-editor-links.ts`, with Live's behavior: a plain click places
// the caret AND opens the link popover (read-only here — the target is shown and opened, not
// edited); Cmd+hover underlines found links solid and missing local targets muted and dashed;
// Cmd+click routes through the terminal matrix or shows the missing-target note. Same shared
// scanner/resolver via `editor-links.ts`. Wikilinks are
// already rendered as literal `[[…]]` text and visually styled `.pm-wikilink` (T-054); this plugin
// adds the Cmd affordance + activation on top of the SAME text run rather than re-detecting them.
//
// The layer itself only reads the doc and dispatches meta-only transactions carrying its
// decorations; its one edit is the popover's Show as block. The round-trip guard is untouched: this
// plugin, like the wikilink-decoration plugin beside it, is used ONLY by the live editor, never the
// headless guard. A markdown `[text](href)` link arrives here as a `link` MARK on its text: each run of
// link-marked text is one region whose target is the mark's `href` (resolved like every other
// region, `resolveRegionOutcome`), and a plain
// candidate overlapping a link-marked run is skipped, so the link's TEXT is never guessed at
// (`[guide docs](x.md)` opens x.md, never a `guide` stem).

import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'

import type { BlockLink } from './assets/block-link'
import { dispatchOwnStep, takesBlock, toBlock } from './assets/rendered-blocks'
import {
  activateEditorLink,
  openEditorLinkRegion,
  opensPopoverOnClick,
  resolveRegionOutcome,
  scanLineRegions,
  type EditorLinkNav,
  type LineLinkRegion,
  type LinkPoint,
  type RegionOutcome
} from './editor-links'

interface ActiveLink {
  from: number
  to: number
  region: LineLinkRegion
  outcome: NonNullable<RegionOutcome>
}
interface LinkPluginState {
  deco: DecorationSet
  active: ActiveLink[]
}
/** A textblock flattened for scanning: `text` is its plain text, `map[i]` the doc position of
 *  char `i`, `href[i]` the `href` of the `link` mark on that char (null when unlinked). */
interface BuiltBlock {
  start: number
  text: string
  map: number[]
  href: (string | null)[]
}

const EMPTY: LinkPluginState = { deco: DecorationSet.empty, active: [] }

/** Flatten the textblock enclosing `pos` (null if `pos` is not inside one). Non-text leaves
 *  (images, breaks) count as one space with no link mapping, mirroring the caret-anchor plain text. */
function textblockAt(view: EditorView, pos: number): BuiltBlock | null {
  const $pos = view.state.doc.resolve(pos)
  for (let d = $pos.depth; d >= 0; d--) {
    const node = $pos.node(d)
    if (!node.isTextblock) continue
    const start = $pos.start(d)
    let text = ''
    const map: number[] = []
    const href: (string | null)[] = []
    node.forEach((child: ProseNode, offset: number) => {
      const base = start + offset
      if (child.isText && child.text) {
        const link = child.marks.find((m) => m.type.name === 'link')
        const h = link ? String(link.attrs.href ?? '') : null
        for (let i = 0; i < child.text.length; i++) {
          text += child.text[i]
          map.push(base + i)
          href.push(h)
        }
      } else {
        text += ' '
        map.push(base)
        href.push(null)
      }
    })
    return { start, text, map, href }
  }
  return null
}

/** True iff any char in `[from, to)` of the built block carries a link mark. */
function overlapsLinkMark(built: BuiltBlock, from: number, to: number): boolean {
  for (let i = from; i < to && i < built.href.length; i++) {
    if (built.href[i] !== null) return true
  }
  return false
}

/** Every link region in the block: one per maximal run of text sharing a link mark's `href`, plus
 *  the scanned candidates that do NOT overlap a link-marked run (the mark owns its text). */
function blockRegions(built: BuiltBlock): LineLinkRegion[] {
  const regions: LineLinkRegion[] = []
  let i = 0
  while (i < built.href.length) {
    const h = built.href[i]
    if (h === null) {
      i++
      continue
    }
    let j = i + 1
    while (j < built.href.length && built.href[j] === h) j++
    if (h) regions.push({ from: i, to: j, kind: 'markdown', targetFrom: i, targetTo: j, href: h })
    i = j
  }
  for (const r of scanLineRegions(built.text)) {
    if (!overlapsLinkMark(built, r.from, r.to)) regions.push(r)
  }
  return regions
}

/** The region of `built` under doc position `pos` (link ends inclusive, like the CM layer). */
function regionAtPos(built: BuiltBlock, pos: number): LineLinkRegion | undefined {
  return blockRegions(built).find((r) => pos >= built.map[r.from] && pos <= built.map[r.to - 1] + 1)
}

/** The click point plus the clicked line's box (the missing-target note sits under it). */
function linkPoint(view: EditorView, pos: number, x: number, y: number): LinkPoint {
  try {
    const c = view.coordsAtPos(pos)
    return { x, y, top: c.top, bottom: c.bottom }
  } catch {
    return { x, y, top: y - 8, bottom: y + 8 }
  }
}

export function editorLinksProsePlugin(nav: EditorLinkNav): Plugin<LinkPluginState> {
  const key = new PluginKey<LinkPluginState>('pomadeEditorLinks')
  let meta = false
  let inside = false
  let seq = 0
  let lastBlockStart = -1
  let lastX = 0
  let lastY = 0
  let currentView: EditorView | null = null

  const dropDeco = (view: EditorView): void => {
    const st = key.getState(view.state)
    if (!st || (st.deco === DecorationSet.empty && st.active.length === 0)) return
    view.dispatch(view.state.tr.setMeta(key, EMPTY))
  }

  const clear = (): void => {
    seq++
    lastBlockStart = -1
    if (currentView) dropDeco(currentView)
  }

  // A fresh block bumps `seq` (a stale reply for the previous block is discarded on arrival) and
  // drops the previous block's underlines at once — the pointer has left it, so they never wait out
  // the new block's probes.
  const scan = (view: EditorView, x: number, y: number): void => {
    const info = view.posAtCoords({ left: x, top: y })
    if (!info) {
      clear()
      return
    }
    const built = textblockAt(view, info.pos)
    if (!built) {
      clear()
      return
    }
    if (built.start === lastBlockStart) return // same block — no re-probe
    lastBlockStart = built.start
    const mySeq = ++seq
    dropDeco(view)
    const regions = blockRegions(built)
    if (regions.length === 0) return
    const ctx = nav.getContext()
    void Promise.all(
      regions.map(async (r) => ({ r, outcome: await resolveRegionOutcome(r, ctx) }))
    ).then((results) => {
      if (mySeq !== seq || !meta) return // superseded, or Cmd released mid-probe
      const active: ActiveLink[] = []
      const decos: Decoration[] = []
      for (const { r, outcome } of results) {
        if (!outcome) continue // not a link (a word that only looked like one) ⇒ never underlined
        const from = built.map[r.from]
        const to = built.map[r.to - 1] + 1
        active.push({ from, to, region: r, outcome })
        const cls = 'found' in outcome ? 'pm-editor-link' : 'pm-editor-link pm-editor-link-missing'
        decos.push(Decoration.inline(from, to, { class: cls }))
      }
      if (mySeq !== seq) return
      view.dispatch(
        view.state.tr.setMeta(key, { deco: DecorationSet.create(view.state.doc, decos), active })
      )
    })
  }

  // Cmd+mousedown: a link found by the current hover opens at once; anything else link-shaped
  // resolves fresh and opens or shows the missing-target note. A plain mousedown is ProseMirror's.
  const handleMouseDown = (view: EditorView, e: MouseEvent): boolean => {
    if (!e.metaKey) return false
    const info = view.posAtCoords({ left: e.clientX, top: e.clientY })
    if (!info) return false
    const at = linkPoint(view, info.pos, e.clientX, e.clientY)
    const st = key.getState(view.state)
    const hit = st?.active.find((a) => info.pos >= a.from && info.pos <= a.to)
    if (hit && 'found' in hit.outcome) {
      e.preventDefault()
      activateEditorLink(hit.outcome.found, at.x, at.y, nav.onAmbiguous, e)
      return true
    }
    const built = hit ? null : textblockAt(view, info.pos)
    const region = hit?.region ?? (built ? regionAtPos(built, info.pos) : undefined)
    if (!region) return false
    e.preventDefault()
    void openEditorLinkRegion(region, nav, at, e)
    return true
  }

  // Plain click (the DOM `click`, after the browser placed the caret — ProseMirror's own
  // `handleClick` runs on mouseup, before its state has read the new selection): the link popover,
  // read-only, for the link under the pointer — same rule as Live: a markdown link, wikilink or URL
  // always; a path-like plain token only when it resolves or names a missing path; a bare word
  // never. Double clicks and range selections are editing.
  let clickSeq = 0
  const handleClick = (view: EditorView, e: MouseEvent): void => {
    if (e.metaKey || e.button !== 0 || e.detail > 1) return
    if (!(window.getSelection()?.isCollapsed ?? true)) return
    const info = view.posAtCoords({ left: e.clientX, top: e.clientY })
    if (!info) return
    const built = textblockAt(view, info.pos)
    if (!built) return
    const region = regionAtPos(built, info.pos)
    if (!region || !opensPopoverOnClick(region)) return
    const at = linkPoint(view, info.pos, e.clientX, e.clientY)
    const target = 'href' in region ? region.href : built.text.slice(region.targetFrom, region.targetTo)
    const doc = view.state.doc
    const link = { from: built.map[region.from], to: built.map[region.to - 1] + 1 }
    const text = built.text.slice(region.from, region.to)
    // An address in `<…>` and a bare path have no text of their own.
    const label = region.kind === 'markdown' && text !== target ? text : ''
    const canBlock = region.kind !== 'wikilink' && takesBlock(doc, link)
    const show = (): void =>
      nav.onPopover({
        at,
        kind: region.kind,
        target,
        ...(canBlock && {
          toBlock: (block: BlockLink) => {
            // The document may have changed under the open popover.
            if (view.state.doc === doc) dispatchOwnStep(view, toBlock(view.state, link, label, block))
          }
        }),
        focusEditor: () => view.focus()
      })
    const mySeq = ++clickSeq
    if (region.kind !== 'plain' || ('candidate' in region && region.candidate.kind === 'url')) {
      show()
      return
    }
    void resolveRegionOutcome(region, nav.getContext()).then((outcome) => {
      if (outcome && mySeq === clickSeq && view.state.doc === doc) show()
    })
  }

  return new Plugin<LinkPluginState>({
    key,
    state: {
      init: () => EMPTY,
      apply(tr, value) {
        const next = tr.getMeta(key) as LinkPluginState | undefined
        if (next) return next
        if (tr.docChanged) return EMPTY // an edit clears the layer (and keeps it silent while typing)
        return value
      }
    },
    props: {
      decorations(state) {
        return key.getState(state)?.deco
      },
      handleDOMEvents: {
        mousemove(view, event) {
          lastX = event.clientX
          lastY = event.clientY
          if (meta) scan(view, event.clientX, event.clientY) // INERT while Cmd is up
          return false
        },
        mouseenter() {
          inside = true
          return false
        },
        mouseleave() {
          inside = false
          clear()
          return false
        },
        mousedown(view, event) {
          return handleMouseDown(view, event)
        },
        click(view, event) {
          handleClick(view, event)
          return false // the caret stays where the click put it
        }
      }
    },
    view(editorView) {
      currentView = editorView
      const onKey = (e: KeyboardEvent): void => {
        if (e.metaKey === meta) return
        meta = e.metaKey
        if (!meta) clear()
        else if (inside && currentView) scan(currentView, lastX, lastY)
      }
      const onBlur = (): void => {
        if (!meta) return
        meta = false
        clear()
      }
      window.addEventListener('keydown', onKey)
      window.addEventListener('keyup', onKey)
      window.addEventListener('blur', onBlur)
      return {
        destroy() {
          window.removeEventListener('keydown', onKey)
          window.removeEventListener('keyup', onKey)
          window.removeEventListener('blur', onBlur)
          currentView = null
        }
      }
    }
  })
}
