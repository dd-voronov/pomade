---
doc: docs/modules/editor/editor-links.md
audience: engineers, product
holds: links in the editor — plain paths and URLs, [[wikilinks]], markdown links; one resolution chain, routing, the link popover, the missing-target note, the ambiguity picker, the image chip
kind: reference
---

# Editor links — open paths, wikilinks, markdown links and URLs

**Module:** `editor` (shares `terminal`) · **UI:** an underline under a link while Cmd is held (muted and
dashed for a missing target); the link popover; the "No file at …" note; the "N files named …" picker ·
**Code:** `src/renderer/modules/editor/editor-links.ts` (scanner glue, href normalization, the one
resolver `resolveRegionOutcome`, `openEditorLinkRegion`), `cm-editor-links.ts` (Raw + Live engine),
`pm-editor-links.ts` (Rendered engine), `useEditorLinkNav.ts` (resolution bases, surface state,
`useStableLinkNav`), `EditorLinkPopover.tsx` (popover and note), `EditorLinkPicker.tsx`,
`image-chip.ts` (the image chip, `openImage`), and the terminal stack it reuses:
`src/renderer/modules/terminal/term-links.ts` (scanner), `term-link-open.ts` (resolver and router) ·
**e2e:** `editor-links.spec.ts`, `editor-link-feedback.spec.ts`, `editor-live-links.spec.ts`,
`editor-links.unit.test.ts`

## What it does

The editor opens links the way the terminal does ([file-and-url-links.md](../terminal/file-and-url-links.md)),
with one rule for every link kind:

- **Cmd+hover** underlines the links on the line under the pointer, in Raw, Live and Rendered: solid when the
  target exists, muted and dashed (`--text-muted`) when a local link names a path that is not there.
- **Cmd+click** opens the target, in all three views; on a missing target it shows the note (below).
- **A plain click** places the caret, and in Live and Rendered also opens the **link popover** for the link
  under it. Raw is the source view: a plain click there is only the caret. A bare word that names a file
  (`README`, `role`) is a link to Cmd only: Cmd+hover underlines it and Cmd+click opens it, but a plain click
  never opens its popover (`opensPopoverOnClick`).

A prose word that merely looks like a file is not a link: never underlined, no popover, no note. The same
layer runs in all three views; Raw and Live share one CodeMirror extension, Rendered has a ProseMirror twin.

## Link kinds

Three kinds sit side by side on a line (`scanLineRegions`); wikilink and markdown-link spans mask the plain
scanner so one link is never detected twice.

- **Plain paths and URLs**: the terminal scanner verbatim (workspace-relative paths, `./` and `../`
  paths, absolute and `~/` paths, bare filenames, extension-less stems, `http(s)` URLs, with an optional
  `:line`).
- **`[[wikilinks]]`**: Obsidian semantics. `|alias` and `#heading` are stripped and the target is reduced to
  its basename; an extension-less target means a markdown file (stem lookup); no minimum length.
- **Markdown `[text](href)` links** (images `![…]` excluded): the destination is explicit and never guessed
  at. `http(s)` is a URL; `file://` is its decoded absolute path (a remote host is not a file link); any
  other scheme (`mailto:`, `obsidian:`) and a bare `#anchor` are inert; otherwise `?query` and
  `#fragment` are dropped and percent-escapes decoded (`my%20note.md` names `my note.md`), and the path is
  looked up like a plain path (below). The link text is never read as a path: `[guide docs](x.md)` opens
  `x.md`.
- **Globs.** A path holding `*` names the folder before its first `*`, minus the partial segment
  (`a/b/*/c.md` → `a/b/`, `a/*/` → `a/`), looked up like any path and only ever a folder. Nothing left
  (`*.md`) is not a link.

## Resolution and routing

Every kind resolves through one chain, the terminal resolver's `resolveCandidate` (`resolveRegionOutcome` in
`editor-links.ts`): `/abs` and `~/…` stand alone; a relative path tries the doc's own folder, the project
root, the workspace root, then the workspace index by its tail (files, then folders); a bare name or stem
goes to the name index. The bases are read fresh at each hover or click (`useEditorLinkNav.ts`); an unsaved
Untitled doc uses the project root, an outside-workspace doc its own absolute folder. Results are cached
(positive about 5 s, negative about 30 s); an explicit click (Cmd+click, the popover's Open) resolves fresh.

**Missing targets.** A region resolves to a found target, a missing one, or nothing. Missing is reported
only for links that clearly name a local path: a markdown link's path, a wikilink, a glob's folder, and a
plain token that is anchored (`/`, `~/`, `./`, `../`) or slashed and ending in an extension or `/`
(`isPathShaped`). A bare name (`notes.md`), a stem, or a slashed word (`and/or`) that finds nothing stays
plain text.

Resolved links route exactly like terminal links (`routeProbe` in `term-link-open.ts`; a web link goes
through `openWebLink`, which reads the click's Cmd and Shift keys — `activateResolved(resolved, gesture)`):

| Target | Action |
|---|---|
| URL (`http(s)`) | where web links open — a browser tab of the active project, or the default browser, by the *Web links open in* setting; Cmd+Shift+click opens it in the other one ([browser tabs](../browser/browser-tabs.md), [settings](../core/settings.md) "Browser") |
| file in the active project | doc tab, revealed in the file tree; an `.html` / `.htm` file opens as its page ([local html files](../browser/local-html-files.md)), or as text when the link has a `:line` |
| file elsewhere in the workspace | doc tab here with the orange "Outside this project" mark |
| file outside the workspace | doc tab keyed on the absolute path, red "Outside the workspace" mark |
| a picture (`PICTURE_EXTS`), inside or outside the workspace | picture tab ([pictures](./pictures.md)); an `.svg` with a `:line` opens its text at that line |
| binary container inside the workspace (zip, pdf, …) | Reveal in Finder |
| binary or oversize file outside the workspace | doc tab showing the refusal panel with Reveal in Finder |
| folder in the active project | reveal in the tree (Files) |
| any other folder | Reveal in Finder |

A `:line` suffix jumps to that line ([editing-modes.md](./editing-modes.md), reading position).

**Ambiguity.** A wikilink basename or bare name that exists in several places opens a menu instead of
guessing: header "N files named “name”", one row per file (name and folder). The pick opens that file through
the same router. Esc closes it.

**The missing-target note.** Cmd+click, or the popover's **Open**, on a missing target shows "No file at
<path>" ("No folder at <path>" for a folder or glob) in the shared tooltip bubble, under the clicked line at
the click (testid `editor-link-missing`). The next mousedown, key or wheel closes it. Never a tab, never a
toast.

## Cost model

Scanning is scoped to the one line under the pointer; the layer is inert while Cmd is up (no scan, no probe);
a document edit clears the underline; Cmd released, the pointer leaving, or the window blurring clears it
too. A Cmd+click on a link-shaped token that was never hovered resolves on the spot, then routes. A plain click
resolves only the link under it.

## The link popover

A plain click on a link in Live or Rendered — markdown link, wikilink, URL, or a path-like plain token (a `/`,
an extension or a `*`) that resolves or names a missing path; never a bare word — places the caret and opens the popover under the click (`EditorLinkPopover.tsx`,
testid `link-popover`): the target as written (`link-popover-url`: the href, the wikilink's inner text, or the
token) and **Open** (`link-popover-open`). It takes no focus, so typing goes on in the document and closes it;
a click elsewhere, the wheel or Esc closes it too. A double click or a range selection never opens it.

- **Live:** the target is editable; Enter writes it back as one isolated undo step (re-verified against the
  live buffer first). A markdown URL is never edited inline in the buffer.
- **Rendered:** read-only (muted text). Editing a link's target there would go through the serializer.
- **Open** writes an edit (Live), then opens the target through `openEditorLinkRegion` — the same path as
  Cmd+click: file → tab, folder → Files, missing → the note, several matches → the picker.

## Image chip

`![alt](target)` shows as the chip `🖼 name` in Live and Rendered; a click on it goes through `openImage` (`image-chip.ts`), which resolves the destination with the one resolver above (fresh, no cache) and then: a picture opens in the
[picture popup](./pictures.md), and in a tab with Cmd; an `http(s)` destination opens where web links open (`openWebLink`; Cmd+Shift+click opens the other place); any other file, a folder or several matches do what a link does; a missing file
shows the note `No file at <path>` at the click. Raw shows no chip. Full behavior: [pictures.md](./pictures.md) "Image chips".

## Test hook

`window.__pomadeEditorLinkResolve[tabId](text)` answers whether a line of text holds a link that resolves in
that doc's context (a missing target counts as not resolving).

Tickets: T-184, T-198, T-335, T-336, T-366, T-369, T-378, E-020, E-055.
