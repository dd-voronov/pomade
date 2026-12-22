---
doc: docs/modules/browser/local-html-files.md
audience: engineers, product
holds: html files as pages in the browser — Rendered and Raw, one tab between a file and the web, unsaved edits shown in the page, what happens when its files change on disk (a notice, Reload), the reading rules and areas, links from a local page; how it is built, invariants, tests, known limits
kind: reference
---

# Local html files — a file as a page

**Module:** `browser` · **UI:** the `Rendered` button on the browser bar and the `Raw` button in the Editor's header, `Open raw` in the file tree's
right-click menu, the notices between the bar and the page · **Code:** `src/renderer/modules/browser/`
`PagePane.tsx`, `BrowserPane.tsx`, `useFilePage.ts`, `open-browser.ts`; `src/renderer/modules/editor/` `EditorPane.tsx` (`behindPage`), `DocNotices.tsx`, `useDocFile.ts`,
`open-mode.ts`, `doc-kind.ts` (`richKindFor` → `page`); `src/shared/{local-pages,page-tab}.ts`; `src/main/{local-pages,page-files,file-watch}.ts` ·
**e2e:** `browser-local-pages.spec.ts`, `browser-edit-reload.spec.ts` · **Contracts:** [ipc-app](../../contracts/ipc-app.md) "Browser" ("Local pages"),
[renderer](../../contracts/renderer.md) "Browser page", [documents](../../contracts/documents.md) (the doc channel's `pageText()`)

## What it does

A `.html` or `.htm` file opens as its page: the browser bar over the file rendered as a browser would, scripts, styles, images,
data files and web libraries included. A file's two views are `Rendered` (the page) and `Raw` (the text, in the Editor); the tab's one button
swaps them, on the bar as `Rendered` and in the Editor's header as `Raw`. Every opener that makes a document tab — the file tree, a terminal link, an
app's open — goes through `initialDocMode`, which gives an html file `rendered`; a line in the link (`report.html:12`) opens it Raw, since a line is a place
in the text. The file tree's right-click menu offers the other view, `Open raw` (`otherViewAction`); an open tab of the file swaps to it.

A local html file takes comments, on its page and in Raw, with one review for both ([page-comments](./page-comments.md)).

## One tab between a file and the web

The tab is a document tab while the page shows a file and a browser tab when it shows the web ([browser-tabs](./browser-tabs.md) "The tab is what its page shows").
A link, the address field, Back and Forward move it between the two under one id; `Back` from a website returns to the report. `PagePane` holds both
views under the one pane `PaneHost` keeps mounted:

- the **Editor**, mounted while the tab is a file's, with its buffer, guards, recovery and dialogs; while the page shows it draws no header and no editor
  (`behindPage`), and its notices (`DocNotices`) are drawn between the bar and the page; Raw draws the same notices under its header, from the same state;
- the **page**, made at the first `Rendered` and then only hidden. Under `Raw` the tab stays the file's whatever the hidden page does; a page that
  went elsewhere meanwhile is brought back to the file when it shows again.

A page that goes to another file gets another Editor (`pageMovesByTab`); a rename or move of the file keeps its Editor, and the page goes on
under its new address (`PageHandle.moved`, a `history.replaceState` inside the same area, else a load).

## Unsaved edits show in the page

The page shows the file as the Editor holds it (`useFilePage.ts`). While the Editor's text is not what the disk holds — it has unsaved edits, or another writer changed the file — the text, as Save would write it, is given to main
(`browser.editorText`, `EditorText { text, unsaved }`), which serves it to that tab's page in place of the file, after the reading rules, for that one file. The page loads again
when the text it shows is not the text now, keeping its scroll position; a page out of sight loads when it shows. Edits undone back to the saved text show the file again.
`Cmd+S` in the page or its bar saves the file as the Editor does (`onSaveKey`; `pageKeyAction` takes the chord from a focused page). The saved text of a file that another writer changed, when it cannot be written back as it was read (another encoding, mixed line ends), is not served
(`DocChannel.pageText()` answers `as-shown`): the page stays as it is until Reload.

While the file has unsaved edits its tab stays on it (main refuses a navigation that leaves the file):

- a link, the address field, Back and Forward open what they lead to in a **new tab** and toast `<title> has unsaved edits, so this opens in a new tab.`;
- a page that goes elsewhere by itself, with nobody having clicked or typed in it since it loaded, stays and opens nothing (or each reload would open a tab);
- when the file is rewritten on disk under unsaved edits the page keeps the edits and `File changed since your edits.` with `Compare` shows above it;
  Save then asks as in the Editor ([external-changes](../editor/external-changes.md));
- unsaved edits recovered after a crash show in the page with the Editor's `Recovered unsaved edits` notice
  ([unsaved-recovery](../editor/unsaved-recovery.md)).

## Changes on disk

Every file served to the page — the html, its stylesheets, scripts, pictures, data — is watched (`src/main/file-watch.ts`: one non-recursive `fs.watch` per folder, at most 256
folders per page) and known by its content, or by size and time over 4 MB (64 MB for an html file). After 200 ms of quiet (1 s at most) a file whose
content really differs raises `browser:page-changed` **once for each content** (`PageFiles.told`), with the kind of change (`PageChange`):

- `page` — the page's own file. The Editor compares the disk with its text (`checkDisk`) and decides whether another writer did it;
- `files` — a file the page loaded that another writer changed: the tab's notice shows (`PagePane`'s `filesChanged`);
- `stale` — a file the page loaded that Pomade itself wrote (`notePomadeWrite`, from `fs.write` and `fs.writeOutside`), or an Editor's text that came while the page was being read: the page loads again, with no notice.

Said nothing: a touched file, Pomade's own save of what the page already shows, a file the page read again meanwhile, a file that is gone (the page stays; once back with other content it says so), a change already told. The watches go when the page moves on or its tab
closes. A file that a worker loads is not seen.

**The page never reloads for another writer's change.** The tab has one notice, `This file changed on disk outside Pomade.`, for the file itself and for the files it loaded — the same in Rendered and Raw, with **Reload** and **Dismiss**
([external-changes](../editor/external-changes.md) "Behind a page"). The notice's Reload, the bar's Reload and Cmd+R in the page are one action (`useFilePage.reload`): the page loads again and, when the Editor has no unsaved edits, it reads the file too, so
the page and Raw show one text; the scroll position stays. With unsaved edits the notice for a loaded file reads `A file this page uses changed on disk outside Pomade.`, and Reload loads the page again with the edits kept.
**Dismiss** keeps what is shown and holds until that file's content changes again. A page out of sight remembers the change: coming back shows the notice, never a silent load. Any new load of the page ends the notice of its files.

A load of Pomade's own (`PageHandle.refresh`, never `reload`) waits while the page is on its way to an address (Back, Forward, a link, the address field) and is dropped when the page leaves its file, so it never takes the page back from where the Owner sent it.
A page that says `Can't find <name>` stays so until **Retry**, even when the file appears; Retry then loads the page, and the Editor reads the file too unless it has unsaved edits, with no notice.

## Reading rules

Main decides, on the real path after links are resolved; neither the renderer nor the page does ([security-and-permissions](./security-and-permissions.md) "The private scheme"):

- a page **in the workspace** reads any file in the workspace;
- a page **outside** it reads its own folder and the folders below;
- a **hidden** file or folder (a name starting with `.`) is refused, except that a page lying inside a hidden folder still reads its own folder — what is hidden below that stays refused;
- everything else is refused; a path that does not exist is told from a refused one only where the page may read (`404` `Can't find <name>`, `403` `Can't open <name>` — `Its name or folder is hidden, so Pomade's browser does not read it.`).

The page loads from `local-page://<area>/<key>/<path>`; pages with the same rights share an **area**, one web origin (`workspace`, or one area per folder for a page outside the
workspace or in a hidden folder), and any others are strangers to each other. Only GET and HEAD are served. `file:` links in a page are followed the
same way; `Range` requests are served (video and sound seek); an html page that is valid UTF-8 is served as UTF-8.

## Links from a local page

- A link to another html file stays in the tab, which becomes that file's; with other rights
  the page loads under that area's own address.
- A link to a file that is no page (markdown, image, PDF) opens that file in its usual tab, beside the page's tab; Cmd+click opens a file or a page in a tab behind.
- A link to a file that is not there shows `Can't find <name>` with `Retry`; Back returns.
- A link to the web moves the tab to the web. A website never reads a local file, even with a page's own address.

## Invariants

- The page's address is never shown, stored or passed outside `PageView` and main: callers see `file://` addresses.
- The reading rules are checked on every request, and again on every navigation (`will-navigate`): only a page of the same area leads to a local file, never a website or a redirect.
- The Editor's text and the page never diverge silently: the page shows the text the Editor holds, or the file on disk when the Editor's text is the disk's.
- Another writer's change never reloads the page or the Editor's text by itself; only Reload does.
- One browser tab's page gets its Editor's text; no other page does (the tab's mark header, which no page sees).

## Tests

`browser-local-pages.spec.ts` (rendered report with styles, scripts, data and a web library; Rendered / Raw swap; link rules; the reading rules; the address field with files; rename follow; `Open raw`; preview tabs;
restart on the file), `browser-edit-reload.spec.ts` (unsaved edits in the page, Cmd+S, a rewritten stylesheet or file asks and Reload keeps the scroll, Dismiss until the next change, a page out of sight, a stylesheet saved in Pomade, edits and links, rewrite under edits, recovery, a version restored from History). Unit: `src/shared/local-pages.unit.test.ts`,
`src/main/local-pages.unit.test.ts` (rights, areas), `src/main/page-files.unit.test.ts`, `src/main/file-watch.unit.test.ts`.

## Known limits

- A file that a worker loads is not watched, so a change to it raises no notice.
- A page that reads a data file again by itself still gets the notice when that file changes, though it may already show the new data.
- A page in another encoding or with mixed line ends stays as it is until Reload; if it loads itself meanwhile, it shows the file on disk while the notice is up.
- A page reads nothing outside its rights: a report outside the workspace cannot load a stylesheet from a sibling folder.
- A page of a local file cannot be saved by Chromium; `Save page as…` assembles it from what it shows ([downloads-and-saving](./downloads-and-saving.md)).

Tickets: E-054, E-055, E-057, T-366, T-367, T-368, T-377, T-390.
