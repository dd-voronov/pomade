---
doc: docs/modules/editor/pictures.md
audience: engineers, product
holds: pictures in the Editor — the picture tab (types, drawing, zoom, pan, copying, stepping through a folder, an SVG's Rendered / Raw, a picture that changes on disk), the picture popup (opened by an image chip or by an app), the image chips of markdown; how it is built, invariants, tests, known limits
kind: reference
---

# Pictures — a picture file as a picture, in a tab or over a document

**Module:** `editor` · **UI:** the picture tab (`picture-view`, `picture`, `picture-facts`, `picture-zoom`, `picture-menu`, `picture-failed`), the picture popup (`picture-popup`), the image chip (`image-chip`) ·
**Code:** `src/renderer/modules/editor/picture/` — `usePictureTab.ts` (a tab's picture: source, zoom, keys, menus), `PictureBody.tsx` (the body, the failure panel), `PictureView.tsx` (the one component that draws, fits and zooms),
`PictureControls.tsx` (facts, zoom button, menu items), `picture-keys.ts` (the keyboard), `useDrawnPicture.ts` (what became of an address, copying), `usePicturePair.ts` and `picture-version.ts` (two views at one zoom; the address of a version, used by the comparison and version tabs),
`PicturePopup.tsx` and `picture-popup-store.ts` (the popup); `image-chip.ts` (the chip, `openImage`); `modules/apps/delegated-calls.ts` (`pictures.show` of an app); `EditorPane.tsx` and `EditorHeader.tsx` (the picture's header), `useDocFile.ts` (`picture` mode), `doc-kind.ts` (`richKindFor` → `picture`, `opensInTab`), `open-mode.ts`;
`src/shared/pictures.ts` (addresses, zoom arithmetic, `pictureAt`; re-exports `PICTURE_EXTS` and `isPicturePath` of `pomade-kit/protocol`); `src/main/pictures.ts` (the scheme, addresses, the clipboard, the zoom hand-over); `src/main/host-api.ts` and `host-api-data.ts` (`requirePictures`) check an app's `pictures.show` ·
**e2e:** `picture-tab.spec.ts`, `picture-popup.spec.ts`, `app-pictures.spec.ts` (an app's `pictures.show`), `editor-live-blocks.spec.ts` (the chip), `filetree-open-view.spec.ts`, `terminal-links.spec.ts`, `outside-unsupported-in-tab.spec.ts` ·
**Contracts:** [ipc-app](../../contracts/ipc-app.md) "Pictures", [renderer](../../contracts/renderer.md) "Pictures", [HOST-API](../../HOST-API.md) "`pictures`"

## What it does

A picture opens in Pomade: in a **picture tab** when it is the thing you work with, in the **picture popup** when you are reading something else and look at one on the way. Both draw the same
view with the same zoom, keys and menus. The picture tab is a document tab; the file is never read as text (an SVG excepted) and never written by the tab, so a picture cannot be damaged by
Save. A picture has the history of a document ([document-history](../git/document-history.md)) and the protection from other writers of one: another writer's change raises the notice of
[external-changes](./external-changes.md) and never changes what is on screen by itself.

## What opens as a picture

`PICTURE_EXTS` (`pomade-kit/protocol`, re-exported by `src/shared/pictures.ts`) is the one list, the one an app's `pictures.show` is checked against too: `png`, `jpg`, `jpeg`, `gif` (animated ones move), `webp`, `svg`, `avif`, `bmp`, `ico` — what Chromium's `<img>` draws. The file tree's icons use the same list.

- **Every opener alike.** `richKindFor` gives such a path `picture` and `initialDocMode` the mode `rendered`, so the file tree, a terminal link, a link or chip in a document, Go to path and an app's open make
  the same tab through `openDocByPath`. A link never reveals a picture in Finder: `opensInTab` (`doc-kind.ts`) refuses only the binary containers (archives, office files, databases, fonts, `icns`, media,
  compiled artifacts). A terminal or editor link, or Go to path outside the project, reveals such a file in Finder; the file tree opens a tab with the refusal panel.
- **A file Chromium cannot draw** (HEIC and the like) is no picture: its tab shows the refusal panel `Binary file` with `Reveal in Finder` ([save-and-file-lifecycle](./save-and-file-lifecycle.md) "What opens in the editor").
- **A file with a picture's name that is no picture** (damaged, or another format renamed) opens as a picture tab that says `This picture can’t be shown` with `Reveal in Finder`; a damaged SVG says `Its text is not a valid SVG. Raw shows the text.`
- **Outside the workspace** a picture opens too, in a tab keyed on its absolute path, with the red scope mark; the keyboard is the picture's at once.
- **An SVG is a picture and text.** It opens as its picture (`Rendered`); `Raw` shows the text in the Editor, which edits and saves it. `hasBothViews` (`open-mode.ts`) is true for it alone among pictures, so the file tree offers
  `Open raw` for an SVG and none for a PNG, and a link with a line (`logo.svg:12`) opens it in Raw at that line (`openDocByPath`). A pane opened on a raster picture keeps it a picture, with no mode button; a text saved
  under a picture's name stays text while its pane lives.

## The picture tab

**The header.** The name, then the type badge (`PNG`, `SVG`, …), then on the right: the facts `1600 × 900 · 240 KB` (`PictureFacts`: the picture's own size, once drawn, and the file's bytes), the zoom button (`Fit` or `NN%`, tooltip
`Fit or 100%`, disabled until the picture is drawn), for an SVG the mode button (`Rendered` / `Raw`), `History`, `Save` only while an SVG has unsaved edits (or a version tab of an SVG), `⋯` (tooltip `Picture actions`) and `×`.
Right-clicking the name opens the picture's menu, not the document's. The body is the picture centred on a checkerboard that shows through transparent parts, with a margin of 24 px, over the panel colour.

**What it is drawn from.** An `<img>` always, so an SVG runs no script and loads nothing, and Chromium decodes and scales a large picture off the main thread (a 20-megapixel PNG opens and zooms without freezing the window).

- A raster picture, and an SVG whose text the Editor does not hold: from the **address** `pictures.address(path)` gives, `pomade-picture://<key>/<path>?v=<state on disk>`. Main streams the file, whatever its size; its bytes never cross IPC. The address is asked for once when the tab shows its picture and again on Reload, so a picture written over stays on screen as it was until Reload.
- An SVG whose text the Editor holds: from that **text** as a `data:` address, so unsaved edits show in the picture (`svgAddress`); the file on disk that waits for Reload does not. An SVG that is not valid UTF-8 (the text holds U+FFFD) and has no unsaved edits is drawn from its file.
- A version tab of a raster picture ([document-history](../git/document-history.md)): from the store that keeps the version (`pictures.version`, `picture-version.ts`); a version that cannot be drawn says why in the failure panel
  (`The file does not exist in that version.`, `That version is larger than 32 MB.`, `That version is no longer in this repository.`, `This version is no longer kept.`).
  A version tab of an SVG is drawn from its text like any SVG. A version tab has no stepping, no `Copy path` and no `Reveal in Finder`; a raster version has no `Save`.

**Zoom and pan** (`PictureView.tsx`, arithmetic in `shared/pictures.ts`). The tab opens **fitted**, never enlarged: the scale is `min(1, room ÷ size)`. The zoom is held by the caller (`'fit'` or a scale), so two views can share one.

- Levels: 5, 10, 15, 25, 33, 50, 67, 75, 100, 125, 150, 200, 300, 400, 600, 800, 1200 and 1600 %. A picture larger than the room fits below 5 %, and Zoom out reaches that fit. 100 % is one picture pixel to one point of the window.
- A **double click**, or the zoom button, switches `Fit` ⇄ 100 %; a pinch (Chromium delivers it as a wheel with Ctrl) zooms continuously; `Cmd+Plus` / `Cmd+=`, `Cmd+Minus` and `Cmd+0` are the application menu's View items, which main hands to the picture that has the keyboard
  (`pictures.takeZoom`, `pictures:zoom`) instead of Pomade's window. A pinch and a double click keep the point under the pointer where it is; the button and the menu's zoom work about the middle of the view.
- A picture larger than the view scrolls in both directions; a smaller one is centred (auto margins).
- Stepping opens the next picture fitted; Reload keeps the zoom and the scroll position of the picture on screen.

**The ⋯ menu** (`zoomItems`, `pictureItems`): `Zoom in` (Cmd +) and `Zoom out` (Cmd −), which keep the menu open, `Fit` (Cmd 0), `100%`, a separator, `Copy image` (Cmd+C), `Copy path`, `Reveal in Finder`.
**Right-click** on the picture or on its name: `Copy image`, `Copy path`, `Reveal in Finder`. `Copy path` copies the path as the document items do (from the workspace; an outside file's absolute path) and toasts `Copied path`; `Reveal in Finder` shows the file.
There is nothing for agents: you paste the picture or its path where the agent is.

**Copy image** draws the picture at its own size into a canvas and puts it on the clipboard as a PNG (`pictures.copy`; main refuses anything but PNG bytes), toast `Copied image`; a picture too large for a canvas toasts `Could not copy the image: …`. An animated GIF copies one still frame.
Cmd+C copies the picture unless text is selected where focus is.

**Keys** (`picture-keys.ts`). A picture on screen has the keys while nothing else does: focus is inside its root, on its header, or nowhere; a menu or dialog open over it takes them. With several pictures the one that appeared last has them (the popup over a picture tab). A picture tab takes the keyboard when it
shows, unless you are typing in a field that holds text; the Go to path box lets go of it after it opened something. `Left` / `Right` (no modifier) step; `Cmd+C` copies; the zoom items arrive from the menu.

**Stepping** (`usePictureTab.step`). `Left` and `Right` open the previous and next picture of the same folder **in the same tab**, round the ends (`pictureAt`): the folder's pictures in the file tree's order (`fs.tree` / `fs.treeOutside`, so what the tree hides is skipped), the file itself taken out of the list; a folder with no
other picture does nothing. The tab shows the next file through `showInTab`: the pane is made anew, so it opens fitted. An SVG with unsaved edits keeps its tab: the next picture opens in a new tab beside it. A folder that cannot be read toasts `Could not read the folder: …`.

**Keeping the tab.** A click into the picture keeps a preview tab ([preview-tabs](../tabs/preview-tabs.md)), as a click into a document does.

**Changes on disk.** A picture's file is watched like any open document ([external-changes](./external-changes.md)), but by its time alone: its bytes are never read in the tab, so a picture written again with the same content raises the notice too. The notice `This file changed on disk outside Pomade.`
with `Reload` and `Dismiss` stands over the picture and the old picture stays. `Reload` asks for the new address, so the new picture replaces the old one with the zoom and scroll position kept; `Dismiss` holds until that file's time changes again. A picture that is deleted says `This file no longer exists on disk (moved or deleted).` without
`Saving will recreate it`; the picture stays on screen. A version that Pomade itself puts in place of the picture (Restore in History, `pictures.restore`) is Pomade's own change: every tab of the picture shows it at once, with no notice (`onPictureRestored`).

**Save.** A picture has no `Save` button and Cmd+S does nothing for a raster picture (`Refusal { reason: 'picture' }`: the pane holds no text, so no write could truncate the file). An SVG saves as any text.

## The picture popup

A click on the chip of a picture in a markdown document, or an app's `pictures.show`, opens the picture **over the window** (`PicturePopup.tsx`, one host in `App.tsx`, a `Modal` of 82 % × 86 % with no header of its own), so what you read stays where it was. It also draws over a tab with a web page and holds the keyboard while it is open
(a tab beneath that asks for the keyboard does not get Escape or the arrows).

- **The bar:** `Previous` / `Next` and `N of M` when there is more than one picture, the name (tooltip: the path), the facts, the zoom button, `Open in a new tab` and `Close (Esc)`. **Esc** closes an open menu first, then the popup; a click beside the popup closes it.
- **Right-click** on the picture: `Open in a new tab`, a separator, `Copy image`, `Copy path`, `Reveal in Finder`. `Open in a new tab` goes to the picture's tab when one is open (`openDocByPath`).
- **Keys:** `Left` / `Right` step through the list and around, `Cmd+C` copies, the zoom items zoom — those of the picture tab (`usePictureKeys`). Each picture opens fitted. Cmd+C copies the picture even while text is selected in the document beneath.
- **A file that is gone** says `No file at <path>.`; one that cannot be drawn says why, with `Reveal in Finder`. The picture shown before stays until the next is drawn.
- **Closing** puts the keyboard back: `returnFocus()` of the opener (the document's editor; the app's frame), else the element that had it, else the active tab. The document has not scrolled and the caret is where it was.
- **One component for any opener.** `showPictures(pictures, { start?, returnFocus? })` (`picture-popup-store.ts`) takes a list of `{ path }` — a path as a doc tab has it — and a start index; the popup knows nothing of the opener. The openers are the image chip, which gives one
  picture, and an app.
- **An app opens it** with `pictures.show { paths, start? }` ([HOST-API](../../HOST-API.md) "`pictures`", capability `tabs.open`). Main checks the call (`checkShowPictures` of `pomade-kit/protocol`: 1–1000 workspace-relative paths, `start` an index, every
  path a picture by `isPicturePath`) and `requirePictures`: each path is a file outside `.pomade` (also by symlink), or missing. The renderer serves it (`delegated-calls.ts`) only while the calling frame is shown — the active tab or the shown panel; an overlay frame, a hidden
  frame, a backend and a command cannot. A refusal opens nothing. A missing file does not refuse the call: the popup says `No file at <path>.` in its place. Closing returns the keyboard to the frame that called (`returnFocus`); a new call replaces what the popup shows.
- It shows the file on disk: an SVG's unsaved edits in a tab do not show in it, and a file that changes while the popup is open stays as it was until the popup is opened again.

## Image chips

`![alt](target)` in a markdown document shows as the chip `🖼 name` in **Live** and **Rendered** (`image-chip.ts`): `name` is the file's name in the destination (`<…>`, `?query` and `#fragment` dropped), else the alt text, else the destination; the tooltip is the destination as written. Live draws it as an atomic CodeMirror widget
(`ImageChipWidget`), Rendered as a ProseMirror node view of the `image` node (`imageView`); Backspace and the arrows treat it as one character. **Raw** shows only the text. A click on a chip keeps the caret and the focus where they are and changes neither the text nor the saved bytes of the document.

`openImage` resolves the destination as a link is resolved ([editor-links](./editor-links.md) "Resolution and routing": the document's folder, the project, the workspace, then by name; read fresh at each click) and then:

| The destination | A plain click | Cmd+click |
|---|---|---|
| a picture file | the popup, with this one picture and no arrows | the picture tab |
| a web address | where web links open | the same; Cmd+Shift+click opens the other place |
| another file, a folder, several matches | as a link: tab, tree, picker | the same |
| nothing there | `No file at <path>` under the chip, as for links (`editor-link-missing`) | the same |

## Invariants

- A raster picture's bytes are never read as text, carried over IPC or written by the Editor; they reach the screen only through `pomade-picture://`. The address carries a random key of the run, so no page and no app can load a picture; it serves picture extensions only and keeps no cache ([ipc-app](../../contracts/ipc-app.md) "Pictures").
- A picture on screen changes only when the Owner reloads it, or when Pomade itself put another version there.
- `PictureView` knows no tab, file or header: the tab, the popup, the comparison and the deleted-file view draw through it.
- `PICTURE_EXTS` is the one list of picture types, `pomade-kit`'s; Pomade, its apps and the fake host share it; nothing else keeps a copy.

## Tests

`picture-tab.spec.ts` (every type opens; a HEIC keeps the panel; a document link and Go to path; fit, zoom, pinch, scroll; stepping; an SVG's Raw and unsaved edits; no script, nothing loaded; copy and reveal; a damaged file; a changed and a deleted picture; Reload and Dismiss; 20 megapixels),
`picture-popup.spec.ts` (Live and Rendered chips, Esc and focus, no byte of the document changed, a missing file, a web address, another file, a list, over a picture tab, over a web page), `app-pictures.spec.ts` (an app's frame and panel open it, the arrows walk the list, Esc and Close return the keyboard to the frame, each refusal code, a background frame opens nothing), `editor-live-blocks.spec.ts`, `filetree-open-view.spec.ts` (`Open raw` of an SVG, none for a PNG),
`terminal-links.spec.ts` and `outside-unsupported-in-tab.spec.ts` (the openers). Unit: `src/shared/pictures.unit.test.ts`, `doc-kind.unit.test.ts`, `open-mode.unit.test.ts`.

## Known limits

- The popup and the tab are tested through the application menu's zoom items and a stand-in for a trackpad pinch; the real keys and a real pinch are unproven. That Cmd+V pastes a copied picture is tested up to the clipboard.
- A picture written again with the same content raises the notice (its time decides).
- `Copy image` of an animated GIF is one still frame.
- In an SVG the `Rendered` / `Raw` button moves when pressed, because the row around it changes (size, zoom, `Saved`).
- The popup does not follow unsaved SVG edits or a file that changes under it.
- Cmd+W while the popup is open closes the tab beneath it, as with every dialog.

Tickets: E-055, T-376, T-377, T-378, T-384.
