---
doc: docs/modules/browser/downloads-and-saving.md
audience: engineers, product
holds: files a page downloads and `Save page as…` — the Save window, where the bytes wait, name collisions, the notices, how a web page and a local page are saved as a complete html; how it is built, invariants, tests, known limits
kind: reference
---

# Downloads and saving

**Module:** `browser` · **UI:** the standard Save window, the notices `Downloaded <name>` and `Saved <name>.html` with `Reveal in Finder`, `Save image…` in the page's right-click menu,
`Save page as…` in the ⋯ menu · **Code:** `src/main/downloads.ts` (the session's `will-download`, the Save window), `download-core.ts` (the state machine, `placeFile`, `savedNotice`),
`page-save.ts` (`Save page as…`, Electron half), `page-save-core.ts` (the name, the target, assembling a local page, the move into place), `src/renderer/modules/browser/BrowserPane.tsx` (`savePage`),
`page-menu.ts` · **e2e:** `browser-downloads.spec.ts`, `browser-save-page.spec.ts` · **Contracts:** [ipc-app](../../contracts/ipc-app.md) "Browser" (`savePage`, "Downloads"),
[events-and-notices](../../contracts/events-and-notices.md) "Notices store"

## Downloads

Every download of the browser's session — a link, a `download` attribute, a file type the page cannot show, `Save image…`, a page that builds a file — arrives at the session's one
`will-download` handler, whichever page or tab started it; nothing else handles one.

1. Electron needs the save path before the event returns and the Save window is asynchronous, so the bytes start into `<userData>/browser-downloads/<id>/` (emptied at launch: no download outlives Pomade).
2. The **standard Save window** (`dialog.showSaveDialog`, on the window of the download's page, with `createDirectory` and the overwrite confirmation) suggests the file's name in the Downloads folder. The name is the one the server or
   the address gave, made safe by `suggestedName` (a `/`, `\` or control character becomes `_`, leading dots and spaces go, 200 characters at most with the extension kept, `download` when nothing is left).
3. **Cancel** cancels the download and says nothing.
4. When the download is complete the file is moved to the chosen path (`placeFile`) and a Pomade notice `Downloaded <name>` is posted: `Saved to <folder>` (the home folder as `~`), with the action `Reveal in Finder`.
   A file at the chosen path when the window asked is replaced — the window asked. One that appeared later is never replaced: the file takes the next numbered name (`report (1).pdf`) and the notice adds `, since <name> is already there`.
5. The first interruption of a download cancels it and posts `Could not download <name>` (`The download stopped before the file was complete. Nothing was saved.`): Chromium would retry a broken connection on its own, again and again, and never report an end. A failed
   move posts `Could not save <name>` with the reason. Nothing half-written is left at the chosen path.

A download goes on when its tab closes. Two downloads at once keep their own windows, files and notices. A download shows no progress; it ends in its notice, which also stays in the Notices panel ([notices](../core/notices.md)).
A local page downloads its own data and a file it builds the same way.

`Save image…` (right-click on an image) starts a download of the image's address through the page (`webview.downloadURL`): the image's own web address, a `data:` or `blob:` image the page made, and a local file's image only from a local page.

## Save page as…

`Save page as…` (⋯ menu; enabled for a web page or a local html file that has loaded, `canSave`) saves what the tab shows as a **complete html**: the file and a folder beside it, `<name>.html` and `<name>_files/`, which the file's links name. It is disabled on a blank tab, a failed load and a
page's source; main rejects a page that shows nothing to save with `There is nothing to save here.`

The Save window (the downloads' own, `environment()` in `downloads.ts`) suggests the page's title made safe plus `.html` in the Downloads folder — the file's name for a local page with no title, the host for a web page with none; 150 characters before `.html`. Cancel ends it quietly. The page
is written into `<userData>/browser-downloads/<id>/` under the name it will have and **moved to the chosen folder only when whole** (`placePage`): an interrupted or failed save leaves nothing at the destination, and one that replaces an earlier save swaps the folder in first and the file last, putting the
earlier one back if the swap fails. A file at the chosen path is replaced with its folder (the window asked). A folder of that name with no file beside it is never replaced: the page takes the next numbered name, `<name> (1).html` and `<name> (1)_files` (`pageTarget`). The notice is `Saved <name>.html`,
`Saved to <folder>` and `Reveal in Finder`; a failure is `Could not save <name>` with a reason (`Pomade cannot write to <folder>.`, `There is no room left in <folder>.`, `<folder> is not there any more.`, or the system's text) and `Nothing was saved.`

- **A web page** is saved by Chromium (`webContents.savePage(path, 'HTMLComplete')`): its stylesheets keep the links to their own images and fonts as written.
- **A local page** cannot be: Chromium saves no private scheme. It is assembled from a snapshot of what the page shows — a copy of the document run in Pomade's isolated world (the page itself is not changed), the html with every file address of its own area replaced by a token, and the css of `<style>`
  elements and `style` attributes that names files. Every file it names (images, scripts, stylesheets, media, frames, and the files a stylesheet names, `@import` included) is read **through the reading rules**, as the page itself was served, into the folder. A file that is refused or missing stays a `file://` link; past 2000 files the rest stay
  links too. The file holds no address of the private scheme and no key: a link to a local file becomes its `file://` address (`withoutKeys`). The snapshot has 15 s to arrive; a page that is busy does not hold the Save window back for ever (`The page did not answer.`).
- A page whose tab closes while the Save window is open is not saved, and says so.

## Invariants

- One handler for every download, and every other way to save from a page starts a download in the session or calls `placeFile` and `savedNotice`.
- Nothing half-written at a destination, and a file that appeared after the Save window asked is never overwritten.
- A local page's saved copy contains no `local-page:` address and no key, and reads nothing the page could not read.
- A web page's `savePage` runs in main; the renderer only asks (`browser.savePage`).

## Tests

`browser-downloads.spec.ts` (name and place, no name from the server, replace, Cancel, a cut-off download, a download after its tab closes, two at once, a local page's own data). `browser-save-page.spec.ts` (a website saved and opened from disk, names with spaces and brackets, replacing an earlier save whole, a foreign folder never replaced,
Cancel, an unplaceable save, a closed tab, disabled items, a local page saved under the reading rules). Unit: `src/main/download-core.unit.test.ts`, `src/main/page-save-core.unit.test.ts`.

## Known limits

- **A website saved with Save page as… lacks images and fonts named only in its stylesheets**: the saved stylesheet keeps their web addresses as written, so the copy shows them only online. (A local page's stylesheet files are read into the folder.)
- A broken connection ends a download at once; it is not retried or resumed.
- A page that does not hand over its snapshot in 15 s is not saved.

Tickets: E-054, T-373, T-375.
