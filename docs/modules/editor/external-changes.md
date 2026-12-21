---
doc: docs/modules/editor/external-changes.md
audience: engineers, product
holds: rule 8 in the editor — how a write by any other writer is detected, the notices and amber banner, Compare / Keep mine / Use disk version, the save-time conflict guard
kind: reference
---

# External changes — the file on disk is the truth

**Module:** `editor` · **UI:** the notices under the header ("This file changed on disk outside Pomade.", the
amber "File changed since your edits.", "This file no longer exists on disk …"), the comparison tab's
resolution bar, the "File changed on disk" confirm · **Code:** `src/renderer/modules/editor/useDocFile.ts`
(sync point, `checkDiskRef`, `behind` and the dismissed change, reload, Keep mine), `doc-io.ts` (`probeDisk`), `DocNotices.tsx`,
`open-doc-watch.ts` (renderer fan-out), `doc-buffers.ts` (the doc channel), `useSavePipeline.ts` (conflict
guard), `src/main/doc-watch.ts` (the watcher), `src/main/file-watch.ts` (watching single files by their folders), `src/shared/recovery.ts` (`SyncPoint`, `syncVerdict`),
`src/renderer/modules/git/compare/ComparePane.tsx` (resolution bar) · **e2e:** `rule8-recovery.spec.ts`,
`editor-save-state.spec.ts`, `browser-edit-reload.spec.ts` (the text behind a page), `picture-tab.spec.ts` (a picture)

## What it does

[PLATFORM](../../PLATFORM.md) rule 8: the file on disk is the truth. Any writer — an agent, git, an app,
Obsidian, Finder — may change a file that is open in Pomade, and Pomade never overwrites either version
silently and never reloads on its own. A doc without unsaved edits gets a notice with **Reload** / **Dismiss**;
a doc with unsaved edits gets an amber banner whose **Compare** opens a side-by-side where the two
versions are reconciled; a file that disappeared says so. The same holds for a [picture](./pictures.md) and for
an html file's page ([local html files](../browser/local-html-files.md)): what is on screen stays until Reload.

## Detection

**The open-doc watcher** (`src/main/doc-watch.ts`). The renderer declares the set of every open doc path in
every project (outside-workspace docs and the disk and live sides of comparison tabs included) through
`fs.watchDocs` (`startOpenDocWatch`, replace semantics). Main hands them to a `FileWatch` (`src/main/file-watch.ts`), which keeps **one non-recursive `fs.watch` per distinct
parent directory** of those docs, bounded by the number of open docs and never a recursive walk. The same class watches
the files a local page has loaded ([local html files](../browser/local-html-files.md)). Watching the
directory rather than the inode survives writers that replace a file by rename (atomic saves, `git checkout`,
most editors). A change to a doc's entry broadcasts `fs:doc-changed` after a 120 ms debounce, so a write is
caught when it lands, also in a background project. One IPC listener fans the events out to the panes.
Pomade's own saves trip it too; telling them apart is the renderer's job.

**Backstops.** The file tree's per-root watcher (`fs.onChanged`) triggers the same check, and a pane re-checks
once each time it becomes visible after being hidden (a parent folder renamed away, a watcher the OS tore
down).

**The sync point.** Each doc keeps the disk state its buffer last agreed with: the file's mtime plus a hash of
its bytes, set by Pomade's own load, save, reload and Keep mine. `probeDisk` stats the file; the same mtime
means in sync, a different mtime means read and hash the bytes. **Bytes decide, never the clock**: a touch, a
checkout to identical content, or Pomade's own save racing its watcher event is in sync (the sync point
follows the new mtime). A refused file, never read, treats any mtime change as a change: a picture that is no text is followed so, by its time alone
(its sync point holds no hash), and the same content written again is a change. A missing file is
reported as missing. Pomade's own save, an in-app rename or move, and retargeting never show a banner: a save
moves the sync point to the bytes it is about to write before the write, and in-app renames and moves retarget
open tabs across all projects with buffer and dirty state intact. App writes through the platform file layer
count as external.

## What the user sees

**Doc without unsaved edits.** The notice **"This file changed on disk outside Pomade."** with **Reload**
(re-reads the disk; the Rendered and CSV views remount; a picture is drawn from its new address, keeping its zoom and scroll position) and **Dismiss**.
The header Save button reads `Save`, not `Saved`, while the notice shows.

**Dismiss holds until that file changes again.** `useDocFile` keeps the content last seen on disk (`seenRef`: its hash, or its time for a file that was
not read) and the content whose notice was dismissed. `behind` says the disk holds a change the buffer does not; `changedOutside`, which shows the notice, is `behind` unless that change was dismissed. A later change to other content raises the notice again; coming back to the tab,
a change to some other file and a touch that leaves the content as it was do not. Typing after a Dismiss raises the amber banner, since the edits now stand over a disk that differs. The channel (`DocChannelState`) carries both flags, so a
comparison tab of the doc agrees.

**A picture and an html file's page.** The notice stands over the picture or the page, which stays as it is until **Reload**. A tab that was out of sight shows the notice when it comes back, never a silent reload. Pomade's own saves and
restores raise none. See [pictures](./pictures.md) and [local html files](../browser/local-html-files.md) "Changes on disk".

**Doc with unsaved edits.** The amber banner **"File changed since your edits."** with **Compare**; neither
the disk nor the buffer changes on its own. Compare opens a [comparison tab](../git/comparison-tab.md)
**disk ↔ my edits**: the file on disk now on the left, the doc's own buffer (editable) on the right, and a bar
("The file changed on disk since your edits. Take what you need from the left, then save — your version
replaces the disk one.") with the two resolutions:

- **Keep mine**: the buffer stays dirty and the bar closes. The current disk becomes the sync point, so the next
  save writes the buffer without a conflict prompt (an explicit choice), and the recovery copy is rewritten
  against the new sync point.
- **Use disk version**: the buffer becomes the disk content and the edits are kept as a discarded draft
  ([unsaved-recovery.md](./unsaved-recovery.md)).

Taking chunks from the left and pressing Cmd+S in the comparison tab is the same choice as Keep mine, then
save. The comparison tab of a doc shows the doc's notices too: a doc and its comparison share one buffer, one
dirty flag and one save path through the **doc channel** (`doc-buffers.ts`), which also feeds the Cmd+Shift+G
quick peek. An edit made there replaces the buffer here as an unsaved edit, and the Rendered or CSV view
remounts the next time the pane is shown.

**Behind a page.** An html file in Rendered is shown by the browser, and its Editor stays mounted behind it with the
file's text ([browser tabs](../browser/browser-tabs.md)). The tab has **one notice**, the Editor's (`DocNotices`), drawn under the header in Raw and between the
bar and the page in Rendered, from one state: the file's own change (`changedOutside`) and a change to a file the page loaded
(`PagePane`'s `filesChanged`, a stylesheet or a data file; the notice then reads the same). Neither the page nor the Editor's text follows another writer's change by itself:
the Editor's text stays as it was, and the page is served that text while the disk holds another one, so a load of the page (a link back, a reload by the page) shows what Raw shows.
**Reload** (the notice's, the bar's and Cmd+R in the page are one action, `useFilePage.reload`) reads the file into the Editor when it has no unsaved edits and loads the page, keeping its scroll position;
with unsaved edits the page loads again and the edits stay, and the notice for a page's file says `A file this page uses changed on disk outside Pomade.` **Dismiss** settles both views and holds until that content changes again.
With unsaved edits to the html file itself the amber banner (**Compare**) shows in either view, and so do the missing-file and recovered-edits notices (`DocNotices`); the page shows the unsaved text.
A file the page loaded that Pomade itself wrote (`fs.write`, `fs.writeOutside`) raises no notice: the page loads again. When the Editor's text cannot be written back as it was read (another encoding, mixed line ends), the page is left as it is until Reload.

**File missing.** **"This file no longer exists on disk (moved or deleted). Saving will recreate it."**

**Save-time guard.** The watchers only raise a passive hint; the authority is the probe a save runs before
writing (`handleSave` in `useSavePipeline.ts`), which also catches a divergence the watchers missed. If the disk
changed since the sync point the **"File changed on disk"** confirm appears (**Cancel** / **Reload instead** /
**Overwrite**, see [save-and-file-lifecycle.md](./save-and-file-lifecycle.md)). Quit's Save all docs treats a
diverged file as blocked instead of asking.

## Boundaries worth knowing

- Dirty tabs on the same file in two projects are never merged; each compares against the disk on its own.
- Version tabs have no rule-8 checks.
- A page that reads a data file again by itself still gets the notice when that file changes, though it may already show the new data; a file that only a page's worker loads is not watched.
- Test hook: `globalThis.__pomadeDocWatch.dirs` (main process) is the number of directory watches held.

Tickets: E-016, E-030, E-035, E-037, E-055, T-142, T-367, T-376, T-377.
