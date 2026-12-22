---
doc: docs/modules/browser/browser-tabs.md
audience: engineers, product
holds: the browser tab — the tab as what its page shows, the browser bar, the address field and the visited pages under it, navigation and load failures, the keys a page gets first, restore, zoom, find on page, developer tools, the right-click menu, page source; how it is built, invariants, tests, known limits
kind: reference
---

# Browser tabs — web pages in Pomade

**Module:** `browser` · **UI:** the browser bar (`browser-bar`), the address field (`browser-address`) and its list
of visited pages (`browser-suggestions`), the ⋯ menu (`browser-more-menu`), the page's right-click menu
(`page-menu`), the find panel (`find-panel`), `New browser tab` in the tab strip's + menu · **Code:**
`src/renderer/modules/browser/` — `PagePane.tsx` (the pane), `BrowserPane.tsx` (the tab: bar, page, dialogs),
`BrowserBar.tsx`, `AddressField.tsx`, `PageView.tsx` (the only code that touches the `<webview>` tag),
`page-menu.ts`, `usePageFind.ts`, `usePageComments.tsx` ([page-comments](./page-comments.md)), `open-browser.ts`, `web-links.ts`, `PageIcon.tsx`, `page-icons-store.ts`;
`src/shared/{browser,page-tab}.ts` (the pure rules); `src/main/browser.ts` (the lock, zoom, keys, the
page icon fetch), `src/main/index.ts` (the application menu items that act on a page) · **e2e:**
`browser-tab.spec.ts`, `browser-restore.spec.ts`, `browser-page-tools.spec.ts`, `browser-visited-pages.spec.ts`,
`web-links.spec.ts` · **Contracts:** [ipc-app](../../contracts/ipc-app.md) "Browser", [renderer](../../contracts/renderer.md)
"Browser page" and "Web links", [stores](../../contracts/stores.md) (`showInTab`, `restoredTabs`)

## What it does

A browser tab shows a web page, or a local html file ([local-html-files](./local-html-files.md)), inside Pomade, in a sandboxed
`<webview>` that runs in the browser's own session — sign-ins and cookies last across restarts and are shared by
every project ([security-and-permissions](./security-and-permissions.md)). A tab opens from
the + menu (`New browser tab`: blank, the address field focused), from a web link
(`openWebLink`, per the setting `Web links open in`), from an app's link (Host API `tabs.openLink`, per the same setting), from a page's own new-window request, and from `Open link in new tab`.
It opens right of the active tab, or right of the tab that asked.

## The tab is what its page shows

One tab id covers a local html file and the web. On a local file the tab is that file's `DocTab`, so every rule
of a document tab applies (path, scope mark, rename, move, preview). On the web it is a `BrowserTab`
(`url`, `iconUrl`, `title`). `tabShowing` (`src/shared/page-tab.ts`) turns one into the other and keeps the id,
project, color and attention mark; `tabs-store.showInTab` applies it as the page navigates, so a link from a
report to a website makes the tab the website's, and Back makes it the file's again. `PagePane` is the pane of both kinds,
so the page lives on through the change. Leaving a file that has unsaved edits keeps them as a `close`
draft first and toasts `The unsaved edits of <title> are kept in its History.`

- **Title** (`pageTitle`): the page's own, else its host, else `New tab`; a page's source is `Source: <address>`.
  A browser tab has no `Rename tab` in its right-click menu — its page titles it.
- **Icon:** the page's own, fetched by main in the browser's session (`browser.favicon`: PNG, ICO, GIF, JPEG, WebP or
  SVG, 256 KB at most), else a globe. It is kept until another is named or the site changes; a page that cannot
  load shows none. A local file's tab has its file icon.
- **Close** is guarded: the page is asked whether it minds (`useClosePage`, [page questions](./security-and-permissions.md)).
  A file's tab has its Editor's guard.
- **Preview:** working in the page (focus moving into it) makes a preview tab a real one; a page that moved to another file
  or to the web is no preview any more.
- **Reopen closed tab** brings a browser tab back on its page.

## The bar

One row at the Editor header's height (`BrowserBar.tsx`): `Back`, `Forward`, `Reload` (`Reload (Cmd+R)`; `Stop loading`
while the page loads), the address field in all the free space, then `Comment mode` (▣) and `Comments` with the number of open ones (on a page that takes
comments, [page-comments](./page-comments.md)), `Rendered` (a local html file only), `Open in default
browser`, `Developer tools`, `More` (⋯) and `Close tab`. `Open in default browser` opens the page in the application
registered for web addresses; for a local file it asks main (`browser.openFileOutside`) because the application for html
files is not the one meant. In a pane 600 px wide or less `Comment mode` is its sign ▣ alone, and at 440 px or less the
bar's spacing is tighter, so the address field keeps its room. The ⋯ menu holds, in order: `Find on page` (Cmd+F), `Zoom in`, `Zoom out`, `Reset zoom (N%)`,
`Copy address` (toasts `Copied address`), `Save page as…` ([downloads-and-saving](./downloads-and-saving.md)),
`Site permissions…` and `Clear browser data…` ([security-and-permissions](./security-and-permissions.md)). Items that need a page
are disabled on a blank tab; `Save page as…` also on a failed load and a source (`canSave`).

Only the address field takes keyboard focus. A button leaves it where it is, and a press outside the page takes it
from the page, so the pane gives it back when nothing else took it (`settleFocus`, after the bar is pressed or a
menu or dialog closes).

## The address field

`parseAddress` (`src/shared/browser.ts`) turns the typed text into what to load:

| Typed | Opens |
|---|---|
| a `file://` link, an absolute path, a path from the home folder (`~/…`) | the file: an html file as its page, any other file in its usual tab (`routeProbe`); an html file that is not there loads anyway and says `Can't find <name>` with `Retry` |
| `localhost`, `127.x.x.x`, `[::1]`, any `host:port`, with an optional path | the address over `http://` |
| an `http` or `https` address | as typed |
| `view-source:` and a web address | that page's source |
| `about:blank` | the blank page |
| another scheme (`mailto:`, `javascript:`, …) | nothing; toasts `The browser opens web addresses and files, not <scheme>: addresses.` |
| words with a space | a Google search (`SEARCH_URL`) |
| a dotted name ending in letters or punycode, or an IPv4 address written in full | the address over `https://` |
| anything else | a Google search |

Text with a `/` that is not an address is first tried as a relative path to an html file or another file: from the project's folder,
then from the workspace (`submit` in `BrowserPane.tsx`); a miss is searched. The field shows the page's address
(the `file://` one for a local page, never the private one), the typed text while it has focus, and `Search or
enter an address` when blank. The first click selects the whole address, the next places the caret.

**Visited pages.** While typing, `browser.suggestPages` lists up to 8 visited pages under the field, over the page
(`role=listbox`, `Visited pages`): addresses that start with the text first, then pages where every word starts a word, then the
rest; among equals the more and more recently visited. Up / Down pick (past either end is the typed text), Enter
opens the pick or else the text, Esc closes the list; Esc again restores the page's address, and once more hands the
keyboard to the page. Down with no list asks again. What is kept and for how long is in
[security-and-permissions](./security-and-permissions.md) "Visited pages".

## Navigation

- A link opens in the same tab; `Back` / `Forward` walk the page's history. Both are disabled with no step to take.
- A page's new-window request (`target=_blank`, `window.open`, Cmd+click) opens a browser tab right of the page's tab, in front, or
  behind it for a Cmd+click (`disposition` `background-tab`). A request that needs its opener — a sign-in — gets a
  window of its own ([security-and-permissions](./security-and-permissions.md) "Sign-in windows").
- A page that cannot load shows `<headline>`, a hint and `Retry` instead of Chromium's error page (`loadFailure`): `Nothing is running at <host>`,
  `Can't find <host>`, `No internet connection`, `<host> took too long to answer`, `<host> closed the connection`,
  `<host>'s certificate can't be trusted`, `That address isn't valid`, `Pomade's browser can't open this address`, and `Couldn't
  load <host>` for the rest. A load cut short (a new navigation, `Stop loading`) says nothing. A page whose process ended says
  `This page stopped working`; `Retry` loads it again.
- A link loads its page once, also a link to a file that is not there.
- A blank tab shows `Type an address, search words or a file path.`

## Keys: what a page gets first

A focused page gets its keys itself, so Pomade's chords are taken before it, in the guest's `before-input-event`
(`src/main/browser.ts`, `pageKeyAction` in `src/shared/browser.ts`). Taken from the page: `Cmd+L` (focus the address
field), `Cmd+T` / `Cmd+W` / `Cmd+Shift+T` (the menu items run, as in any browser), `Cmd+Shift+B`, `Cmd+Shift+G`,
`Cmd+Shift+H`, the apps' live shortcuts, `Cmd+S` on a local page (saves the file, [local-html-files](./local-html-files.md)) and `Cmd+Shift+M` on a page that takes
comments ([page-comments](./page-comments.md)).
Every other menu accelerator (`Cmd+B`, `Cmd+F`, `Cmd+R`, `Opt+Cmd+I`, `Cmd+0`, `Cmd+=`, `Cmd+-`) reaches the menu only
once the page left it unhandled, so a site's own use of a key works. The window reports which page's tab has
keyboard focus (`browser.pageFocus`: in the page or its bar), and the menu's Reload, zoom and Toggle Developer Tools act on that page,
else the zoom acts on the [picture](../editor/pictures.md) that has the keyboard (`pictures.takeZoom`), else on Pomade's window. The menu's Reload is the tab's own (`browser:page-reload`): it does what the bar's `Reload` does,
which for a local file also reads its text again ([local-html-files](./local-html-files.md) "Changes on disk"). A new window-level chord joins `PAGE_FORWARDED_CHORDS`.

The visible browser tab takes the keyboard: its page, or the address field of a blank tab. A local file's tab takes it as its
Editor does, only when asked (the `Rendered` / `Raw` button, an app's open).

## Restore

A tab restored from saved state loads its page when it is first on screen (its project and the tab both active), since each
page is a process of about 100 MB; until then it keeps its title and its icon (`iconUrl`). A tab opened in this run loads
at once, behind the active one too. What is saved is the tab (`url` or the file and `pageSuffix`), not the page's Back list. A closed
waiting tab comes back with Reopen closed tab on its page.

## Zoom

`Cmd+=` / `Cmd+Plus`, `Cmd+-` and `Cmd+0` (`Zoom In`, `Zoom Out`, `Actual Size` in the View menu), and the three ⋯ items, step through
Chrome's levels (25%–500%, `nextZoom`) on the focused page; with none focused they zoom Pomade's window (`zoomWindow`). A page's zoom is
Chromium's, kept per host in the browser's session: every tab of a site shares it and it survives a restart. The local pages of one area are one
site. Electron hands a window's zoom to every page in it, so `zoomWindow` puts each page's own back; a site with no zoom of its
own opens at the window's. The ⋯ menu reads the zoom when it opens and after each step; its zoom items keep it open.

## Find on page

`Find on page` (⋯ menu, or Cmd+F — the menu's `Find in Document…` answers in a tab that shows a page, the Editor in any other
document tab) opens `FindPanel` over the page, the Editor's panel. Chromium finds, highlights and scrolls
(`webview.findInPage`); the panel shows `N of M` or `No results`, `Aa` (Match case), previous / next, close. Text selected on
the page becomes the query. Enter / Shift+Enter step, Esc closes and keeps the current match selected. It goes on finding in
what the page shows next while open, and looks again when a page finishes loading with no match so far.

## Developer tools

`Developer tools` (bar) and `Opt+Cmd+I` toggle them for the focused page; `Inspect` in the right-click menu opens them on the element
under the pointer. Chromium cannot dock them in a `<webview>`, so they open in a window of their own that main closes with the page.
`Cmd+W` in that window closes the tools, not a Pomade tab.

## Right-click menu

`pageMenuItems` (`page-menu.ts`) builds it in groups from a `PageSpot` PageView reports (selection, field, link, image — each already
limited to what this page may lead to): in a field `Cut` / `Copy` / `Paste`, else `Copy` over a selection; `Comment` over a selection on a page
that takes comments ([page-comments](./page-comments.md)); `Copy for agent` and
`New agent chat ▸` ([page-quotes](./page-quotes.md)); on a link `Open link in new tab` (behind the page) and `Copy link address` (toasts
`Copied link address`); on an image `Save image…` ([downloads-and-saving](./downloads-and-saving.md)); then `View page source` (a web page, or a
local file) and `Inspect`. A page with its own context menu keeps it. The menu opens once `browser.spot` has answered, 300 ms at most.

## Page source

A website's source opens in a browser tab on `view-source:<address>` beside the page (`pageSourceAddress`): Chromium's read-only view, where
no text runs and `executeJavaScript` never answers. Only Pomade loads one (`isLoadableUrl`); a page never leads there (`isBrowsableUrl`). The tab
is titled `Source: <host/path>`. A local html file's source is its `Raw` view.

## Invariants

- `PageView.tsx` is the only code that touches `<webview>`; a caller gives and gets `file://` addresses for local pages, never `local-page://` ones.
- The page is mounted once and only hidden, never moved or mounted again: tab switches, project switches, reorders, cross-project moves and Rendered ⇄ Raw
  never reload it. The panes' DOM order is by tab id for the same reason ([pane-host](../tabs/pane-host.md)).
- Every page runs under the lock of main (`will-attach-webview`); nothing in Pomade's window loads anything from a website.
- Every web link — clicked in Pomade's views (`openWebLink`) or opened by an app (`tabs.openLink`, `delegated-calls.ts`) — goes through
  `web-links.ts`'s `linkPlace` and `openLinkAt`, never `app.openExternal` directly.
- A browser tab's `url` and `title` follow the page (`showInTab`, `updateTab`); a tab never shows another site's title or icon for a new host while its page loads.

## Tests

`browser-tab.spec.ts` (open, lock, links, Back / Forward, new windows, keys over a page that keeps every key, Reload, ⋯, Stop, Retry, restart),
`browser-restore.spec.ts` (loads when first shown, moved and reopened waiting tabs), `browser-page-tools.spec.ts` (find, zoom, the right-click menu, source,
developer tools), `browser-visited-pages.spec.ts` (the address list), `web-links.spec.ts` (the places a web link opens). Unit: `src/shared/browser.unit.test.ts`
(`parseAddress`, `pageKeyAction`, `loadFailure`, zoom steps), `src/shared/page-tab.unit.test.ts`, `src/renderer/modules/browser/page-menu.unit.test.ts`.

## Known limits

- **Every page is its own process** (about 100 MB), and a page in a hidden tab keeps running — playing sound, polling, holding a connection — because
  hidden panes are never unmounted. Only a restored tab waits for its first showing.
- A tab restored after a quit has no Back list.
- A page's developer tools open in a separate window.
- A saved site zoom is Chromium's preference, not part of Clear browser data ([security-and-permissions](./security-and-permissions.md)).

Tickets: E-054, E-055, E-057, T-365, T-369, T-370, T-374, T-377.
