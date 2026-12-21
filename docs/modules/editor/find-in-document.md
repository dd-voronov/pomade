---
doc: docs/modules/editor/find-in-document.md
audience: engineers, product
holds: in-document find (Cmd+F) in Raw, Live, Rendered and the CSV table, and on a page — CodeMirror's panel and the shared find panel, routing, what each can do
kind: reference
---

# Find in document — Cmd+F in every view

**Module:** `editor` · **UI:** the search panel at the top of the doc body · **Code:**
`src/renderer/modules/editor/useEditorFind.ts` (state, Cmd+F routing), `src/renderer/components/FindPanel.tsx` (the shared panel),
`pm-search.ts` (Rendered engine), `CsvTable.tsx` (table engine), `cm-search-keys.ts` (CodeMirror keymap),
`cm-search.ts` (CodeMirror search with Pomade's reveal), `reveal.ts` (how a match is brought into view),
`RawEditor.tsx` / `LiveEditor.tsx` (`openFind`), `src/main/index.ts` (menu accelerator) · **e2e:**
`editor-context-find.spec.ts`, `editor-find-keys.spec.ts`, `editor-find-scroll.spec.ts`, `browser-page-tools.spec.ts` (find on a page)

## What it does

**Cmd+F** (app menu **Find in Document…**) opens find in the active doc pane. It is a no-op when the active
tab is not a doc (a terminal never receives it) and when the pane is not the active tab of the active
project. The first line of the current selection prefills the query; the editor context menu's
**Find & replace** item (selection variant) does the same. Two panels serve the four views; the second, the
shared `FindPanel`, also serves a page.

## Raw and Live: CodeMirror's search panel

The standard CodeMirror panel, themed to the app, opens at the top of the editor (`search({ top: true })`):
find field, next / previous, all, match case, regexp, by word, **replace** and replace all, close. **Replace
works here.** Enter / Shift+Enter in the field step through matches, Esc closes. The keymap
(`editorSearchKeymap`) is CodeMirror's search keymap **without** its `Mod-g` binding: Cmd+G is unbound and
Cmd+Shift+G is only the quick peek ([diff-view](../git/diff-view.md)); F3 / Shift+F3 still step, Cmd+Alt+G
is go-to-line, Cmd+D selects the next occurrence, Cmd+Shift+L selects all matches.

## Rendered and CSV table: the shared panel

`FindPanel` (testid `find-panel`, `data-mode` = `rendered`, `table` or `page`; the owner passes the placeholder and an optional note): a query input (placeholder
"Find in document"), a count (`N of M`, "No results" on a miss, empty with an empty query), an **Aa**
toggle (tooltip "Match case"), ↑ / ↓ buttons (disabled with no matches), ✕ (tooltip "Close (Esc)") and
the note **"Replace is available in raw mode."** Enter = next, Shift+Enter = previous, both wrapping
around; Esc closes, clears the highlights and returns focus to the editor. The input is focused and its
text selected on open. All matches are highlighted, the current one distinctly.

- **Rendered** (`pm-search.ts`): a ProseMirror plugin keeps the query and match ranges and paints inline
  decorations. A new query starts at the first match at or after the caret; stepping moves the selection
  to the match and reveals it without taking focus from the input. Search runs per text node, so
  a query spanning a formatting boundary (a bolded letter mid-word) does not match. Edits made while find is
  open recompute the matches.
- **CSV table** (`CsvTable.tsx`): matches are cells, header cells included; the first match is current,
  stepping reveals the cell, clear of the sticky header row and row-number column.
- **Reveal, in every view** (`reveal.ts`): a current match already on screen, at least 32 px inside the
  visible part, stays put; any other is centered. The visible part excludes what floats over the scroller:
  the find panel, the table's sticky header and row numbers, CodeMirror's sticky search panel. Raw and Live
  hand the same rule to CodeMirror's `scrollToMatch` (`cm-search.ts`), since a far line has no element yet.
- The panel closes by itself when the pane leaves a view that uses it (a toggle back to Raw, which has its
  own panel).
- **A page** (`mode="page"`, placeholder "Find on page", no replace note): the same panel over a browser tab's
  page and over the page of an html file in Rendered, state in `modules/browser/usePageFind.ts`; Chromium finds,
  highlights and scrolls (`PageHandle.find`). It opens from **Cmd+F** — the application menu's **Find in
  Document…**, reaching the page once the page has left the key unhandled — and from the bar's ⋯ menu **Find on
  page**. The panel is enabled only while the tab is the visible one, not blank and not showing a load failure.
  The selected text on the page, first line, prefills the query. `useEditorFind` ignores Cmd+F for a tab whose page
  shows (`showsPage`), so an html file's Editor behind its page never opens its own panel. Enter / Shift+Enter, **Aa**,
  ↑ / ↓ and Esc as above; Esc returns focus to the page. See [browser tabs](../browser/browser-tabs.md).

Tickets: E-001, T-011, T-012, T-043, T-096, T-344, T-370.
