---
doc: docs/modules/filetree/file-management.md
audience: engineers, product
holds: creating, renaming, moving, copying and trashing from the tree — context menu, double-click rename, drag and drop, collisions, tabs following moves; how it is built
kind: reference
---

# File management — create, move, copy, rename, trash from the tree

**Module:** `filetree` · **UI:** the tree context menu, the header buttons, row drag and drop ·
**Code:** `src/renderer/modules/filetree/{filetree-ops.ts,TreeContextMenu.tsx,TreeModals.tsx,NamePrompt.tsx,TreeRenameField.tsx,entry-name.ts,FileTree.tsx}`,
`src/main/{fs-service,fs-ops}.ts` (`fs.relocate` / `fs.trash` / `fs.trashOutside`), `editor/assets/relocate.ts` ·
**e2e:** `filetree-manage.spec.ts`, `filetree-open-view.spec.ts`, `filetree-mounts.spec.ts`

## What it does

The tree is a file manager: a right-click menu with Cut / Copy / Paste, rename, trash and path
copying; drag-and-drop moves; a collision dialog instead of raw errors; and **open doc tabs follow
every in-app move or rename** (in every project, buffers preserved, no reload). The same operations
work under [mounted roots](./mounts.md), through the outside-workspace doors, with the boundary
rules listed there.

## The context menu

Right-click a row. Items, in order:

- **Open in editor** (files) — always a real tab, never the preview slot, in the view a plain open gives (a CSV
  as its table, an html file as its page, a picture as a picture).
- **Open raw** / **Open rendered** (files with two views: markdown, CSV, `.html` / `.htm`, SVG) — a real tab of
  the file in the view a plain open does not give: **Open raw** for a CSV (opens as its table), an html
  file (opens as its page), an SVG (opens as its picture) and markdown (opens rich), **Open rendered** for markdown while "New markdown
  opens as" is Raw (`otherViewAction` in `editor/open-mode.ts`; `modeForView` picks the mode: a CSV's
  table, the html page, an SVG's picture, markdown's own rich view or the "Editing markdown" default). An open tab of the file
  switches to that view instead of opening twice (`openDocByPath` with `view`); a tab opened rendered this
  way stays rendered under the Raw default (`markExplicitRich`). Other files, a raster picture included, have no such item.
- **Show history** (files) — opens the doc with its [Document history](../git/document-history.md)
  panel showing.
- **New file** / **New folder** — created in the folder the row implies (folder → itself, file → its
  parent). The `New file` / `New folder` prompt takes a name (`name.md` / `folder-name` as
  placeholder) and **Create**; a name with `/` creates the folders in between. A name that exists
  already is refused with an error toast.
- **Start new project from here** (folders) — opens the New project dialog with the folder's path in
  *From existing folder* mode (`new-project-store.startFromFolder`; the Projects panel owns the dialog, see
  [groups and projects](../projects/groups-and-projects.md)). Disabled with the tooltip `This folder
  is outside your workspace` under an outside root; enabled under a within-workspace mount.
- **Cut** / **Copy** / **Paste** — the tree's own clipboard. Copy also puts the full paths on the system clipboard as text, and a
  markdown document takes them as [files](../editor/assets.md). Cut → Paste moves; Copy →
  Paste duplicates (into the same folder it yields `name copy`). Paste is disabled until something is
  on the clipboard, and lands in the target folder (a file target's parent; the root for the
  empty-area menu).
- **Rename** — in place: the row's name becomes an input at the same spot, font and row height, the
  name before the extension selected (a folder, a dotfile or a name without an extension: the whole
  name). **Enter** renames; **Escape** or a click away cancels. **Double-clicking** a file or folder row
  renames the same way: the first click of the pair has already opened the file or toggled the folder;
  the second click only selects, so a folder toggles once and no second tab opens. Modified
  double-clicks (Shift / Cmd / Ctrl) are selection-only, and a ghost (deleted) row never renames. A
  refused name — empty, `.` or `..`, containing `/`, or an existing name — shows its reason under the
  input, over the rows below (nothing moves), and the input stays open. The input survives the tree's
  reloads; it closes once the folder has reloaded under the new name. New file and New folder keep
  their prompt (`NamePrompt`).
- **Move to Trash** — the OS trash, always recoverable; Pomade never `rm`s. An in-workspace item goes
  straight to the trash; an item under an outside root asks first, and so does a document with
  [assets of its own](../editor/assets.md), which can go with it.
- **Copy path** / **Copy full path** — workspace-relative vs absolute (an outside path is absolute
  either way); a `Copied path` toast confirms.
- **Reveal in Finder** — a file's parent folder or the folder itself, through `app.openPath`.

The root header and the empty tree area show the target-less variant (New file / New folder / Paste /
Reveal in Finder); a mount header shows its root menu instead ([mounts](./mounts.md)).

## Drag and drop

Every row is draggable; drop targets are **folder rows**, **root headers** and an open
markdown document, which gets a [link to the file](../editor/assets.md). A drop into the item's
own current folder is a no-op, and a folder can never be dropped into itself or a descendant
(`canDrop`). The drop highlight shows the receiving folder. Dragging a row out of a multi-selection
moves only that row ([multi-select](./multi-select.md)). A drag moves; there is no drag-to-copy.

## Collisions

A move (drag or single-item Cut → Paste) landing on an existing name opens the collision dialog
(`“<name>” already exists`):

- **Move with a new name** — `fs.relocate` with `onCollision: 'rename'`; picks a free `name copy`,
  `name copy 2`, … name.
- **Overwrite** — offered only when **both sides are files**; the displaced file goes to the OS trash.
- **Cancel**.

Copies never need the dialog: a copy renames itself around a clash. A multi-item paste applies the
same rules item-wise with no dialog ([multi-select](./multi-select.md)).

## Open tabs follow

After every successful in-app move or rename, `tabs-store.retargetPaths(old, new)` retargets every
open doc tab whose path is the moved file or lies under a moved folder, **in every project**: the
tab's path and title change, the buffer (including unsaved edits) is untouched, and later saves go
to the new location. A genuine external delete still surfaces as the editor's "no longer exists on
disk" notice. Main records in-workspace moves for [local history](../git/local-history.md)
(`noteMoved`), so a moved document keeps its versions. A moved document's
[assets](../editor/assets.md) come along, or its links are updated.

## Implementation notes

- Moves, renames and copies go through one channel, `fs.relocate`, inside the workspace and outside it, and one
  renderer function, `relocate` in `editor/assets/relocate.ts`; `moveEntry` / `copyEntry` in `fs-ops.ts` hold the
  collision and folder-into-self rules.
- For the rest the renderer dispatches on the path: absolute → the `*Outside` doors, relative → the escape-guarded
  in-workspace channels (`createFileD`, `trashD`, `existsD`, `statD`).
- After an operation the tree reloads the affected directories and expands the destination.
- Errors from main reach the user as toasts through `cleanIpcError`.

## Boundaries worth knowing

- The tree's Paste reads the tree's own clipboard, per session: files copied in Finder do not paste into the tree.
- Deleting is always trash; there is no delete-permanently affordance.
- Multi-selection changes the menu and the paste rules — see [multi-select](./multi-select.md).

Tickets: E-012, E-016, E-055, T-133, T-182, T-368, T-376.
