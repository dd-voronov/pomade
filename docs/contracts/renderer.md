---
doc: docs/contracts/renderer.md
audience: engineers
holds: the renderer-internal contracts shared across modules — the pane host and pane registry, the tab-drag marker, overlay primitives and the clamp hook, the editor context-menu and spellcheck invariants
kind: reference
---

# Renderer-internal contracts

Contracts between renderer modules that no IPC or store shape expresses. Breaking one breaks
another module silently.

## Pane host and pane registry

- `layout/PaneHost.tsx` renders one pane per tab of **every** project as direct children of the
  host, keyed by tab id; the pane's project is data (`data-project-id`), the host carries
  `data-active-project`. Hidden panes are `display: none`, **never unmounted**: a project switch
  or a cross-project move is a prop change on the same DOM node, so an xterm or an editor survives
  it. Effects that must not rebuild on a move do not depend on `projectId`. The panes' DOM order is by
  tab id, never by strip or project order, so reordering or moving tabs moves no DOM node: a moved
  `<webview>` would load its page again.
- `panes/registry.ts#registerPane(kind: TabKind, component)` — one pane component per tab kind
  (`doc`, `terminal` / `agent`, `app`, `commit`, `compare`, `attached`, `conflict`, `branch`,
  `browser`).
- Panes are views: lifecycle effects of a pane never kill a PTY, close a tab or write a file on
  unmount (React StrictMode double-mounts every pane in dev builds).

## Browser page

- `modules/browser/PageView.tsx` is the only code that touches the `<webview>` tag. Callers give it a
  first address and `PageEvents` (attached, address, title, icon, loading, history, failure, new-window
  request, a changed file, the menu's Reload, Cmd+L, a right-click, find matches, the comment script's messages, developer tools) and drive it through its
  `PageHandle` (`load`, `moved`, `back`, `forward`, `reload`, `refresh`, `stop`, `historyAddress`, `focus`, `find`,
  `stopFind`, `selection`, `zoom`, `zoomBy`, `toggleDevTools`, `inspect`, `edit`, `download`, `comments`, `shootArea`, `unselect`, `bounds`, `guestId`). A feature that needs the page adds to these two.
- `modules/browser/PagePane.tsx` is the pane of `doc` and `browser` tabs alike, so a tab that moves between a
  file and the web keeps its page. In a tab restored from saved state (`tabs-store.restoredTabs`) the page is
  mounted when the tab is first on screen, since each page is a process; in one opened in this run, at once. For an html file it holds both views: the Editor (mounted behind the page
  too, with its buffer, guards and recovery) and the page, made at the first Rendered and then only hidden,
  never moved or mounted again.
- `modules/browser/useFilePage.ts` keeps a local page in step with its Editor: it gives main the Editor's text
  (`DocChannel.pageText()`) while the disk holds another, and loads the page again when it shows other text; a
  page out of sight loads when it shows. Neither the page nor the text follows another writer's change by itself.
- A load of Pomade's own is `PageHandle.refresh`, never `reload`: it waits while the page is on its way elsewhere
  (Back, Forward, an address, a link) and is dropped when the page leaves its file. A page that says its file is
  missing stays so until Retry; when it loads, the Editor reads the file too.
- **One notice per html tab.** `DocNotices` is drawn under the Editor's header in Raw and between the bar and the
  page in Rendered, from one state: the Editor's `changedOutside`, and `PagePane`'s `filesChanged` for the files the
  page loaded. The notice's Reload, the bar's Reload and Cmd+R in the page are one action (`useFilePage.reload`):
  the Editor's text when it has no unsaved edits, and the page. Any new load of the page ends `filesChanged`.
- While the file has unsaved edits its tab stays on it: links, the address field, Back and Forward open what
  they lead to in a new tab.
- A caller of PageView gives and gets `file://` addresses for local pages, never `local-page://` ones.
- What a page asks shows in its own tab (`PageQuestions.tsx`, from `page-questions-store.ts`): a permission as a
  row under the bar, a message, a file question or a leave question as a pane dialog over the page. A `browser` tab
  closes through `useClosePage`, a close guard that asks the page; an html file's tab has its Editor's guard.
- `openLinkedFile` (`open-browser.ts`) opens a `file://` address: html as its page, any other file in its usual tab.
- `openBrowserTab(projectId, { url, afterTabId, background })` (`modules/browser/web-links.ts`) opens a
  browser tab; no `url` = a blank tab with the address field focused.
- The page's right-click menu is `modules/browser/page-menu.ts`: PageView reports a `PageSpot` (selection, field,
  link, image, already limited to what this page may lead to) and `pageMenuItems` groups the items. A new item
  joins its group there and gets its action in `PageMenuActions`. The menu opens once `browser.spot` has answered,
  300 ms at most.
- **Page quote** (`src/shared/page-quote.ts`) — `PageQuote { text, heading, source, cut }`, `source` = a file
  (`path` as `Copy path` gives it, `unsaved`) or a page's `address`. `quotedWords` picks the words of a
  right-click (the selection made before it, else the block under the pointer), `pageQuote` cleans and caps them,
  and `pageQuoteText` is the only place that writes the agent's text:
  `Quote from file|page …`, `Section: …`, then the page's lines, each behind `> `. The words are the page's, so a
  new use of them goes through `pageQuote`, never around it.
- **Comments on a page** (`modules/browser/usePageComments.tsx`; [documents](./documents.md) "Comments"). What the script
  says counts only for the address the tab shows: a single-page app changes it under the marks. Marks are sent at each
  `ready`, at each change of the review and at each change of address. A text is called changed when the page has not
  shown it for 1.5 s. A place on the page becomes one in Pomade's window by the page's box and its zoom
  (`bounds().width / place.view.width`).
- **Comment mode** is state of the tab's `usePageComments`. The script starts every document with the mode off, so it is
  told at each `ready` and at each change; an answer to that is counted off, and a `mode` off nobody asked for is Esc in the
  page. Esc in Pomade leaves the mode when no menu or dialog is open. The mode goes off with a send, with Raw and on
  a page that takes no comments. While it is on, the keyboard is not given back to the page when the comment box closes.
- `New agent chat ▸` in the page's and the Editor's right-click menus is `modules/terminal/agent-chat.tsx`
  (`useProjectAgents`, `agentChatItem`, `startAgentChat`).
- Find on page is `usePageFind.ts` over `PageHandle.find`, drawn with `components/FindPanel.tsx`, the Editor's
  panel for Rendered and CSV too. On `editor:find` the browser answers in a tab that shows a page
  (`showsPage`), the Editor in any other document tab.
- A web page's source is a browser tab on `view-source:<address>` (`pageSourceAddress`, `sourcePage`): Chromium's
  own read-only view, where nothing of the text runs. Only Pomade loads one (`isLoadableUrl`); a page never
  leads there (`isBrowsableUrl`). `executeJavaScript` never answers in one. A local html file's source is its
  Raw view.
- The address field is `modules/browser/AddressField.tsx`: the typed text and the list of visited pages under it
  (`browser.suggestPages`), which draws over the page and closes when the field loses the keyboard.
- `ClearBrowserData.tsx` is the one confirmation of Clear browser data…, for the ⋯ menu and Settings. A `Modal` or
  `ConfirmDialog` that opens over a page takes the keyboard (`takesFocus`), or the page would get Escape.
- A press outside the page takes keyboard focus from it, even on a button that keeps focus; the pane gives it
  back when nothing else took it (`settleFocus`).
- Focus moving into a page fires no `focusin` in Pomade's document, only the window's `blur`;
  `document.activeElement` is then the page's element.
- A page out of view never keeps the keyboard ([host-api-frames](./host-api-frames.md) "The keyboard").
- The pure rules (address parsing, allowed addresses, failure texts, page chords) are in
  `src/shared/browser.ts`; what a tab becomes when its page moves, in `src/shared/page-tab.ts`.

## Pictures

- A file of `PICTURE_EXTS` opens in a `doc` tab whose `richKindFor` is `picture`. `EditorPane` draws it with
  `modules/editor/picture/PictureBody.tsx` over the state of `usePictureTab.ts`. An SVG has a Raw too and is drawn
  from the Editor's text, unsaved edits included; any other picture is never read as text (`Refusal`
  `{ reason: 'picture' }`), so it can never be saved over.
- `picture/PictureView.tsx` is the one component that draws a picture: `src`, `alt`, `zoom` (`'fit'` or a scale; the
  caller holds it), `onZoom`, `fitWith?` (the size of a picture beside it: `'fit'` is the scale both fit at),
  `onLoad(size)`, `onError`. It fits (never enlarging), scrolls, pinches and switches on
  a double click. Its `PictureHandle` has `zoomBy`, `toggleZoom`, `png`, `focus`, `scroller`. It knows no tab, file
  or header. The zoom arithmetic is in `src/shared/pictures.ts`.
- `picture/useDrawnPicture.ts` keeps what became of a view's `src` (its size, or that it cannot be drawn) and copies
  it. `picture/usePicturePair.ts` joins two views: one zoom, and scrolling by the same part of each picture.
  `picture/picture-version.ts#findPictureVersion` gives the address of a `VersionSource`: from main, or from the text
  of an SVG's draft or local version. The version tab, the comparison and the deleted-file view use it.
- `picture/PictureControls.tsx` has the parts around it: `PictureFacts`, `ZoomButton`, `zoomItems`, `pictureItems`.
- `picture/picture-keys.ts#usePictureKeys` gives a picture on screen the zoom items, Left, Right and Cmd+C while focus
  is inside its root and no menu or dialog covers it; with focus nowhere the last one mounted has them.
- `picture/picture-popup-store.ts#showPictures(pictures, { start?, returnFocus? })` shows pictures over the window
  (`picture/PicturePopup.tsx`, one host in `App.tsx`). A picture is `{ path }`, a path as a doc tab has it; the popup
  knows nothing of the opener. One picture has no arrows. It holds the keyboard while open, over a `<webview>` too;
  on closing the keyboard goes to `returnFocus()`, else to the element that had it, else to the active tab.
  It is opened by an image of a markdown document and by an app's `pictures.show` ([host-api-frames](./host-api-frames.md)).

## Assets of a markdown document

The files `![alt](target)` names, in Live and Rendered (`modules/editor/assets/`). Raw shows the text.

- `asset-store.ts#AssetStore` — one per editor pane; what each target names, `AssetState`: `picture` (with the address
  it is drawn from), `file`, `moved` (one file of that name is elsewhere), `several`, `missing`, or `other` (a web
  address, a folder: the chip only). A link works when its path is there from the document's folder, the project's
  root or the workspace's. `watch(target, onChange)` looks it up once and keeps it up to date, `peek` reads it,
  `filesChanged(changes)` takes a batch of `fs.onChanged`, `checkAll()` looks at every link again (the pane is shown,
  the window gets the focus, the document moved).
- `useDocAssets.tsx` makes a pane's `DocAssets` (the store and what a click opens), the same object for the pane's
  life; `EditorBody` hands it to `LiveEditor` and `RenderedMarkdown` as `assets`.
- `asset-view.ts#AssetView` draws one image for both views; `live-assets.ts` wraps it in a CodeMirror widget,
  `rendered-assets.ts` in a ProseMirror node view. `noteParts` has the parts of a broken link's note, in order.
- `relocate.ts` has every move, rename and copy of files a person makes in Pomade (`relocate`, `relocateOne`) and Move and
  Copy on the note (`bringAsset`): it tells main what only the renderer knows (`docsContext`), holds the open documents'
  disk checks and saves meanwhile (`doc-buffers.ts#holdDocs`), retargets the tabs and hands each rewritten document to its
  `DocChannel.relinked`. `DocAssets.fixes(name)` says what the note offers (`fixesFor`: Move and Copy, or Update link).
- An image that ends its line in a paragraph or a list item is shown in place (`liveImages`, `imagesInPlace`: one rule);
  any other is a chip.
- `EditorLinkPopoverState.fix` makes the link popover the box that corrects a broken target: it takes the keyboard and
  offers Save (`link-popover-save`) in place of Open.
- `EditorLinkPopoverState.toBlock` puts an image in a link's place (`Show as block`); an engine sets it where a block
  can show. The popover offers it once `block-link.ts#blockLinkOf` finds a file by the link. `TargetEdit.toLink` is
  the way back (`Show as link`, in the context menu and in the box of a file's block). `live-blocks.ts` and
  `rendered-blocks.ts` write both; `own-line.ts` decides when a block needs a line of its own.
- `dnd.ts#TREE_DRAG_MIME` marks a dragged row of the file tree; its value is the path as the tree has it.
- `image-chip.ts` has the chip (`imageChip`, testid `image-chip`) and `openImage`, which finds the file as a link is
  found: a picture opens in the popup, with Cmd in a tab; anything else does what a link does.
- Test ids: `asset` (with `data-state`), `asset-picture`, `asset-file`, `asset-facts`, `asset-note`, `asset-open`,
  `asset-fix-move`, `asset-fix-copy`, `asset-fix-link`, `asset-file-note`, `asset-reveal`, `asset-to-link`,
  `link-popover-block`, `menu-show-as-link`.

## Web links

- Every clicked web link opens through `openWebLink(url, gesture?)` (`modules/browser/web-links.ts`), never
  through `app.openExternal`. `gesture` is the mouse event (`LinkGesture { metaKey, shiftKey }`); none = a
  plain click. The setting `webLinksOpenIn` and Cmd+Shift are applied there (`webLinkPlace`,
  `src/shared/browser.ts`): a new browser tab in the active project, or the default browser.
- An app's link (`tabs.openLink`, [host-api-frames](./host-api-frames.md) "Delegated calls") takes the same two
  steps `openWebLink` is made of: `linkPlace(url, gesture?)` (where it goes; a non-web address goes to the
  system) and `openLinkAt(url, place, projectId?)` (a browser tab in that project, default the active one, or
  `app.openExternal`).
- An opener passes the event down: `activateResolved(resolved, gesture)`,
  `openEditorLinkRegion(region, nav, at, gesture)`. Only web links read it; a file link ignores it.

## Tab drag

`src/renderer/dnd.ts`: a tab dragged off the strip writes `TAB_DRAG_MIME`
(`application/x-pomade-tab`) next to its `text/plain` tab id. A drop target outside the strip
detects a tab drag with `isTabDrag(dataTransfer)` (only `.types` is readable during `dragover`),
never by sniffing `text/plain`, and handles `dragover` / `drop` **without** `stopPropagation` —
the strip clears its drop indicators from window-level listeners. Projects panel project rows are such
targets (drop = `moveTabToProject`).

## Overlays

- `components/ContextMenu.tsx` is the one renderer-built menu (no native menus): items, submenus,
  clamping. With `takesFocus` the menu has the keyboard: arrows, Home and End move among its items. `alignRight` makes
  `x` its right edge, under a button at the right of its row. An item's `ariaLabel` is its accessible name when its label alone does not say
  it (a count in `trailing`). Over a page it needs `takesFocus`, or the page gets Escape. `components/Popover.tsx` is the one anchored popover;
  `components/Modal.tsx` is the window-level dialog (Esc closes only the topmost open modal or menu, `components/escape-stack.ts`, so a
  confirm or a menu over Settings closes alone; `bare` = the children fill it, with no header), `components/DialogShell.tsx` the pane-scoped one; `components/Tooltip.tsx` the one tooltip box.
- Every pointer-positioned overlay clamps through `hooks/use-clamped-position.ts`
  (`useClampedPosition` for menus and pickers, `useClampedSubmenu` for flyouts, `useClampedTooltip`)
  — 8 px viewport margin, measured parked at the origin inside a layout effect; a submenu is
  `position: fixed` and flips left when the right side has no room. A new overlay uses the hook
  (through `ContextMenu` when it is a menu), never a raw `left` / `top`.

- **Toasts** (`hooks/useToast.tsx`, `useToastStore.push(message, kind?, options?)`) leave after 4 s, on a click at once. `tag`: a
  newer toast of the tag replaces the shown one. `action`: a button at the end. `stays`: it stays until its close button
  is pressed, and its text can be selected — for a failure the user must not miss.

## Controls

- `components/Switch.tsx` is the one on/off switch (`role="switch"`), for something switched as a whole: an app in
  Settings ▸ Apps. A setting among others is a checkbox.
- `modules/settings/placement-edits.ts` (pure) is every edit Settings makes to a `StripVisibility` — where an app's
  icon or a quick action shows — and to an app's `appPlacement`.
  An exception is the opposite of the default; each edit drops the exceptions of deleted groups and projects;
  a new default keeps only the exceptions that differ from it; an app left at its defaults has no key. A
  chosen `opens` is stored even when it equals the manifest's action, except a panel app's `panel`: `tabView`
  holds only beside an explicit `opens`.
- `modules/settings/quick-action-edits.ts` (pure) is every edit Settings ▸ Quick actions makes to `quickActions`, and
  what its lines say. A name equal to the one suggested for the details follows them. Each edit is made over the list
  in the store at that moment and saved whole (`setQuickActions`).
- `modules/projects-panel/IconPicker.tsx` offers images only with `onImageChange`; a quick action's icon has none.
- Settings ▸ Apps and a group's menu both hide an app's group row through `Group.hiddenAppRows`
  (`workspace-store.updateGroup`).

## Editor invariants

- **Context menu in an editable.** The editor's `contextmenu` handler must not `preventDefault()`
  (the browser-level context-menu request carries the spellcheck data) and must not mount the menu
  in the same task (its scrim would take Chromium's hit test): the menu is parked and mounted when
  `app:spell-context` arrives (200 ms fallback). Any overlay opened from a `contextmenu` handler in
  an editable pane follows the same rule.
- **Spell markers.** The raw, live and rendered editors never rebuild an unchanged line's text
  nodes when the caret moves: a per-line decoration keyed on the selection is a **line**
  decoration (wrapper attributes), never a mark decoration over the line's text.
- **Comment marks.** Each engine draws comments as its own decorations (`comment-marks.ts`: `pomade-comment`,
  `data-comment-id`), mapped through every edit and never dependent on the caret or the selection. A mark is found
  again by its anchor only when a document or a view opens or its text is replaced; between those the decorations
  are the truth and the anchor and quote of an unsent comment follow them.
- The terminal link scanner (`modules/terminal/term-links.ts`) and resolver
  (`term-link-open.ts`) are shared with the editor's link layer, which resolves every editor link
  kind through `resolveCandidate`. The terminal never underlines a path that does not exist on disk;
  the editor underlines a missing local target muted and dashed (`.cm-editorLink-missing`,
  `.pm-editor-link-missing`) and says "No file at <path>" on click (`editor-link-missing`).

Tickets: T-083, T-088, T-097, T-104, T-119, T-158, T-169, T-184, T-390.
