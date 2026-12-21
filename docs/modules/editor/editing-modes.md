---
doc: docs/modules/editor/editing-modes.md
audience: engineers, product
holds: the Raw / Live / Rendered / Table views of a doc (and an SVG's picture) — the mode button, the open-mode rule, the Rendered parse-health gate, caret and reading-position preservation across toggles
kind: reference
---

# Raw, live & rendered editing modes — the toggle, the open-mode rule, the parse-health gate, caret preservation

**Module:** `editor` · **UI:** the mode button in the editor header (testid `mode-toggle`) ·
**Code:** `src/renderer/modules/editor/EditorPane.tsx` (orchestration), `useEditorMode.ts`
(toggle, gate, labels), `open-mode.ts` (open-mode rule), `md-roundtrip.ts` (parse-health gate),
`md-config.ts` (shared Milkdown pipeline), `doc-kind.ts` (`isMarkdownPath`, `richKindFor`),
`caret-anchor.ts` (caret bridge + reading-position anchors), `initial-view.ts` (first-paint
position), `useEditorController.ts` (controller registration, restore after a toggle),
`stores/jump-store.ts` (the one-shot caret request), `cm-focus.ts` (keyboard focus for the CodeMirror views),
`stores/viewport-capture.ts` (capture registry), `RawEditor.tsx` / `LiveEditor.tsx` /
`RenderedMarkdown.tsx` · **e2e:** `editor-mode-control.spec.ts`, `editor-roundtrip.spec.ts`,
`editor-toggle-guard.spec.ts`, `editor-md-guard-unsaved.spec.ts`, `editor-render-default.spec.ts`, `editor-toggle-caret.spec.ts`,
`editor-toggle-viewport.spec.ts`, `editor-live-wiring.spec.ts`, `editor-untitled-markdown.spec.ts`,
`editor-viewport-position.spec.ts`, `app-open-file-focus.spec.ts`

## What it does

Markdown edits in three views: **Live** (byte-true CodeMirror decoration layer, see
[live-view.md](./live-view.md)), **Rendered** (Milkdown WYSIWYG, canonicalizing, see
[rendered-view.md](./rendered-view.md)) or **Raw** (CodeMirror source, see [raw-view.md](./raw-view.md)).
CSV edits in **Table** or Raw ([csv-editing.md](./csv-editing.md)). One header button switches Raw ⇄
the doc's RICH view; its label shows the **current** view (`Live`, `Rendered`, `Table` or `Raw`), not the
click target. An SVG's rich view is its picture, labelled `Rendered`; an html file's is its page, whose button is on the browser bar. Files without a rich view (code, plain text, a raster picture) get no button.

**Which rich view a markdown doc gets.** The app setting **"Editing markdown"** (Settings ▸ General ▸
Editor) — *Keep formatting* (default) → Live, *Adjust formatting* → Rendered — picks the rich view for
fresh opens and for toggles the doc has no override for. The ⋯ menu's **"Rich view: Live"** /
**"Rich view: Rendered"** line (label = the current rich view) overrides it per doc and is persisted as
`DocTab.richView`; in a rich view it switches engines in place, in Raw it only changes the toggle's
target. Leaving a rich view records it, so the toggle's return leg — and a relaunch — comes back to the
SAME view. Changing the setting never re-renders open docs.

Three properties hold across everything: every parseable markdown opens in its rich view by default
(the **"New markdown opens as"** setting is the only switch that changes that); the two rich engines
keep opposite, explicit fidelity contracts — **Live changes only the bytes you type**, **Rendered
canonicalizes the whole body of an edited doc on save**; and **your caret and reading position survive
every toggle**.

## Open-mode rule

`initialDocMode(path)` in `open-mode.ts` is the single rule every opener calls (file tree, terminal
links, symlink popover, go-to-path, New doc, Document history's version tab), through `openDocByPath` in
`stores/tabs-store.ts`:

- a `.csv` opens in its **Table** view (a malformed one falls back to raw with its notice);
- an `.html` / `.htm` file opens as its page (`rendered`, [local html files](../browser/local-html-files.md));
- a picture (`PICTURE_EXTS`) opens as a picture (`rendered`, [pictures.md](./pictures.md)); a link with a line to an SVG (`logo.svg:12`) opens it in Raw at that line, as for html;
- any other non-markdown path opens **raw**;
- a markdown path (`.md` `.markdown` `.mdown` `.mkd` `.mdx`, per `MARKDOWN_EXTS`) opens in the rich view
  the "Editing markdown" setting selects (Live under Keep), or **raw** when "New markdown opens as" is Raw.

The settings are read at open time only; restored tabs keep their persisted mode.

The file tree's **Open raw** / **Open rendered** item goes through the same action with
`view: 'raw' | 'rich'`: a new tab opens in that view, an open tab of the file switches to it (leaving a
markdown rich view records `richView`, so the toggle's return leg comes back to it). Which files have
the item is `hasBothViews` in `open-mode.ts` (markdown, CSV, html and SVG; a new type is one entry in its
`BOTH_VIEWS` set, a picture that is no text has none); `otherViewAction(path)` names the item — **Open raw**, or **Open rendered** for
markdown while "New markdown opens as" is Raw. A tab opened rendered that way is exempt from the
raw-default coercion below, once, on its first mount (`markExplicitRich` / `takeExplicitRich`; runtime
only, a restored tab is coerced as before).

- **"New markdown opens as"** (Settings ▸ General ▸ Editor, testid `setting-md-default-mode`; mirrored in
  the editor ⋯ menu as the checkable item **"New md opens: Rich/Raw"**): `Rich` (default; stored as
  `markdownDefaultMode: 'rendered'`) or `Raw`. Under `Raw`, a markdown pane whose tab is in a rich mode is coerced to raw **once, when the
  pane mounts** (`useEditorMode.ts`, after load and settings hydration), restored tabs included. The
  setting never upgrades a raw tab to rich.
- **"Editing markdown"** (testid `setting-md-formatting`): `Keep formatting` / `Adjust formatting`.
- **An Untitled (unsaved) doc is markdown by policy.** A new doc has no filename (`path === ''`);
  `isMarkdownPath('')` returns `true`, so it has the rich view switch, the ⋯ "Rich view" line, prose
  spellcheck in Raw, markdown syntax and the em-dash / mono-pin features from creation, and
  `initialDocMode('')` applies the same two settings as any markdown path. The first Save resolves the
  real extension: a markdown extension keeps everything; any other reclassifies the tab to that kind
  (see [save-and-file-lifecycle.md](./save-and-file-lifecycle.md)).
- A tab's `mode` (`raw` / `live` / `rendered`), its `richView` and its `viewport` persist in the project
  state and survive relaunch.

## The parse-health gate (Rendered only)

The gate applies only when the rich view is **Rendered**. Live needs none: a text editor cannot fail to
display text, so `mode: 'live'` mounts directly and unknown syntax shows as plain text.

Before Milkdown owns a file, Pomade runs the **body** (frontmatter split off and kept verbatim) through a
headless copy of the exact live pipeline (`md-roundtrip.ts` `parsesCleanly`, built from `md-config.ts`) and
checks only that it **parses** (`parse(body) != null`). The text checked is the one the pane is about to
render: the buffer, a recovered unsaved draft ([unsaved-recovery.md](./unsaved-recovery.md)) included, never
the disk copy. The gate runs when a tab opens in Rendered and on an explicit toggle (below). Parseable →
Rendered. Unparseable, or the parser throws → a tab opening in Rendered shows **Raw, silently**; the mode
button reading `Raw` is the only signal. No serialize,
no byte compare. Frontmatter alone never forces Raw. A file that canonicalizes on save (cosmetic) still
opens Rendered.

**Canonicalization on save.** Editing a doc in Rendered re-serializes the **whole body** on save: tables
are re-padded, blank lines normalized, `_em_` → `*em*`, a paragraph immediately followed by a list gains a
blank line (including an Obsidian callout wrapping a list), 4-space nested lists become 2-space
(`listItemIndent: 'one'`), trailing line-end whitespace is dropped, bullets and rules use `-`. Plain URLs (`https://…`, `www.…`, e-mail)
are written back as typed; a literal edited out of shape is written as an explicit link ([rendered-view.md](./rendered-view.md), Pipeline).
**Frontmatter is always re-attached byte-verbatim**; only the body canonicalizes. A doc opened and toggled
without edits stays byte-identical and never dirties.

**Inline `<br>` and empty docs.** The shared pipeline (`commonmarkNoEmptyLine` in `md-config.ts`, used by
the live Milkdown editor and the headless gate alike) removes milkdown's `remarkPreserveEmptyLinePlugin`:
`<br>` round-trips byte-exact through `htmlSchema`, and an empty paragraph serializes to nothing, so an
emptied doc saves as empty.

**An explicit toggle runs the same check.** Clicking `Raw` → Rendered checks the text the Raw editor holds
at the click (unsaved edits included). Parseable → Rendered at once, with no banner, confirm or bounce
(`forceRendered`, per-pane state, not persisted, keeps the gate from re-checking that entry). Unparseable →
the pane stays Raw and a note under the mode button reads **"Can't show this file rendered"** (testid
`mode-render-refused`, the shared tooltip bubble, the same transient note as the editor's "No file at
<path>"); the next click, key or scroll takes it away. Only a thrown parser error fails the check, so a
click that skipped it could only reach a broken Rendered view. The ⋯ "Rich view" switch from Live into
Rendered does not run the check.

## Caret preservation across toggles

At toggle time the pane snapshots, synchronously off the **outgoing** engine, a `CaretAnchor` for the
caret and a second anchor for the **viewport top**. The successor engine restores the caret as the
**selection only** (no scroll to it) and scrolls the kept viewport to the top: the reading position stays
put, and a caret left far from the visible area stays where it was.

A `CaretAnchor` is the caret's **block as plain text** (whitespace-stripped, lowercased), the caret's
**offset** inside that plain text, and a proportional **fraction** of the body as last resort. The
successor matches the block tiered — exact key → containment → shared prefix/suffix (≥ 8 chars) → the
fraction fallback snapped to a block start — so an unmatched caret lands nearby, never at the top. All
three engines speak the same anchor language (computed on the body, so the frontmatter offset never
matters), so every leg of Raw ⇄ Live ⇄ Rendered, including the ⋯ menu's engine switch, carries both.

The offset survives inline markup (`**bold**`, `[[wikilinks]]`, `` `code` ``) because the raw side maps
through the markdown AST's text runs; soft breaks count as one character on both sides. A caret inside
frontmatter (invisible to the rich views) uses the fraction fallback. CSV toggles carry neither (a table
has no linear position).

Diagnostics: a bounded ring of toggle events lives at `window.__pomadeCaretTrace` (devtools console).

## Reading position — a doc reopens where you left it

Separate from the caret, a doc persists its **first visible line** (the viewport top) so it reopens where
you were reading, not where the cursor sits. It is a **tab** property (`DocTab.viewport`, a
`CaretAnchor`-shaped block anchor, one value valid across Raw ⇄ Live ⇄ Rendered). While the pane is
visible it is written by:

- **save points**: a capturer registered in `viewport-capture` runs on tab switch away, tab close and app
  quit (`captureAllViewports`);
- **a scroll debounce**: 500 ms after scrolling settles (a capture-phase scroll listener on the pane root),
  so a restart restores the scrolled-to spot even with no tab switch in between.

The position is applied at **first paint** on reopen, app restart and a re-shown pane: the doc appears
already scrolled. A doc opened fresh from the tree has no saved position and starts at the top, or at the
`:line` when opened through a link.

Which position wins when several are known before the editor exists (`getInitialView` in
`EditorPane.tsx`, `initial-view.ts`; `DocTab.viewport`: [contracts/types](../../contracts/types.md) "Tabs"): a pending `:line` on a fresh open >
the mode-toggle restore (viewport kept, caret as selection) > the saved viewport. The `:line` is one-shot:
once taken, later toggles keep the reading position. A `:line` link to an already-open tab jumps there and
that becomes the new position. `EditorController` exposes `getViewportAnchor()` (capture) and
`scrollToViewportAnchor()` (re-show restore); the first-paint baking lives in each engine's mount (raw: CM
`scrollTo`; live: outer-container scroll; rendered: synchronous in `mounted`, best-effort).

## Focus and caret when an app opens a file

A doc tab opened by an app's `tabs.openFile` takes the keyboard focus, so the next key typed lands in it
([HOST-API](../../HOST-API.md) `tabs.openFile`). `delegated-calls.ts` asks `jump-store` for it
(`focusTab(tabId, 'start' | 'focus')`; the request is `{ tabId, target, nonce }` with `target` a 1-based
line, `'start'` or `'focus'`):

- **`'start'`** — a tab the call opened fresh. The caret goes to the start of the document's first line, as
  the engine shows the document: raw puts it on the line right after a frontmatter block (the very next
  line, even when blank; with none, the first line), live and rendered show the body only, so their first
  line. That line is brought into view. A file that is only a frontmatter block with no newline after its
  closing `---` has no body line: raw puts the caret at the end of that `---` line.
- **`'focus'`** — a tab already open for the file. It takes the focus with its caret and reading position
  where they were.

`useEditorController.ts` consumes the request once a settled engine has registered its controller, the same
wait as a `:line` jump (the parse-health gate's transient raw view never consumes it). `'start'` calls
`EditorController.focusStart` (raw: `bodyStartOffset`; live: offset 0 and the outer scroller to the top;
rendered: the selection at the document's start); an engine without it, the CSV table, only focuses.
`getInitialView` ignores a `'start'` or `'focus'` request: the view opens by the usual rule and the request
applies after mount. A `'start'` or `'focus'` request that landed in a discarded StrictMode controller is
re-posted once for the survivor, like a `:line` jump.

Called while an app's overlay is open, the request waits: the overlay keeps the keyboard until it closes, and
its close hands the focus to the opened tab instead of returning it to where it was
(`useOverlayStore.focusOnClose`; the last tab opened wins). Only `tabs.openFile` hands the focus over;
`openTerminal`, `openAttached` and `openApp` from an overlay leave the overlay's return rule alone. A tab
opened in a project that is not in front takes no focus.

**Every CodeMirror focus goes through `focusView`** (`cm-focus.ts`; the raw and live controllers, the link
popover's `focusEditor`, the live checkbox, the colour swatch). `EditorView.focus()` copies the page's
selection onto the editor's only when CodeMirror's cached copy of the page selection says they differ, and
that copy is refreshed by `selectionchange`, which a busy renderer delivers late. After a click on a tab,
panel or app frame moved the page's selection out of the editor and the event is still pending, the cache
still shows the editor's caret: focusing leaves the page's selection at the start of the content, and keys
typed at once land there. `focusView` calls `view.focus()`, then reads the page's selection and, when it is
not the editor's main selection, sets it with `setBaseAndExtent`. Rendered has its own counterpart,
`pm-focus-sync.ts` ([rendered-view.md](./rendered-view.md) "Caret after focus").

## Boundaries worth knowing

- **One-shot restores survive a double mount.** A development build runs React StrictMode, which mounts every
  editor twice and discards the first controller. The post-toggle caret restore applies only to the controller
  still current when its deferred apply runs, and a `:line` jump that landed in a discarded controller is
  re-posted once for the survivor, as is a `tabs.openFile` focus request (`useEditorController.ts`); every engine's controller no-ops on a destroyed
  view. Production builds mount once. E2E runs a production bundle, so `strictmode-caret-swallow.spec.ts` builds
  with `electron.vite.dev-react.config.ts` to reproduce the double mount.
- The gate checks that the body **parses**, not that it round-trips; cosmetic canonicalization is applied
  on the next save of an edited file.
- The mode button has no tooltip; its label is the whole affordance.
- A non-markdown tab whose persisted mode says `live` shows Raw.

Tickets: T-004, T-014, T-015, T-041, T-042, T-075, T-185, T-192, T-194, T-293, T-336, T-358, E-023, E-024.
