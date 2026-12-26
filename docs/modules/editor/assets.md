---
doc: docs/modules/editor/assets.md
audience: engineers, product
holds: assets — the pictures and other files of a markdown document: pasting and dropping them in, where they are saved and what they are called, how Live and Rendered show them, a broken link's note and its repair, Show as block / Show as link, moving, copying and deleting a document with its assets; how it is built, invariants, tests, known limits
kind: reference
---

# Assets — the pictures and files of a markdown document

**Module:** `editor` (with `filetree`, `core`) · **UI:** a picture or a grey block in the text (`asset`, `asset-picture`, `asset-file`), the chip (`image-chip`), the note of a broken link (`asset-note`), the drop caret (`asset-drop-caret`), Settings ▸ General ▸ Editor **Save files added to documents** (`setting-assets-place`), the delete dialog ·
**Code:** `src/shared/{assets,asset-moves,href}.ts` (names, links, every decision about moves), `src/main/{asset-files,doc-moves}.ts` (saving; moving, copying, deleting), `src/renderer/modules/editor/useAssetInsert.ts` and `asset-slots.ts` (paste and drop),
`src/renderer/modules/editor/assets/` (what the text shows, blocks and links, `relocate.ts`), `src/renderer/modules/settings/AssetsPlaceRows.tsx`, `src/preload/copied-files.ts` (the tree's Copy) ·
**e2e:** `editor-assets.spec.ts`, `doc-assets.spec.ts`, `doc-assets-keep.spec.ts`

## What it does

A markdown file holds only text, so a picture in it is a file of its own and a link `![name](path)`. The Editor saves the file, writes the link, shows what the link names, and keeps the two together when the document moves. The path is
relative, so agents, GitHub and Obsidian follow it too.

## Add a file

- **Paste** (Cmd+V, or Paste in the context menu) or **drop** pictures and files into a markdown document, in Raw, Live or Rendered. The link goes to the caret, or to the drop point, which a caret shows during the drag. It is one undo step; undo leaves the
  saved file.
- **Text wins.** A paste that carries text and a picture of it (Excel, Word) pastes the text (`pastesAssets`). A pasted path or link stays text, and opening a document never turns its links into blocks.
- **From the file tree:** Copy a file and paste it, or drag its row into the document. The file is linked where it is, inside the workspace or outside it. The tree's Copy puts the paths on the system clipboard as text, for every other place.
- A file that is already in the workspace is linked where it is; any other is copied to the place the setting names.
- With text after the place, the link gets a line of its own, so that the picture shows.
- An Untitled document takes no files (`Save the document first…`), and neither does a folder become an asset. All files of one paste are saved, or none.

**Where** (`assetsPlace`): next to the document (default); in the `assets` folder there, created when needed; or in one folder for every document (`assetsFolder`, picked, flat).

**Names** are `<own>-<YYYY-MM-DD-HHMMSS>[-<n>].<ext>`. `<own>` is the document's id or name for a pasted picture (`T-066-2026-12-24-131042.png`) and the file's own name otherwise. The name is unique, so an asset is found again by name alone. An existing
file is never written over.

## What the text shows

Raw shows the text. Live and Rendered draw an image one way (`asset-view.ts`):

| The link names | An image that ends its line | Any other image (in a sentence, a table, a heading) |
|---|---|---|
| a picture | the picture | the chip `🖼 name` |
| another file | a grey block: name, type, size | the chip |
| nothing at that path | the chip and its note | the chip and its note |
| a web address, a folder | the chip | the chip |

- **Size.** A picture is as wide as the text at most, never larger than its own size and never taller than 500 px (`PICTURE_MAX_HEIGHT`). It follows the pane's width. One that cannot be drawn is a grey block, `Can’t be shown`.
- **Click.** A picture or its chip opens the [popup](./pictures.md), with Cmd a tab. A block of a file the Editor opens (text, markdown, html) opens it in a tab; any other offers **Reveal in Finder**.
- Nothing is loaded from the web. A picture is looked up when it comes near the screen and placed once its size is known, so the text moves once.

## A broken link

A link works when its file is there from the document's folder, the project's root or the workspace's. Otherwise the file's name is searched for in the workspace and the note says what was found. The picture is not shown until the link works, because agents
follow the link and not the note.

- `Moved: found in <folder>/ · Move · Copy · ↗`. **Move** brings the file to this document, **Copy** leaves the original, **↗** opens it. With one folder for all assets, and for a file whose name Pomade did not make, **Update link** stands in place of Move and Copy.
- `Moved: several files have this name · ↗`: ↗ lists them.
- `Not found`: a click on the chip opens a box with the link's target, to correct it without leaving the view.

## A block and a link

**Show as block**, in the box a click on a link opens, puts an image link in its place, when the link names a file and stands where a block can show. **Show as link** is the way back: in the context menu, and in the box of a file's block.

## A document that moves, is copied or is deleted

An asset is a document's **own** when Pomade named it, the document shows it with a working `![…](…)` link, and no other document mentions its name. Every other file always stays where it is.

- **Move, rename into another folder, drag, Cut and Paste, a folder with documents in it:** own assets in the document's folder or below come along to the same relative place; with one folder for all they stay. Links that would break are written anew, on
  disk and in the open document. Its unsaved edits stay, and undo never brings the old links back. Live is rebuilt for a new path, so its undo steps from before the move are gone; Rendered keeps them.
- **Copy:** the copy links to the same files.
- **Delete:** a document with own assets asks: `Also delete its assets`, with a ticked line per kind (`Pictures: 2`, `Other files: 1`). They go to the Trash with it. A document without own assets goes [as every item does](../filetree/file-management.md).

Who else uses a file is found by reading the workspace's markdown and the unsaved text of open documents. When that takes too long, or a folder cannot be read, the file counts as used and stays.

## Invariants

- Opening a document changes nothing on disk. A link changes only by an edit, a click on its note, or a move made in Pomade.
- No file is ever written over, and none is moved or deleted unless Pomade named it and no other document is known to use it.
- Every move, rename and copy a person makes in Pomade goes through `relocate.ts`.

Interfaces: [ipc-workspace-and-files](../../contracts/ipc-workspace-and-files.md) "the assets of markdown documents" and "documents and their assets", [renderer](../../contracts/renderer.md) "Assets of a markdown document", [ipc-app](../../contracts/ipc-app.md).

## Tests

`editor-assets.spec.ts` (paste, drop, the tree's Copy and drag, the setting, the refusals), `doc-assets.spec.ts` (what the text shows, sizes, broken links, Show as block and link), `doc-assets-keep.spec.ts` (the note's Move, Copy and Update link; moves and copies; the delete dialog). Unit: `src/shared/assets.unit.test.ts`,
`asset-moves.unit.test.ts`, `src/main/doc-moves.unit.test.ts`, `editor/assets/*.unit.test.ts`.

## Known limits

- The specs make their own paste and drop events. What Finder, a browser, Excel or a screenshot really puts on the clipboard is unproven.
- A document moved by an agent, an app or Finder leaves its assets behind; the note repairs that. Moving an asset by itself, or a folder of assets, does not update the documents outside it that show it.
- PDF, video and audio have no viewer: they are grey blocks.
- In a very large workspace the search for a document's own assets can hold a move or a delete for some seconds, with no sign of progress.
