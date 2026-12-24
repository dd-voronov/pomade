// Pomade T-184 — EDITOR link detection, the engine-agnostic core.
//
// The editor gets the terminal's Cmd+click stack (E-020 / T-086 / T-092) as SHARED infrastructure:
// this module imports the terminal module's scanner (`term-links.ts`) and resolver/router
// (`term-link-open.ts`) DIRECTLY and never re-implements them (locked decision — extraction of a
// neutral `links/` home is deferred to the P-025 queue, so terminal-owned files are imported in
// place, not moved). Everything here is pure and synchronous EXCEPT the resolve calls (async,
// cached in the terminal resolver) — so it is cheap enough to run per hovered line and testable by
// reading.
//
// Three link kinds live side by side on a line:
//   • PLAIN paths / URLs — found by the terminal `scanCandidates` scanner verbatim (bare ws paths,
//     `./` relative, absolute, `~/`, bare filenames, extension-less stems, http(s)).
//   • `[[wikilinks]]` — Obsidian semantics: strip `|alias` and `#heading`, the target is a basename
//     ("link by basename" is the vault convention), `.md` implied when extension-less. Resolved
//     through the SAME resolver via a synthetic `LinkCandidate` (stem ⇒ findByStem / .md implied,
//     with-extension ⇒ findByName), so unique ⇒ open, several ⇒ picker.
//   • markdown `[text](href)` links — the destination is EXPLICIT, so the link text is never guessed
//     at: an http(s) href is a URL, anything else is a filesystem path (`file://` included) looked
//     up exactly like a bare path — the doc's folder, the project root, the workspace root, then the
//     workspace suffix index (`resolveRegionOutcome`). The whole `[text](href)` span is one region,
//     and it masks the plain scanner (which would otherwise see the href as a token glued to the
//     surrounding `)` / `**` markup).
//
// One resolver answers every kind (`resolveRegionOutcome`): a found target, a MISSING one (a link
// that clearly names a local path but finds nothing — the editor says so at the click, and draws a
// muted dashed underline while Cmd is held), or nothing (prose that merely looked like a file). A
// path holding `*` is a glob: it names the folder up to its first `*` (`a/b/*/c.md` → `a/b/`).

import type { LinkGesture } from '@shared/browser'
import type { BlockLink } from './assets/block-link'
import { scanCandidates, type LinkCandidate } from '../terminal/term-links'
import {
  activateResolved,
  resolveCandidate,
  type LinkContext,
  type ResolvedLink
} from '../terminal/term-link-open'

// Re-export the resolver surface the CM extension / PM plugin consume, so the two editor engines
// import their whole link vocabulary from this one module (the single shared-consumer seam).
export {
  resolveCandidate,
  activateResolved,
  activatePickedMatch
} from '../terminal/term-link-open'
export type { LinkContext, ResolvedLink } from '../terminal/term-link-open'
export type { LinkCandidate } from '../terminal/term-links'

/** A `[[…]]` run: brackets excluded from `[^[\]\n]` so nested brackets never over-match. Mirrors
 *  the visual-only `WIKILINK_RE` in cm-theme.ts / md-config.ts (kept in lock-step by shape). */
const WIKILINK_RE = /\[\[[^[\]\n]+\]\]/g

/** An inline markdown link `[text](href "title")`, NOT an image (`![…]`, excluded by the lookbehind).
 *  Group 1 = the destination: `<…>` (may hold spaces) or a bare run that may contain one level of
 *  balanced parentheses (`a_(b).md`), per CommonMark. An optional `"title"` / `'title'` is allowed. */
const MD_LINK_RE =
  /(?<!!)\[[^\]\n]*\]\(\s*(<[^>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g

/** A trailing file extension: letter-initial, ≤8 chars — the same shape `term-links.BARE_FILE_RE`
 *  accepts, so `note.md`/`image.png` read as extensioned while `1.5` / a bare word do not. */
const EXT_RE = /\.[A-Za-z][A-Za-z0-9]{0,7}$/

/**
 * The disambiguation popover request for a wikilink basename / bare name that exists in several
 * places. EditorPane owns the React popover (built on the design-system primitives, the terminal
 * picker being inline-and-terminal-specific rather than a standalone component); the CM extension
 * and PM plugin only ASK for it via a callback carrying this.
 */
export interface EditorLinkPickerState {
  x: number
  y: number
  name: string
  matches: string[]
  line?: number
}

/** Obsidian wikilink target: strip `|alias`, then `#heading`, then reduce to the BASENAME (the
 *  vault "link by basename" convention). `null` when nothing resolvable remains. */
export function wikilinkTarget(inner: string): string | null {
  const stripped = inner.split('|')[0].split('#')[0].trim()
  if (!stripped) return null
  const base = stripped.slice(stripped.lastIndexOf('/') + 1)
  return base || null
}

/** Turn a wikilink target into a resolver `LinkCandidate`. Extension-less ⇒ `stem` (resolves via
 *  the workspace stem index — `.md` implied, plus exact-name files like `LICENSE`); with an
 *  extension ⇒ `path` (a bare filename, resolved against the doc/project/ws bases then `findByName`).
 *  No 4-char minimum — a wikilink target is an explicit reference, not a scraped prose word. */
export function wikilinkCandidate(target: string, start: number, end: number): LinkCandidate {
  return { start, end, target, kind: EXT_RE.test(target) ? 'path' : 'stem' }
}

/** What a markdown link destination points at, before touching the disk. */
export type HrefTarget = { kind: 'url'; url: string } | { kind: 'path'; path: string }

/**
 * Normalize a markdown link destination: unwrap `<…>`; http(s) ⇒ URL; `file://` ⇒ its decoded
 * absolute path; any other scheme (`mailto:`, `obsidian:` …) or a pure `#anchor` ⇒ not a file link
 * (null); otherwise a path with its `?query` / `#fragment` dropped and percent-escapes decoded
 * (`my%20note.md` names `my note.md`). Pure — shared by the Cmd+click layer and the Live popover's
 * Open.
 */
export function normalizeHref(raw: string): HrefTarget | null {
  let href = raw.trim()
  if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1).trim()
  if (!href || href.startsWith('#')) return null
  if (/^https?:\/\//i.test(href)) return { kind: 'url', url: href }
  if (/^file:/i.test(href)) {
    try {
      const url = new URL(href)
      if (url.host && url.host !== 'localhost') return null // a remote host is not a local file
      const path = decodeURIComponent(url.pathname)
      return path ? { kind: 'path', path } : null
    } catch {
      return null
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return null
  const cut = href.search(/[?#]/)
  if (cut >= 0) href = href.slice(0, cut)
  if (!href) return null
  try {
    href = decodeURIComponent(href)
  } catch {
    /* a stray `%` — keep the literal text */
  }
  return { kind: 'path', path: href }
}

/** Which detector produced a region — decides how its target is read and edited. */
export type LinkRegionKind = 'markdown' | 'wikilink' | 'plain'

/** One link region within a single line's text: `[from, to)` are 0-based offsets INTO that line's
 *  text (not doc positions — each engine maps them to its own coordinate space). A region is either
 *  a scanned `candidate` (plain token / wikilink) or a markdown link's explicit `href`.
 *  `[targetFrom, targetTo)` is the part of the source that names the target — the href (as written,
 *  `<…>` included; empty for `[text]()`), the wikilink's inner text, or the whole plain token — the
 *  range the Live link popover edits. */
export type LineLinkRegion = {
  from: number
  to: number
  kind: LinkRegionKind
  targetFrom: number
  targetTo: number
} & ({ candidate: LinkCandidate } | { href: string })

/** A local link that names a path but finds nothing on disk. `folder` = the path names a folder
 *  (a glob's folder, or a trailing `/`), so the note reads "No folder at …". */
export interface MissingLink {
  path: string
  folder: boolean
}

/** What one region resolves to: a found target, a missing local target, or `null` — not a link. */
export type RegionOutcome = { found: ResolvedLink } | { missing: MissingLink } | null

/** The folder a glob path names: everything before the first `*`, minus the partial segment
 *  after the last `/` (so `a/b/` + `*` + `/c.md` → `a/b/`, and `a/b*` → `a/`). `null` when nothing
 *  is left (`*.md`). */
export function globFolder(path: string): string | null {
  const star = path.indexOf('*')
  if (star < 0) return null
  const head = path.slice(0, star)
  const folder = head.slice(0, head.lastIndexOf('/') + 1)
  return folder || null
}

/**
 * Whether a plain token is path-shaped enough that finding nothing is news worth reporting. Prose
 * is full of slashed and dotted words (`and/or`, `e.g.`, `Node.js`), so a bare token qualifies only
 * when it is unmistakably a path: anchored (`/`, `~/`, `./`, `../`), or slashed AND ending in a file
 * extension or a `/`. A bare name (`notes.md`) and an extension-less stem never do — those stay
 * silent, exactly like any prose word.
 */
export function isPathShaped(target: string): boolean {
  if (/^(\/|~\/|\.\.?\/)/.test(target)) return true
  if (!target.includes('/')) return false
  return target.endsWith('/') || EXT_RE.test(target)
}

/**
 * Whether a plain click on this region opens the link popover. A markdown link, a wikilink, a URL
 * and a path-like token (a `/`, a file extension or a `*`) do; a bare word does not, even when the
 * workspace holds a file of that name (`README`, `role`) — prose is full of such words, so only
 * Cmd+click opens one.
 */
export function opensPopoverOnClick(region: LineLinkRegion): boolean {
  return !('candidate' in region && region.kind === 'plain' && region.candidate.kind === 'stem')
}

/** The lookup a region asks for: a URL, or a path candidate plus what to report when it is missing. */
type Lookup =
  | { url: string }
  | { cand: LinkCandidate; missing: MissingLink | null; folderOnly: boolean }
  | null

function lookupOf(region: LineLinkRegion): Lookup {
  let cand: LinkCandidate
  let explicit: boolean // a markdown href / wikilink names its target on purpose
  if ('href' in region) {
    const target = normalizeHref(region.href)
    if (!target) return null
    if (target.kind === 'url') return { url: target.url }
    cand = { start: region.from, end: region.to, target: target.path, kind: 'path' }
    explicit = true
  } else {
    cand = region.candidate
    if (cand.kind === 'url') return { url: cand.target }
    explicit = region.kind === 'wikilink'
  }
  if (cand.kind === 'path' && cand.target.includes('*')) {
    const folder = globFolder(cand.target)
    if (!folder) return null
    return {
      cand: { start: cand.start, end: cand.end, target: folder, kind: 'path' },
      missing: { path: folder, folder: true },
      folderOnly: true
    }
  }
  const reportable = explicit || (cand.kind === 'path' && isPathShaped(cand.target))
  return {
    cand,
    missing: reportable ? { path: cand.target, folder: cand.target.endsWith('/') } : null,
    folderOnly: false
  }
}

/**
 * Resolve one region through the ONE lookup chain every kind shares (`resolveCandidate`: absolute
 * and `~/` paths stand alone; a relative one tries the doc's folder, the project root, the
 * workspace root, then the workspace suffix/name indexes). `bypassCache` is for explicit clicks — a
 * fresh intent must not be answered by a negative cached from an earlier hover.
 */
export async function resolveRegionOutcome(
  region: LineLinkRegion,
  ctx: LinkContext,
  opts?: { bypassCache?: boolean }
): Promise<RegionOutcome> {
  const lookup = lookupOf(region)
  if (!lookup) return null
  if ('url' in lookup) return { found: { kind: 'url', url: lookup.url } }
  const resolved = await resolveCandidate(lookup.cand, ctx, opts)
  const usable =
    resolved && !(lookup.folderOnly && resolved.kind === 'path' && resolved.probe.isFile) ? resolved : null
  if (usable) return { found: usable }
  return lookup.missing ? { missing: lookup.missing } : null
}

/** Resolve one region to an openable target, or null (missing or not a link). */
export async function resolveRegion(region: LineLinkRegion, ctx: LinkContext): Promise<ResolvedLink | null> {
  const outcome = await resolveRegionOutcome(region, ctx)
  return outcome && 'found' in outcome ? outcome.found : null
}

/**
 * Every link-shaped region on ONE line of text — wikilinks, markdown links and plain paths — in
 * order of kind (callers sort when they need document order). Wikilinks and markdown links are
 * scanned first and their spans MASK the plain scanner: `scanCandidates` treats `[`/`(` as token
 * delimiters, so `[[Knowledge/foo.md]]` would otherwise ALSO surface `Knowledge/foo.md`, and
 * `**[x](../a.md)**` would surface `../a.md)**` — double (or garbled) detections. A plain candidate
 * overlapping either span is therefore dropped; the bracketed region owns that range. A markdown
 * link inside a wikilink span (`[[a](b)]]` is not a thing) is never produced. An empty destination
 * (`[text]()`) is still a region — it resolves to nothing, but the Live popover offers to fill it.
 *
 * Pointer-line-scoped by construction (the caller passes only the hovered line's text) — no
 * whole-document scan, and the async resolver cache dedups repeat probes.
 */
export function scanLineRegions(text: string): LineLinkRegion[] {
  const regions: LineLinkRegion[] = []
  const masked: { from: number; to: number }[] = []
  const overlapsMask = (from: number, to: number): boolean =>
    masked.some((w) => from < w.to && to > w.from)

  WIKILINK_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = WIKILINK_RE.exec(text)) !== null) {
    const from = m.index
    const to = from + m[0].length
    masked.push({ from, to })
    const target = wikilinkTarget(m[0].slice(2, -2))
    if (target) {
      regions.push({
        from,
        to,
        kind: 'wikilink',
        targetFrom: from + 2,
        targetTo: to - 2,
        candidate: wikilinkCandidate(target, from, to)
      })
    }
  }

  MD_LINK_RE.lastIndex = 0
  while ((m = MD_LINK_RE.exec(text)) !== null) {
    const from = m.index
    const to = from + m[0].length
    if (overlapsMask(from, to)) continue
    masked.push({ from, to })
    // The destination group sits right after the `](` (and any spaces) that close the text.
    const open = text.indexOf('](', from) + 2
    const targetFrom = m[1] ? text.indexOf(m[1], open) : open
    regions.push({ from, to, kind: 'markdown', targetFrom, targetTo: targetFrom + m[1].length, href: m[1] })
  }

  for (const cand of scanCandidates(text)) {
    if (overlapsMask(cand.start, cand.end)) continue
    regions.push({
      from: cand.start,
      to: cand.end,
      kind: 'plain',
      targetFrom: cand.start,
      targetTo: cand.end,
      candidate: cand
    })
  }
  return regions
}

/**
 * The region a link popover's (possibly edited) target text names, read the way its kind reads
 * it: a markdown destination, a wikilink's inner text, or a plain token. `null` when the text no
 * longer names anything.
 */
export function regionFromTarget(kind: LinkRegionKind, text: string): LineLinkRegion | null {
  if (kind === 'markdown') {
    return { from: 0, to: text.length, kind, targetFrom: 0, targetTo: text.length, href: text }
  }
  const source = kind === 'wikilink' ? `[[${text}]]` : text
  return scanLineRegions(source).find((r) => r.kind === kind) ?? null
}

/**
 * Act on a resolved editor link at screen point `(x, y)`. Ambiguous ⇒ ask the owner to open the
 * picker there; everything else ⇒ the terminal router VERBATIM (`activateResolved` → `routeProbe`:
 * doc tab + tree reveal inside the active project, orange outside-badge elsewhere in the workspace,
 * Finder for dirs / non-editor files, absolute outside-workspace paths as T-106 doc tabs, URLs to
 * where web links open, by `gesture`). No fifth open-tab copy is hand-rolled here (T-170).
 */
export function activateEditorLink(
  resolved: ResolvedLink,
  x: number,
  y: number,
  onAmbiguous: (picker: EditorLinkPickerState) => void,
  gesture?: LinkGesture
): void {
  if (resolved.kind === 'ambiguous') {
    onAmbiguous({
      x,
      y,
      name: resolved.name,
      matches: resolved.matches,
      ...(resolved.line !== undefined ? { line: resolved.line } : {})
    })
    return
  }
  activateResolved(resolved, gesture)
}

/** A click point on a link: the pointer (`x`, `y`) and the clicked line's box (`top`, `bottom`),
 *  so a note can sit right under the line at the click. */
export interface LinkPoint {
  x: number
  y: number
  top: number
  bottom: number
}

/** The link popover a plain click opens in Live and Rendered: the link's target as written, Open,
 *  and — where the engine can write it back — an editable target. */
export interface EditorLinkPopoverState {
  at: LinkPoint
  kind: LinkRegionKind
  /** The target as written in the source (markdown href, wikilink inner text, plain token). */
  target: string
  /** Write an edited target back into the doc. Absent ⇒ the popover shows the target read-only. */
  apply?: (next: string) => void
  /** Put an image in the link's place, one undo step; absent where a block cannot show. `Show as block` calls it. */
  toBlock?: (link: BlockLink) => void
  /** The target of an image's broken link, to correct by hand: the box takes the keyboard and offers Save
   *  in place of Open. */
  fix?: boolean
  /** Hand focus back to the editor when the popover closes from its own controls. */
  focusEditor: () => void
}

/** The note shown where a link was clicked when its local target is missing. */
export interface EditorLinkNoteState {
  at: LinkPoint
  text: string
}

/** The note's text: "No file at <path>", or "No folder at <path>" for a folder reference. */
export function missingLinkText(missing: MissingLink): string {
  return `No ${missing.folder ? 'folder' : 'file'} at ${missing.path}`
}

/** What the CM extension and the PM plugin both need from their host editor. */
export interface EditorLinkNav {
  /** The doc's resolution bases, read FRESH at hover/click time (project / ws root can change
   *  under a mounted pane): `cwdAbs` = the doc's own directory, then project root, then ws root. */
  getContext: () => LinkContext
  /** Open the ambiguity picker at a screen point. */
  onAmbiguous: (picker: EditorLinkPickerState) => void
  /** Open the link popover (a plain click on a link in Live or Rendered). */
  onPopover: (popover: EditorLinkPopoverState) => void
  /** Show the missing-target note at the click. */
  onMissing: (note: EditorLinkNoteState) => void
}

/**
 * Open what a region names, as an explicit click does — Cmd+click and the popover's Open both come
 * here: resolve fresh (never a stale cached negative), then open the target, or show the
 * missing-target note at the click. A region that is not a link does nothing.
 */
export async function openEditorLinkRegion(
  region: LineLinkRegion,
  nav: EditorLinkNav,
  at: LinkPoint,
  gesture?: LinkGesture
): Promise<void> {
  const outcome = await resolveRegionOutcome(region, nav.getContext(), { bypassCache: true })
  if (!outcome) return
  if ('found' in outcome) activateEditorLink(outcome.found, at.x, at.y, nav.onAmbiguous, gesture)
  else nav.onMissing({ at, text: missingLinkText(outcome.missing) })
}
