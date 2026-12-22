---
doc: docs/modules/browser/security-and-permissions.md
audience: engineers, product
holds: what keeps a page in the browser tab contained and what it may ask — the lock on every page, the private scheme and its key, the session and what is stored, site permissions, page questions (messages, leaving, file access), sign-in windows, visited pages, Clear browser data; how it is built, invariants, tests, known limits
kind: reference
---

# Security and permissions — what a page may do and ask

**Module:** `browser` · **UI:** the permission row under the bar (`page-permission`), page dialogs over the page (`page-dialog`), `Site permissions…`
(`site-permissions`), `Clear browser data…` and its confirmation, the sign-in window, Settings ▸ General ▸ Browser · **Code:** `src/main/browser.ts` (the lock, keys),
`local-pages.ts` (the private scheme), `page-questions.ts`, `site-permissions.ts`, `file-grants.ts`, `page-script.ts`, `page-comments.ts`, `page-windows.ts`, `visited-pages.ts`,
`browser-data.ts`; `src/shared/{page-questions,local-pages,visited-pages}.ts`; `src/renderer/modules/browser/` `PageQuestions.tsx`, `SitePermissionsDialog.tsx`,
`ClearBrowserData.tsx`, `AddressField.tsx` · **e2e:** `browser-tab.spec.ts`, `browser-page-questions.spec.ts`, `browser-file-edits.spec.ts`, `browser-sign-in-window.spec.ts`,
`browser-visited-pages.spec.ts`, `browser-local-pages.spec.ts` · **Contracts:** [ipc-app](../../contracts/ipc-app.md) "Browser" (the lock, local pages, the session, page questions, Pomade's
script, sign-in windows, visited pages, Clear browser data)

## What it does

A page is somebody else's code. It never reaches `window.pomade`, Node or Pomade's own files; it can use the camera, microphone, location and notifications only when the
Owner says so, per site; it can read or change a file on this Mac only when the Owner allows that file; and anything it asks for shows in its own tab, never over the rest
of Pomade. Everything is decided in main, not in the page or the renderer.

## The lock on every page

`will-attach-webview` (`src/main/browser.ts`) overrides whatever the tag asks for: no preload, Node off (also in frames and workers), context isolation, sandbox and web
security on, insecure content off, the session `persist:browser`. The tag attaches only for a web address, `view-source:` of one, `about:blank` or a page address that main issued.
Navigations and redirects to any other address are refused (`will-navigate`, `will-redirect`), and every new-window request is denied and becomes a browser
tab (`browser:open`), except a sign-in window, which has the same lock. Pomade's own window opens no window (`setWindowOpenHandler` denies), since one would carry its preload to
whatever it shows. A website's `file:` link goes nowhere (Chromium refuses it); in a local page the link becomes a link to that file and main judges it like any other. The page icon is fetched by main in the browser's session; Pomade's window loads nothing from a website.

## The private scheme and its key

A local html file is loaded from `local-page://<area>/<key>/<path>`, served by main on the browser's session only
([local-html-files](./local-html-files.md) "Reading rules"). The **key** is random per area and per run of Pomade; a request must carry the area's key, and — for everything but a navigation —
come from a frame of the same area (`onBeforeRequest`), so a website cannot load a local file even if it learned an address. A worker's requests, which Electron reports to nobody,
are held by the key alone. The scheme's address is known only to `PageView` and main: Pomade shows, stores and passes `file://` addresses, and `Save page as…` writes none of the private
ones ([downloads-and-saving](./downloads-and-saving.md)). The scheme is registered `standard` and `secure` with `fetch`, not `corsEnabled`, so a page of another origin cannot `fetch` from it. Each request of a
tab's page carries the tab's own mark header, which no page sees; by it the tab's Editor text is served to that page only.

## The session and what is stored

One session for all projects, `persist:browser` in `<userData>/Partitions/browser`: cookies, storage and sign-ins survive restarts and are shared by every project. Its user agent leaves out Electron's and
Pomade's tokens, so sites treat it as the Chrome it is. Beside it, in `<userData>`: `browser-permissions.json` (the answers to site permissions), `browser-visited.json` (visited pages), `browser-downloads/` (bytes
waiting for the Save window; emptied at launch). None of it is in a workspace or in git.

## Site permissions

Camera, microphone, location and notifications are asked **once per site** — a website's origin, a local page's file — and the answer (`allow` / `block`) is kept
(`src/main/site-permissions.ts`; `{ sites: { [site]: { [permission]: 'allow' | 'block' } } }`; a damaged file asks again). The question is a row between the bar and the
page — `<site> wants to use your camera.` / `…use your camera and microphone.` / `…know your location.` / `…show notifications.` with `Don’t allow` and `Allow` — and the page goes on
meanwhile. A frame inside a page asks as the page's site (not for notifications, which are refused to a frame of another site). After `Allow`, macOS is asked for the camera or
microphone for Pomade; when it refuses, the page is refused and a notice `macOS keeps the camera from Pomade` (once per run) says `Allow Pomade in System Settings > Privacy & Security, then try again.`
Writing to the clipboard is allowed; every other permission is refused without a question. An unanswered question — its page left or closed — is asked again next time.

`Site permissions…` (⋯ menu) opens `Permissions of <site>`: one row per permission (`Camera`, `Microphone`, `Location`, `Notifications`) with `Ask` / `Allow` / `Don’t allow`, and `Done`. Choosing `Ask` forgets the
answer. The note says a camera or microphone in use stops when the page is reloaded. The item is disabled where the page has no site (a blank tab).

## Page questions

Main holds each question (`browser:question`) until it is answered or its page goes (`browser:question-gone`: answered, the page left, the tab closed); the page's tab shows it and no other tab does. Only the page waits, never Pomade.
The bar and the right-click menu take the page elsewhere whatever it waits for.

- **Messages** (`alert`, `confirm`, `prompt`) are a dialog over the page titled `<site> says`, with `OK` / `Cancel` and an input for `prompt`. Electron's native alert is replaced and `prompt` is put back
  by Pomade's script. From a site's second message on, a checkbox `Show no more messages from this site` stops the rest, until the tab goes to another site. A page in a tab out of sight that sends messages in a loop holds nothing up.
- **Leaving.** A page that minds being left (`beforeunload`) gets a dialog `Leave <site>?` — `Changes you made may not be saved.` — with `Stay` and `Leave`, after a link, reload, Back or a form. The page stays while the question
  waits and on `Leave` main sets out again to where it was going; a form that was being sent cannot be repeated, so its text says `To send the form, choose Leave and press its button again.` Closing the tab asks the page first
  (`mayClose`): `Leave <site>?` with `Stay` and `Close tab`. A page nobody used, or that does not answer in a second, closes at once. The close guard shows the tab when the question comes.
- **File access.** A page gets a file handle (`showOpenFilePicker`, a file dropped on it) that reads and changes nothing until the Owner allows that file (`src/main/file-grants.ts`): `Let <site> read <name>?` with the path, `This file only,
  until the page goes elsewhere or its tab closes.` and `Don’t allow` / `Read and change` / `Read only` (`Don’t allow` / `Allow changes` when it asked to change). The answer covers that exact path; a no holds and does not take back an earlier yes. Folders are always
  refused. `showDirectoryPicker` and `showSaveFilePicker` are taken away (the save picker empties the chosen file before main hears of it): a site saves by a download, which has its own Save window. An `<input type=file>` gives the page a copy
  of the picked file with no question. The question travels as a `confirm()` with a random per-run prefix, so a page's own `confirm` cannot stand in for it.

Pomade's script runs before the page's own through the debugger's `Page` domain (`src/main/page-script.ts`): it puts `prompt()` back, reports an unanswered permission as not asked yet, asks for a refused file, and tells main where a page is
about to go. It decides nothing. Main keeps that connection open on every page; never detach it.

## The comment script

A local html file and a page of a site on this Mac also get the kit's comment script, in Pomade's isolated world ([page-comments](./page-comments.md)); no
other website does. The page is given ids and anchors of the comments, never their words. A page's own scripts can see that marks and outlines are drawn and
where, not what a comment says. What the script reports is the page's word and is checked and cleaned before it is used.

## Sign-in windows

A new-window request that needs its opener (`wantsOwnWindow`: `window.open` with window features, or a blank window, with no `noopener`) and follows a click or a key within 5 s gets a small window of its own over Pomade's
window, with `window.opener`, under the same lock and session (`src/main/page-windows.ts`). One click opens one window. It loads web addresses only (never a local page), its title is its address — all that tells the Owner where they type a password — and it closes
with the site, its opener, its tab and Pomade's window. It is a `BaseWindow`, not in `BrowserWindow.getAllWindows()`, so nothing sent to Pomade's windows reaches it. Its questions are native alerts (`prompt` gets no answer). `Cmd+W` closes it, `Cmd+R`
reloads it; only Edit, Hide, Minimize and Quit reach the application menu from it. An ordinary request, or one that gives its opener up, opens a browser tab.

## Visited pages

`src/main/visited-pages.ts` notes where each browser tab's page goes, in `browser-visited.json` (the last 2000 addresses: `url`, `title`, `at`, `count`), for the address field's list. Kept: web pages and local html files that answered, by the address Pomade shows — a local page by its `file://` address, never the private one; a user name and password and a fragment that names a place on the page
(any but a route, `#/…` or `#!/…`) are left out of it. Not kept: an address over 2048 characters, anything that is no web page or local html file, `view-source:`, `about:blank`, a page that failed or answered 400 and up, a sign-in window.
Loading the page a tab is
on again is no visit. Writes are synchronous and atomic, a second after a change and at quit. Visits are shared by all projects.

## Clear browser data

`Clear browser data…` (⋯ menu, and Settings ▸ General ▸ Browser ▸ `Browser data`) asks `Clear browser data?` — `You will be signed out of every website in Pomade’s browser, in all projects. Cookies, the data sites keep, visited pages and site permissions are
deleted. Open tabs stay open. This can’t be undone.` — with `Clear data` (`ClearBrowserData.tsx`). It deletes the session's cookies, site storage (local storage, IndexedDB, WebSQL, file systems, service workers, background fetch), caches and HTTP sign-ins, the visited
pages and the site permissions (`src/main/browser-data.ts`), and toasts `Browser data cleared`, or `Could not clear all browser data: …` when a part failed (the rest is deleted then). Not touched: open pages and their Back lists, saved tabs, downloads under way, and the zoom of sites. New browser data that lives
outside the session joins `clearBrowserData`.

## Invariants

- The page never reaches `window.pomade`, Node, a preload or Pomade's scheme; main forces the lock on every attach and sign-in windows have the same one.
- Nothing a page says becomes Pomade's words: titles and messages are shown as text, a window's title is its address, a quote's lines start with `> ` ([page-quotes](./page-quotes.md)).
- Permissions and file access are checked in main on every use; the page's script and the renderer decide nothing. Everything not named is refused.
- A question belongs to its page: it shows in that tab, goes with the page, and never blocks Pomade.
- Anything the browser keeps outside the session is cleared by `clearBrowserData`.

## Tests

`browser-tab.spec.ts` (sandbox, forced lock, a file never attaches), `browser-page-questions.spec.ts` (permissions, remembered answers across a restart, `Site permissions…`, messages, leave and close questions), `browser-file-edits.spec.ts` (file access),
`browser-sign-in-window.spec.ts` (window, lock, alerts, web addresses only, Cmd+W, one per click), `browser-visited-pages.spec.ts` (what is kept, `Clear browser data`, Settings), `browser-local-pages.spec.ts` (reading rules, a website reads no local file). Unit:
`src/main/{site-permissions,file-grants,page-script,local-pages,visited-pages}.unit.test.ts`, `src/shared/{page-questions,visited-pages,local-pages}.unit.test.ts`.

## Known limits

- **A site whose zoom was changed stays in Chromium's preferences after Clear browser data**: the zoom is Chromium's, kept per host, and the function leaves it.
- A page in a window of its own (sign-in) has native alerts only: no input for `prompt`, no Pomade dialog.
- Chromium shows no message from a frame of another site.
- A question of a tab out of sight waits in that tab until it shows.

Tickets: E-054, E-057, T-365, T-366, T-372, T-374, T-390.
