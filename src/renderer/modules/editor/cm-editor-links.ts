// Pomade T-184 — CodeMirror 6 link layer, shared by RAW and LIVE editors.
//
// Terminal parity (E-020 / T-092): Cmd+hover underlines links that resolve (solid) and local links
// whose target is missing (muted, dashed — they read as a path before the click); a token that is
// merely word-shaped is never decorated. Cmd+click opens through the terminal router, or shows the
// "No file at …" note at the click. The hover layer is INERT while Cmd is up — the mousemove
// handler early-returns, so editor typing latency and idle hovering pay nothing.
//
// A plain click places the caret (CodeMirror's own mousedown); with `popover` on (Live), the click
// that follows also opens the link popover for the link under it. Raw leaves plain clicks alone —
// it is the source view.
//
// Cost model (the Owner, explicit): scanning is scoped to the ONE line under the pointer; resolution
// goes through the terminal resolver's cache (POSITIVE ~5 s / NEGATIVE ~30 s); a doc edit clears
// the decorations (so there is no per-keystroke work); and nothing probes a line the pointer never
// Cmd+hovers.

import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { isolateHistory } from '@codemirror/commands'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type PluginValue
} from '@codemirror/view'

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
import type { BlockLink } from './assets/block-link'
import { blockPlace, toBlock } from './assets/live-blocks'
import { focusView } from './cm-focus'

/** A resolved, on-screen link range in DOC coordinates, kept for click hit-testing. */
interface ActiveLink {
  from: number
  to: number
  region: LineLinkRegion
  outcome: NonNullable<RegionOutcome>
}

const linkMark = Decoration.mark({ class: 'cm-editorLink' })
const missingLinkMark = Decoration.mark({ class: 'cm-editorLink cm-editorLink-missing' })

// Decorations live in a StateField driven by effects — the resolve step is async, so the plugin
// dispatches an effect when a line's probes come back. A doc change clears them (the layer must
// never survive an edit as a stale underline, and this is also what keeps it silent while typing).
const setLinkDeco = StateEffect.define<DecorationSet>()
const clearLinkDeco = StateEffect.define<null>()

const linkDecoField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = tr.docChanged ? Decoration.none : deco.map(tr.changes)
    for (const e of tr.effects) {
      if (e.is(setLinkDeco)) next = e.value
      else if (e.is(clearLinkDeco)) next = Decoration.none
    }
    return next
  },
  provide: (f) => EditorView.decorations.from(f)
})

const linkBaseTheme = EditorView.baseTheme({
  '.cm-editorLink': { textDecoration: 'underline', cursor: 'pointer' },
  '.cm-editorLink-missing': {
    textDecorationStyle: 'dashed',
    textDecorationColor: 'var(--text-muted)'
  }
})

/** The click point plus the clicked line's box (the missing-target note sits under it). */
function linkPoint(view: EditorView, pos: number, x: number, y: number): LinkPoint {
  const c = view.coordsAtPos(pos)
  return { x, y, top: c?.top ?? y - 8, bottom: c?.bottom ?? y + 8 }
}

/** The region on `pos`'s line that covers `pos` (link ends inclusive, like the hover hit-test). */
function regionAt(view: EditorView, pos: number): { lineFrom: number; text: string; region: LineLinkRegion } | null {
  const line = view.state.doc.lineAt(pos)
  const region = scanLineRegions(line.text).find((r) => pos >= line.from + r.from && pos <= line.from + r.to)
  return region ? { lineFrom: line.from, text: line.text, region } : null
}

export interface EditorLinksOptions {
  /** A plain click on a link opens the link popover (Live). Raw leaves it off. */
  popover?: boolean
}

/**
 * The shared CM link extension. Pass the host's `EditorLinkNav` (doc resolution bases, the
 * ambiguity picker, the popover and the missing-target note). Returns the decoration field, the
 * interaction plugin, the click handlers and the base theme.
 */
export function editorLinks(nav: EditorLinkNav, options: EditorLinksOptions = {}): Extension {
  const plugin = ViewPlugin.fromClass(
    class implements PluginValue {
      private meta = false
      private inside = false
      private seq = 0
      private lastLineFrom = -1
      private lastX = 0
      private lastY = 0
      private active: ActiveLink[] = []
      private clickSeq = 0

      constructor(private readonly view: EditorView) {
        window.addEventListener('keydown', this.onKey)
        window.addEventListener('keyup', this.onKey)
        window.addEventListener('blur', this.onBlur)
        view.scrollDOM.addEventListener('mousemove', this.onMove)
        view.scrollDOM.addEventListener('mouseenter', this.onEnter)
        view.scrollDOM.addEventListener('mouseleave', this.onLeave)
      }

      destroy(): void {
        window.removeEventListener('keydown', this.onKey)
        window.removeEventListener('keyup', this.onKey)
        window.removeEventListener('blur', this.onBlur)
        this.view.scrollDOM.removeEventListener('mousemove', this.onMove)
        this.view.scrollDOM.removeEventListener('mouseenter', this.onEnter)
        this.view.scrollDOM.removeEventListener('mouseleave', this.onLeave)
      }

      // Cmd tracking. Releasing Cmd clears the affordance immediately; pressing it while the
      // pointer is already parked over this pane re-scans the parked line (a stationary press must
      // still underline — the terminal's T-092 "wiggle to wake" lesson). Gated on `inside` so a
      // hidden pane (display:none, never entered) never probes on a global Cmd keydown.
      private onKey = (e: KeyboardEvent): void => {
        if (e.metaKey === this.meta) return
        this.meta = e.metaKey
        if (!this.meta) this.clear()
        else if (this.inside) this.scan(this.lastX, this.lastY)
      }
      // A blurred window never delivers the keyup, so treat blur as "Cmd released".
      private onBlur = (): void => {
        if (!this.meta) return
        this.meta = false
        this.clear()
      }

      private onEnter = (): void => {
        this.inside = true
      }
      private onLeave = (): void => {
        this.inside = false
        this.clear()
      }

      private onMove = (e: MouseEvent): void => {
        this.lastX = e.clientX
        this.lastY = e.clientY
        if (!this.meta) return // INERT while Cmd is up — no scan, no probe.
        this.scan(e.clientX, e.clientY)
      }

      // Scan + resolve the ONE line under (x, y). Re-scanning the same line is skipped (the pointer
      // sweeping within a line must not re-probe); a fresh line bumps `seq` so a stale async reply
      // for the previous line is discarded on arrival, and drops the previous line's underlines at
      // once — they belong to a line the pointer has left, so they never wait out the new line's probes.
      private scan(x: number, y: number): void {
        const pos = this.view.posAtCoords({ x, y })
        if (pos == null) {
          this.clear()
          return
        }
        const line = this.view.state.doc.lineAt(pos)
        if (line.from === this.lastLineFrom) return
        this.lastLineFrom = line.from
        const mySeq = ++this.seq
        const regions = scanLineRegions(line.text)
        if (regions.length === 0) {
          this.publish(mySeq, [])
          return
        }
        this.dropDeco()
        const ctx = nav.getContext()
        void Promise.all(
          regions.map(async (r) => ({ r, outcome: await resolveRegionOutcome(r, ctx) }))
        ).then((results) => {
          if (mySeq !== this.seq || !this.meta) return // superseded, or Cmd released mid-probe
          const active: ActiveLink[] = []
          for (const { r, outcome } of results) {
            if (!outcome) continue // not a link (a word that only looked like one) ⇒ never underlined
            active.push({ from: line.from + r.from, to: line.from + r.to, region: r, outcome })
          }
          this.publish(mySeq, active)
        })
      }

      private publish(mySeq: number, active: ActiveLink[]): void {
        if (mySeq !== this.seq) return
        this.active = active
        // `true` sorts the ranges: wikilink / markdown-link regions are collected before plain
        // candidates, so the list is not in document order and CM requires sorted decoration ranges.
        const deco = active.length
          ? Decoration.set(
              active.map((a) => ('found' in a.outcome ? linkMark : missingLinkMark).range(a.from, a.to)),
              true
            )
          : Decoration.none
        this.view.dispatch({ effects: setLinkDeco.of(deco) })
      }

      private clear(): void {
        this.seq++
        this.lastLineFrom = -1
        this.dropDeco()
      }

      private dropDeco(): void {
        if (this.active.length === 0 && this.view.state.field(linkDecoField).size === 0) return
        this.active = []
        this.view.dispatch({ effects: clearLinkDeco.of(null) })
      }

      // Cmd+mousedown activates a link and consumes the event (so the caret never moves); a plain
      // mousedown is left entirely to CodeMirror (caret/selection). A Cmd+click over a link found
      // by the current hover fires immediately; anything else link-shaped — a missing target from
      // the hover, or a token never hovered — resolves fresh on the spot and opens or shows the note.
      handleMouseDown(e: MouseEvent): boolean {
        if (!e.metaKey) return false
        const pos = this.view.posAtCoords({ x: e.clientX, y: e.clientY })
        if (pos == null) return false
        const at = linkPoint(this.view, pos, e.clientX, e.clientY)
        const hit = this.active.find((a) => pos >= a.from && pos <= a.to)
        if (hit && 'found' in hit.outcome) {
          e.preventDefault()
          activateEditorLink(hit.outcome.found, at.x, at.y, nav.onAmbiguous, e)
          return true
        }
        const region = hit?.region ?? regionAt(this.view, pos)?.region
        if (!region) return false // Cmd+click on non-link text ⇒ leave the caret to CodeMirror
        e.preventDefault()
        void openEditorLinkRegion(region, nav, at, e)
        return true
      }

      // Plain click (after CodeMirror placed the caret): open the link popover for the link under
      // the pointer. A markdown link, a wikilink and a URL always get it; a path-like plain token
      // only when it resolves or names a missing path; a bare word never (`opensPopoverOnClick`).
      // A double click (word selection) or a drag (a range) is editing, never a popover.
      handleClick(e: MouseEvent): void {
        if (!options.popover || e.metaKey || e.button !== 0 || e.detail > 1) return
        if (!this.view.state.selection.main.empty) return
        const pos = this.view.posAtCoords({ x: e.clientX, y: e.clientY })
        if (pos == null) return
        const found = regionAt(this.view, pos)
        if (!found || !opensPopoverOnClick(found.region)) return
        const { lineFrom, text, region } = found
        const at = linkPoint(this.view, pos, e.clientX, e.clientY)
        const target = text.slice(region.targetFrom, region.targetTo)
        const from = lineFrom + region.targetFrom
        const to = lineFrom + region.targetTo
        const view = this.view
        const link = { from: lineFrom + region.from, to: lineFrom + region.to }
        const place = region.kind === 'wikilink' ? null : blockPlace(view.state, link)
        const source = view.state.sliceDoc(link.from, link.to)
        const show = (): void =>
          nav.onPopover({
            at,
            kind: region.kind,
            target,
            // Re-verified against the live doc: the buffer may have changed under the open popover.
            apply: (next) => {
              if (next === target || view.state.sliceDoc(from, to) !== target) return
              view.dispatch({
                changes: { from, to, insert: next },
                annotations: isolateHistory.of('full'),
                userEvent: 'input.replace'
              })
            },
            ...(place && {
              toBlock: (block: BlockLink) => {
                if (view.state.sliceDoc(link.from, link.to) !== source) return
                view.dispatch({
                  changes: toBlock(view.state, place, region.kind === 'markdown' ? { from, to } : null, block),
                  annotations: isolateHistory.of('full'),
                  userEvent: 'input.replace'
                })
              }
            }),
            focusEditor: () => focusView(view)
          })
        const mySeq = ++this.clickSeq
        if (region.kind !== 'plain' || ('candidate' in region && region.candidate.kind === 'url')) {
          show()
          return
        }
        const doc = view.state.doc
        void resolveRegionOutcome(region, nav.getContext()).then((outcome) => {
          // A later click, or an edit since this one, makes this popover stale.
          if (outcome && mySeq === this.clickSeq && view.state.doc === doc) show()
        })
      }
    }
  )

  const clickHandler = EditorView.domEventHandlers({
    mousedown(e, view) {
      const value = view.plugin(plugin)
      return value ? value.handleMouseDown(e) : false
    },
    click(e, view) {
      view.plugin(plugin)?.handleClick(e)
      return false // the caret stays where the click put it
    }
  })

  return [linkDecoField, plugin, clickHandler, linkBaseTheme]
}
