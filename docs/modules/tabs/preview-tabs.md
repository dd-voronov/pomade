---
doc: docs/modules/tabs/preview-tabs.md
audience: engineers, product
holds: preview tabs — the one-preview-tab rule on the file tree and the Git panel, what keeps a preview, what never goes through the preview slot, the stray second press
kind: reference
---

# Preview tabs — single clicks reuse one tab

**Module:** `tabs` · **UI:** Settings ▸ General ▸ Moving around ▸ `Single click opens a preview tab` (testid
`setting-preview-tab-mode`, default **on**) · **Code:** `stores/tabs-store.ts` (`previewTabByProject`,
`openAsPreview`, `openDocByPath` with `usePreviewMode`, `replacePreviewTab`, `commitPreview`),
`modules/filetree/filetree-ops.ts` (`openDoc`),
`modules/git/open-git-tabs.ts` (`openThroughPreview`), `modules/git/row-menu.tsx`,
`layout/TabStrip.tsx` (the italic title), `stores/stray-press-guard.ts` · **e2e:**
`preview-tabs.spec.ts`, `preview-tab-rule.spec.ts`

## The rule

One rule on every surface that opens tabs from a list — the file tree, the Git panel (Changes, In
progress, History), a commit tab's files, a branch tab's commits and files:

- A **single click** opens the item in the project's one **preview tab**, replacing the preview
  that is there, whatever its kind — a clean or edited doc, a commit, a branch or a comparison —
  except a doc with unsaved edits, which is never replaced (the new preview opens beside it). Skimming
  ten files leaves one tab, not ten (VS Code behavior). The file tree, the Git panel and every other
  opener share the store's one rule, `openAsPreview`.
- The preview tab's **title is in italics**. Nothing else marks it.
- **Using the tab keeps it**: the title turns upright and the next single click opens a new
  preview.
- A **double click is not a gesture** for keeping a tab. In the tree it renames
  ([file management](../filetree/file-management.md)); elsewhere it is just two single clicks.
- To open a tab that stays straight away: right-click the row ▸ **Open in a new tab** (the Git
  panel rows, commit- and branch-tab rows; the tree's menu has **Open in editor**), or focus a Git
  panel, commit-tab or branch-tab row and press **Enter**. The file tree has no Enter-to-open.

## What counts as using it

- you **edit** the document (a dirty doc is never replaced);
- you **click into the pane** (editor, terminal, a commit, branch or comparison pane — a right-click
  there too) or put the keyboard in a **page** (an html file shown as its page: focus moving into the page,
  `BrowserPane`);
- the **page moves on** — a link or the address field takes a preview html page to another file or to the web: the tab
  becomes another file's doc tab or a browser tab under the same id, and is no preview any more (`showInTab`);
- you **activate another tab**;
- you **open any tab outside the preview slot** (a terminal, an agent, Open in a new tab, a bulk
  open).

## The stray second press

A double click on a row opens its tab with the first click, and the new pane can appear right under
the pointer — a commit tab's file row opens a comparison over the list; a Document history row opens
a comparison whose editable "Now" side sits where the panel was. The second press then lands in that
pane. Pomade drops it: a press with click count 2 or more whose first press activated a tab, landing
on something other than what the first press hit, never reaches the page — no caret, no selection,
no focus, and the preview stays a preview. A double click whose two presses hit the same thing (the
tree's Rename, a tab's rename, the same Git panel row) is untouched.

## What never goes through the preview slot

- **Modified clicks** in the tree (Cmd / Shift / Cmd+Shift) are selection-only — they never open
  a doc at all, so they can never replace the preview.
- **Open in editor** (tree context menu, single or bulk) always opens tabs that stay — a bulk
  open must leave every file open, not chain them through one slot.
- **Document history** rows, the conflict tab and files opened from **terminal links**
  (Cmd+click) open tabs that stay.
- A thing **already open** in the project jumps to its existing tab instead (Enter or Open in a new
  tab on it keeps it if it was the preview).

## Boundaries worth knowing

- A browser tab is never opened as a preview (`openBrowserTab` opens a real tab); an html file is: a single click
  on it in the tree opens its page in the preview tab, which the next single click replaces.
- The preview slot is **runtime-only** — it is never persisted. After a restart every restored
  tab is a tab that stays.
- Replacement swaps in a **fresh tab** (new id) at the same strip position, so the pane remounts
  and loads the new content cleanly; the old preview pane (guaranteed non-dirty) unmounts.
- Unnamed agent tabs also show an italic, muted title with a hollow dot; an agent tab is never a
  preview, so the two never meet.
- A closed or moved-away preview vacates the slot; a conflict tab, a version tab and every tab an app
  opens are never the preview.
- The tab element carries `data-preview="true"` while it is the preview.
- Turning the setting **off** makes every single click open its own tab.

Tickets: T-063, T-228, T-366, T-371.
