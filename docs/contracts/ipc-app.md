---
doc: docs/contracts/ipc-app.md
audience: engineers
holds: how the IPC boundary is typed and wired (CH, EV, PomadeApi, preload helpers, defineHandler) and the app/env/browser namespaces — version, OS hand-offs, settings, clipboard, spellcheck, menu accelerators, wake, flush and quit
kind: reference
---

# IPC boundary and the `app` / `env` / `browser` namespaces

## The typed boundary

The renderer reaches main only through `window.pomade` (contextIsolation; the renderer never
imports from `src/main/`). Three things in `src/shared/ipc-api.ts` define it:

- **`CH`** — invoke channel names, `namespace.method` (`'fs.read'`). Renderer → main, request/response.
- **`EV`** — event channel names, `namespace:event` (`'pty:data'`). Main → renderer, fire-and-forget.
- **`PomadeApi`** — the typed surface on `window.pomade`, the single source of truth for every
  channel's signature. **`ChannelMap`** flattens it to `{ 'namespace.method': signature }`, keyed by
  the exact strings `CH` holds.

Both ends derive their types from `PomadeApi`, so a handler whose parameters or return disagree is a
compile error:

- **Preload** (`src/preload/index.ts`): `invoke(channel)` — a bound `ipcRenderer.invoke` typed as
  that channel's method; `makeEvent(event)` — a broadcast subscription, returns unsubscribe;
  `makeTermEvent(event, project)` — a per-terminal subscription for `pty.on*(termId, cb)`, where
  `project(payload)` maps the wire payload to the callback args. Every event channel has **one**
  `ipcRenderer.on` listener, registered at api construction: a broadcast channel dispatches over a
  set of callbacks, a per-terminal channel over a `Map<termId, Set<cb>>`. An emit reaches exactly
  the callbacks subscribed when it starts (of its `termId`, for a per-terminal event), an
  unsubscribe removes exactly its own callback, and N subscribers — one `onWake` per mounted
  terminal pane, say — add no listeners, so `ipcRenderer` keeps its default limit of 10 and never
  warns for many owners.
- **Main** (`src/main/ipc.ts`): `defineHandler(ipcMain, channel, handler)` registers an
  `ipcMain.handle` whose args after `event` are the channel's parameter tuple and whose return is
  the channel's type (a value or a promise of it). Every invoke handler uses it.
- Exceptions: `app.flushAck` is an `ipcRenderer.send` on `CH.app.flushed` (main listens with
  `ipcMain.on`); `env` holds values, not channels. `CH.app.themeNow` is the one `sendSync`: the preload
  asks it once for `env.look`, before the page is parsed.

**Errors.** A handler throws; the renderer gets a rejected promise. A result the caller must branch
on is data, not an error (`fs.write` → `WriteFileResult`, `apps.call` → `AppCallResult`).

**Namespaces and where they are specified:**

| Namespace | Contract |
|---|---|
| `workspace`, `state`, `workspaceUi`, `fs` | [ipc-workspace-and-files](./ipc-workspace-and-files.md) |
| `recovery`, `localHistory` | [documents](./documents.md) |
| `pty`, `agents`, `attached` | [ipc-terminal](./ipc-terminal.md) |
| `git` | [git-state-and-history](./git-state-and-history.md), [git-operations](./git-operations.md) |
| `apps` | [host-api-frames](./host-api-frames.md), [host-api-socket](./host-api-socket.md) |
| `events`, `notices` | [events-and-notices](./events-and-notices.md) |
| `commands` | [host-api-socket](./host-api-socket.md) |
| `app`, `env`, `browser` | this page |
| `perf` | [perf-log](./perf-log.md) |
| `agentPages` | [agent-pages](./agent-pages.md) |

## `app` — invoke channels

```ts
version(): Promise<string>
openPath(rel: string): Promise<void>
showItemInFolder(abs: string): Promise<void>
openExternal(url: string): Promise<void>
getSettings(): Promise<AppSettings>
setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
clipboardRead(): Promise<string>
clipboardWrite(text: string): Promise<void>
clipboardMayHoldAssets(): Promise<boolean>
nativePaste(): Promise<void>
clipboardWriteFiles(paths: string[]): Promise<void>
copiedFiles(text: string): string[] | null   // in the preload, no IPC
forgetCopiedFiles(): void              // in the preload, no IPC
pathForFile(file: File): string        // in the preload, no IPC
replaceMisspelling(suggestion: string): Promise<void>
addToDictionary(word: string): Promise<void>
confirmQuit(): Promise<void>
windowVisible(): Promise<boolean>
windowFocused(): Promise<boolean>
flushAck(): void                       // send on 'app.flushed'
```

- `version` — Pomade's own version from `<root>/package.json` (two levels above the main bundle;
  holds in dev, e2e and `app.asar`), cached; also the Host API's `pomadeVersion`. Beside it,
  `pomadeStartId()` — the Host API's `startId`, one `randomUUID()` per main process.
- `openPath(rel)` — opens a workspace-relative item with the OS (`shell.openPath`).
  `showItemInFolder(abs)` — reveals an **absolute** path in Finder (in- or outside the workspace).
  `openExternal(url)` — the default browser, **http/https only** (anything else is ignored: terminal
  output is untrusted text). A clicked link, or an app's `tabs.openLink`, never calls it directly: `web-links.ts`
  ([renderer](./renderer.md) "Web links") decides where the link opens. Under `NODE_ENV=test` these three record to main globals instead of
  acting — see [test-hooks](./test-hooks.md).
- `getSettings` / `setSettings` — the active workspace's `.pomade/settings.json` (preferences) and
  `.pomade/state/view.json` (view state), read fresh on every call; `setSettings` merge-patches,
  writes only the file(s) its patch touches and returns the merged settings (`mergeAppSettings`,
  [types](./types.md) §"App settings"). Calls are serialized in main. With no workspace: the
  defaults, and `setSettings` writes nothing. Main changes them by itself in one case, a theme that takes
  its turn (below); `app:settings-changed` then tells the window to read them again.
- **Themes take turns** (`main/theme-rotation.ts`; when and which: `shared/theme-rotation.ts#turnNow`, pure). Main
  owns the clock: it reads, decides and saves in one step of the settings queue (`configStore.updateAppSettings`),
  and at start the next theme is saved before the window is made. It looks at start, on a workspace switch, when
  the window gets the focus, and while it has the focus once a minute and when the Mac wakes or is unlocked. A turn
  starts on a local calendar day (`since`) and ends one, seven or fourteen days or a calendar month later, at 04:00
  local time. However late that is noticed, one theme comes and has a whole turn from that day. Picking a theme
  (`setTheme`) and Apply start a turn too. A `since` that is no day, or lies past tomorrow (the clock was ahead),
  becomes today and the theme stays.
- `clipboardRead` / `clipboardWrite` — Electron's main-process clipboard (no renderer permission
  prompt). `clipboardWrite` resolves after the OS write lands. Under `NODE_ENV=test` the clipboard is
  a per-process in-memory string.
- `clipboardMayHoldAssets` / `nativePaste` — the editor menu's Paste into a markdown document (E-060). When
  the clipboard has a file or a picture on it, the menu has main send a real paste (`webContents.paste`), and
  the paste event decides between files and text, as for Cmd+V. Under `NODE_ENV=test` the first says whether
  `__pomadeCopiedPicture` is set, the second only counts ([test-hooks](./test-hooks.md)).
- `clipboardWriteFiles(paths)` / `copiedFiles(text)` — Copy in the file tree (E-060). The system clipboard gets the
  files' absolute paths as plain text, one to a line, which is what every other field, a terminal and another app
  paste. The preload remembers the files with that text, and `copiedFiles(text)` answers them when the pasted text
  is that text, so a markdown document adds the files. A later copy in another app replaces the text; a later
  copy in Pomade (`clipboardWrite`, Cmd+C on selected text, through `forgetCopiedFiles`) makes the preload forget the files, so the latest copy
  always wins. The tree's Cut writes nothing.
- `pathForFile(file)` — where a pasted or dropped file is on disk (`webUtils.getPathForFile`); `''` for one
  that is on none, such as a screenshot.
- `replaceMisspelling(suggestion)` — `webContents.replaceMisspelling`: replaces the word under the
  last right-click (Chromium keeps undo and marker bookkeeping). `addToDictionary(word)` —
  `session.addWordToSpellCheckerDictionary`.
- `windowVisible()` — whether the window can be seen: not minimized, not wholly hidden (`main/window-visible.ts`,
  from the window's `minimize` / `restore` and `hide` / `show`, which macOS's occlusion raises too; an unobtrusive
  test window follows only the first two). Every change comes as `app:window-visible`.
- `windowFocused()` — whether the window has the focus (`main/window-focused.ts`, from the window's `focus` /
  `blur`). Every change comes as `app:window-focused`.
- `confirmQuit()` — the renderer's way to open main's quit gate; main then calls `app.quit()`. (The
  workspace lock's Quit and a stop signal open it in main.)

## `app` — events (main → renderer)

| Event | Payload | Subscription | Raised by |
|---|---|---|---|
| `app:flush` | — | `onFlush(cb)` | `before-quit` (after the quit is confirmed) |
| `app:confirm-quit` | `QuitRequest { liveTerms, liveTermIds, reported }` | `onConfirmQuit(cb)` | every quit attempt |
| `app:window-visible` | `boolean` | `onWindowVisible(cb)` | the window became visible, or hidden |
| `app:window-focused` | `boolean` | `onWindowFocused(cb)` | the window got the focus, or lost it |
| `app:wake` | — | `onWake(cb)` | `powerMonitor` `resume` and `unlock-screen` |
| `app:settings-changed` | — | `onSettingsChanged(cb)` | main changed the app settings by itself: a theme took its turn |
| `app:spell-context` | `{ misspelledWord, suggestions }` (≤ 5) | `onSpellContext(cb)` | every right-click (`webContents` `context-menu`); empty word = none |
| `app:open-settings` | — | `onOpenSettings(cb)` | menu `menu-settings`, Cmd+, |
| `app:change-workspace` | — | `onChangeWorkspace(cb)` | menu `menu-change-workspace` |
| `tabs:close-active` | — | `onCloseActiveTab(cb)` | menu `menu-close-tab`, Cmd+W |
| `tabs:new-terminal` | — | `onNewTerminalTab(cb)` | menu `menu-new-terminal-tab`, Cmd+T |
| `tabs:reopen-closed` | — | `onReopenClosedTab(cb)` | menu `menu-reopen-closed-tab`, Cmd+Shift+T |
| `editor:find` | — | `onEditorFind(cb)` | menu `menu-editor-find`, Cmd+F |
| `layout:toggle-projects-panel` | — | `onToggleProjectsPanel(cb)` | menu `menu-toggle-projects-panel`, Cmd+B |
| `layout:toggle-filetree` | — | `onToggleFileTree(cb)` | menu `menu-toggle-filetree`; the chord Cmd+Shift+B is taken in `before-input-event` on the physical `KeyB` (`window-shortcuts.ts`), so it holds under any keyboard layout and whatever has focus |

View ▸ Reload (`menu-reload`, Cmd+R), Toggle Developer Tools (`menu-toggle-devtools`, Cmd+Alt+I) and the zoom
items (`menu-zoom-in`, Cmd+Plus or Cmd+=; `menu-zoom-out`, Cmd+-; `menu-zoom-reset`, Cmd+0) are handled in main:
they act on the page of the browser tab that has keyboard focus (`browser.pageFocus`), else on the picture that
has it (`pictures.takeZoom`), else on Pomade's window.
Cmd+W in a page's developer tools closes the tools, not a tab.

View ▸ Capture Performance Profile (`menu-capture-profile`, no accelerator) is handled in main and
reports through `perf:profile` ([perf-log](./perf-log.md)).

Menu accelerators are matched before the page sees the keystroke, so they never reach a focused
terminal. A menu item sends to the window it was invoked on, else the focused or first window; no
window = no-op. `menu-close-window` (Cmd+Shift+W) is the role `close`. The renderer decides what an
accelerator acts on (Cmd+W closes the active tab through its close guard; Cmd+F acts only when the
active tab is a doc or browser pane; Cmd+T opens a terminal right of the active tab).

## Browser

A browser tab's page is a `<webview>` guest that only `modules/browser/PageView.tsx` creates
([renderer](./renderer.md) "Browser page"). `src/main/browser.ts` holds main's half.

```ts
favicon(url: string): Promise<string | null>
localPage(path: string): Promise<string>
openFileOutside(address: string): Promise<void>
pageFocus(webContentsId: number | null): Promise<void>
windowZoom(): number
editorText(webContentsId: number, path: string, held: EditorText | null): Promise<boolean>
refresh(webContentsId: number): Promise<boolean>
historyAddress(webContentsId: number, step: -1 | 1): Promise<string | null>
spot(webContentsId: number): Promise<PageSpotRead | null>
comments(webContentsId: number, message: HostMessage): Promise<void>
shootArea(webContentsId: number): Promise<string | null>
answer(id: number, answer: PageAnswer): Promise<void>
mayClose(webContentsId: number): Promise<boolean>
sitePermissions(webContentsId: number): Promise<SitePermissions | null>
setSitePermission(key: string, permission: SitePermission, answer: SiteAnswer | null): Promise<SiteAnswers>
savePage(webContentsId: number): Promise<void>
suggestPages(text: string): Promise<VisitedPage[]>
clearData(): Promise<void>
```

- `favicon` — the page icon at `url`, fetched in the browser's session, as a data URL; null when it is not
  an image, over 256 KB or unreachable. Pomade's window itself never loads anything from a website.
- `localPage` — the page address of the local html file at `path` (absolute): what PageView loads. Main
  settles the page's reading rights here, on the real path.
- `openFileOutside` — opens the local html file at this `file://` address in the Mac's default browser (the
  application registered for `https:`, not the one for html files). Rejects anything but an existing html
  file. Under `NODE_ENV=test` it records the address like `app.openExternal`. A web address goes through
  `app.openExternal`.
- `pageFocus` — the page whose browser tab has keyboard focus (in the page or its browser bar), null when
  none has.
- `windowZoom` — the zoom factor of Pomade's own window, read in the preload with no call to main. A page's
  `context-menu` event gives its place in the window in unzoomed pixels.
- `editorText` — the Editor's text of the page's file at `path` (absolute), `EditorText { text, unsaved }`: the
  unsaved edits as Save would write them, or (`unsaved: false`) the text from before another writer's change;
  null = the disk holds the Editor's text. Main serves it to that page in place of the file. Answers whether the page shows other content and should
  load again.
- `refresh` — loads the page again for Pomade's own reasons; false, and nothing done, while the page is on its
  way to an address (a reload would cancel it). PageView asks again when it has arrived.
- `historyAddress` — the address one step Back (-1) or Forward (1), a page address for a local file; null when
  there is none.
- `spot` — what the page's last right-click points at, for a page quote: the text selected before the press, the
  block of text under the pointer, and the nearest heading above each. Null when that is not known (no script
  answered, a frame of another site); never answers in a `view-source:` page. `src/main/page-quote.ts` runs its
  script in Pomade's isolated world once the page has loaded completely. The text is the page's: untrusted.
- `comments` — hands the kit's comment script in the page a message (`HostMessage`, `pomade-kit/page-comments`: the
  marks to draw, a mark to scroll to, comment mode on or off). It gets ids and anchors, never a comment's words. Nothing happens in a page
  that takes no comments or has not loaded; the script's `ready` asks for the marks and the mode.
- `shootArea` — a picture of the area drawn last in the page, as the page shows it now, without marks and outlines. Main
  keeps it and answers with its id ([documents](./documents.md) "Comments"); null when it cannot be taken: the area is out of
  sight, the page went on to another document, or script or capture took over 3 s.
- `answer` — the Owner's answer to a page's question (`PageAnswer { ok, text?, mute?, access? }`); one that is
  gone is ignored.
- `mayClose` — whether the page's tab may close. Main has the page run its `beforeunload` without leaving and,
  when it minds, asks the Owner (a `leave` question with `closing`). True at once for a page nobody used or one
  that already waits for an answer, and after a second for one that does not respond.
- `sitePermissions` / `setSitePermission` — the remembered answers of the site the page shows (null when it
  shows none), and changing one by the site's `key`; `null` = the site asks again.
- `savePage` — `Save page as…`: the standard Save window (the page's title made safe, `.html`, in the Downloads
  folder), then the page saved as a complete html — the file and a folder `<name>_files` beside it — and a notice
  `Saved <name>.html` with Reveal in Finder. Resolves when it is over, Cancel included; a failure is a notice
  (`Could not save …`) and leaves nothing at the destination. Rejects when the page shows nothing to save (not a web
  page or a local one). A web page is saved by Chromium (`webContents.savePage`, `HTMLComplete`), so stylesheets keep
  the links to their own images and fonts as written. A local page cannot be (Chromium saves no private scheme): it is
  assembled from what it shows, every file it names read under the reading rules, and the file holds no address of
  the private scheme (a link to a local file becomes its `file://` address). The file and the folder are written
  into `<userData>/browser-downloads/<id>/` and moved into place whole; a file there is replaced with its folder,
  a folder of that name with no file beside it is never replaced (the page takes the next numbered name).
- `suggestPages` — the visited pages that fit the text typed so far, best first, 8 at most
  (`VisitedPage { url, title }`; `url` is a web or a `file://` address, `title` is '' when the page has none).
- `clearData` — Clear browser data (below). Rejects when a part of it failed; the rest is deleted then.

| Event | Payload | Subscription | Raised by |
|---|---|---|---|
| `browser:question` | `PageQuestion { id, webContentsId, site, ask }` | `onQuestion(cb)` | a page in a tab asks the Owner something |
| `browser:question-gone` | the question's id | `onQuestionGone(cb)` | it was answered, or its page left or closed |
| `browser:page-key` | `BrowserPageKey { webContentsId, action: 'address' \| 'forward', key, code, meta, ctrl, alt, shift }` | `onPageKey(cb)` | a chord main took from a focused page |
| `browser:open` | `BrowserOpenRequest { webContentsId, url, background }` | `onOpen(cb)` | a page's new-window request (`target=_blank`, `window.open`), or a local page's link to a file that is no page. `url` is a web address or a `file://` one; the window opens it right of the page's tab |
| `browser:page-changed` | `PageChanged { webContentsId, change: 'page' \| 'files' \| 'stale' }` | `onPageChanged(cb)` | a file the local page was made from has other content on disk |
| `browser:page-comments` | `PageCommentsSaid { webContentsId, messages: PageMessage[] }` | `onPageComments(cb)` | the comment script: ready, a selection and its place, marks found or lost, a click on a mark, comment mode on or off, a block or an area picked and its place. Addresses are the ones Pomade shows; the words are the page's: untrusted |
| `browser:page-reload` | the page's web contents id | `onPageReload(cb)` | the application menu's Reload with that page in focus; the tab reloads it as its bar's Reload does |

- **The lock** (`will-attach-webview`). Whatever the tag asks for: no preload, Node off, context isolation,
  sandbox and web security on, session `BROWSER_PARTITION`; an address that is not `http(s)`,
  `view-source:` of one, `about:blank` or an issued page address does not attach. Navigations and redirects to any other address are refused, and every
  new window is denied (it becomes `browser:open`), except a sign-in window (below). Pomade's own window opens no window either.
- **Local pages** (`src/main/local-pages.ts`; addresses in `src/shared/local-pages.ts`). An html file has two
  addresses: `file://…` is shown, stored and passed around; `local-page://<area>/<key>/<path>` is what the
  page loads, known only to PageView and main. The scheme is served on the browser's session only.
  - *Rights* come from the page's real path. A page in the workspace reads any file in it; a page outside
    reads its own folder and the folders below; hidden files and folders are refused, except the folder of a
    page that itself lies in a hidden folder — and what is hidden inside that folder stays refused. A
    requested path is checked after links are resolved, and one that is missing is told from one that is
    refused only where the page may read.
  - *Areas.* Pages with the same rights share an area, one web origin; any others are strangers to each other.
    Each area has a random key per run. A request needs the area's key and a frame of the same area asking
    (`onBeforeRequest` on `local-page:` addresses, the session's one listener); a worker's requests are not
    reported there and are held by the key alone. Only GET and HEAD.
  - *Navigation.* Only a page of the same area leads to a local file, never a website or a redirect. A
    link to a page with other rights loads under that page's own address; `file:` links in a local
    page are followed the same way; a link to a file that is no page becomes `browser:open`.
  - *The Editor's text.* Each request of a tab's page carries the tab's mark, a random header main sets
    (`onBeforeSendHeaders`, the session's one listener) and no page sees. The text given with `editorText` is served
    after the reading rules, for that one file and to that tab's page only. While it has unsaved edits, a navigation
    that leaves the file is refused and becomes `browser:open`; from a page nobody has used since it loaded it is
    only refused.
  - *Changes on disk* (`src/main/page-files.ts`). Every file served to the page is watched
    (`src/main/file-watch.ts`, one watch per folder, 256 folders at most) and known by its content, or by
    size and time over 4 MB (64 MB for html). After 200 ms of quiet (1 s at most) a file with other content
    raises `browser:page-changed`, once for each content: `page` for the page's own file (the Editor then
    compares the disk with its text), `files` for one it loaded that another writer changed (the notice shows),
    `stale` for one that Pomade itself saved (`notePomadeWrite`, from `fs.write` and `fs.writeOutside`) and for
    an Editor's text that came while the page was being read (the page loads again). The same content and a
    file that is gone raise nothing. The watches go when the page moves on or its tab closes. A file that a
    worker loads is not seen.
- **The session** — `persist:browser`, in `<userData>/Partitions/browser`, one for all projects. Its user
  agent leaves out Electron's and Pomade's tokens.
- **Page questions** (`src/main/page-questions.ts`; types and words in `src/shared/page-questions.ts`). `ask` is
  one of `permission`, `file`, `dialog` (`alert`, `confirm`, `prompt`) and `leave`. Main holds each question
  until it is answered or its page goes; the page's tab shows it. Only the page waits, never Pomade.
  - *Permissions* (`src/main/site-permissions.ts`). Camera, microphone, location and notifications are asked once
    per site: a website's origin, a local page's file. A frame inside a page asks as the page's site (not for
    notifications, which are refused to a frame of another site). Answers live in
    `<userData>/browser-permissions.json` (`{ sites: { [site]: { [permission]: 'allow' | 'block' } } }`);
    `siteAnswers().clear()` forgets all. Writing to the clipboard is allowed; every other permission is refused
    unasked. After Allow, macOS is asked for the camera or microphone; when it refuses, the page is refused and
    a notice says where to change that.
  - *Files* (`src/main/file-grants.ts`). A file handle (`showOpenFilePicker`, a dropped file) reads and changes
    nothing until the Owner allows that file; the answer covers that exact path and holds until the page goes to
    another address or closes. Folders are always refused. `showDirectoryPicker` and `showSaveFilePicker` are
    taken away (the save picker empties the chosen file before main hears of it): a site saves by a download.
    An `<input type=file>` gives the page the picked file and passes no question.
  - *Messages.* From a site's second message on the question offers to stop the rest (`again`, `mute`), until the
    tab goes to another site. Chromium shows none from a frame of another site. The bar and the menu take the page elsewhere whatever it waits for.
  - *Leaving.* `will-prevent-unload` must be answered at once, so the page stays, and on Leave main sets out again
    to where it was going. A sent form cannot be repeated (`form`): its button is pressed again.
- **Pomade's script in pages** (`src/main/page-script.ts`) runs before a page's own, added through
  `webContents.debugger` (its `Page` domain). Main keeps that connection open on every page: use it, never detach
  it. The script puts `prompt()` back, reports an unanswered permission as not asked yet, and asks for a refused
  file. It decides nothing.
- **Comments on a page** (`src/main/page-comments.ts`). `commentedPage(address)` (`src/shared/page-comments.ts`) is the
  one place that says which pages take comments, by the address the page is on now: a local html file, and http(s) on
  `localhost`, `*.localhost`, `127.0.0.1` and `[::1]`, any port. It answers with the `ReviewSubject`: the file's path, or
  the address without query, hash, user name and password. Only in such a page main runs the kit's script, in Pomade's
  isolated world, once per document and after it has loaded. Electron holds a script back until a loading page
  is done and then runs it in whatever document is there, so main waits itself and checks the document and its
  address right before each call. Everything the script says passes `readPageMessages`.
  A picture (`shootArea`) goes `outlines` off, the script's answer with the place, `capturePage`, `pictureBox`, and always
  `outlines` on again. The answer comes through the loop that reads the messages, which never waits for a picture;
  the document is checked before and after the capture. `outlines` messages stay in main.
- **Sign-in windows** (`src/main/page-windows.ts`). A new-window request that needs its opener (`wantsOwnWindow`:
  `window.open` with window features, or a blank window, and no `noopener`) and follows a click or a key gets a
  `BaseWindow` of its own with `window.opener`, under the same lock and session. It loads web addresses only, its title
  is its address, and it closes with the site, its opener and its tab. It is not in
  `BrowserWindow.getAllWindows()`, so nothing sent to Pomade's windows reaches it. Its questions are native alerts;
  `prompt` gets no answer there.
- **Visited pages** (`src/main/visited-pages.ts`; which address is kept and what is suggested:
  `src/shared/visited-pages.ts`). Main notes where each browser tab's page goes, in
  `<userData>/browser-visited.json` (`{ pages: [{ url, title, at, count }] }`, the last 2000 addresses). Kept: web
  pages and local html files that answered, by the address Pomade shows. Never kept: a `local-page:` address, a user
  name or password, a fragment that is no route (`#/…`), an address over 2048 characters, `view-source:`,
  `about:blank`, a page that failed or answered 400 and up, a sign-in window. Loading the page a tab is on again is
  no visit. Writes are synchronous and atomic, a second after a change and at quit.
- **Clear browser data** (`src/main/browser-data.ts`) deletes the session's cookies, site storage, caches and HTTP sign-ins, the visited pages and the site permissions. Not touched: open pages
  and their Back lists, saved tabs, downloads under way, the zoom of sites. New browser data that lives outside the
  session joins this function.
- **Zoom.** A page's zoom is Chromium's, kept per host in the browser's session: every tab of a site shares it and
  it survives a restart. The local pages of one area are one site, so all pages in the workspace share theirs.
  Electron hands a zoom of Pomade's window on to every page in it, so `zoomWindow` puts each page's own back; a
  site with no zoom of its own opens at the window's.
- **Developer tools** open in a window of their own (Chromium cannot dock them in a `<webview>`), which main
  closes with the page.
- **Downloads** (`main/downloads.ts`, `main/download-core.ts`) — every download of the session, whichever
  page or tab started it, arrives at the session's `will-download`; nothing else handles one. The bytes
  start into `<userData>/browser-downloads/<id>/` (Electron takes a save path before the event returns, and
  the Save window is asynchronous; the folder is emptied at launch). The standard Save window
  (`dialog.showSaveDialog`, on the window of the download's page) suggests the file's name — as the
  server or the address gave it, made safe by `suggestedName` — in the Downloads folder. Cancel cancels
  the download and says nothing. When the download is complete the file is moved to the chosen path
  (`placeFile`) and a Pomade notice `Downloaded <name>` with a `revealInFinder` action is posted
  ([events and notices](./events-and-notices.md) "Notices store"). A file at the chosen path when the window
  asked is replaced — the window asked; one that appeared later is never replaced, the file takes the next
  numbered name (`report (1).pdf`). The first interruption of a download cancels it and posts
  `Could not download <name>`; a failed move posts `Could not save <name>`; nothing half-written is
  left at the chosen path. A download goes on when its tab closes. Another way to save from a page
  starts a download in this session (`webContents.downloadURL`) or calls `placeFile` and `savedNotice`.
- **Keys.** A focused page's keys go to the page, not to Pomade's window. In the guest's
  `before-input-event` main takes Cmd+L (`address`), Cmd+T / Cmd+W / Cmd+Shift+T (runs the menu item),
  Cmd+Shift+B, and `PAGE_FORWARDED_CHORDS` with the apps' live shortcuts, Cmd+S over a local page and Cmd+Shift+M over
  a page that takes comments (`forward`: the page component
  dispatches them as a keydown on its element). A new window-level chord joins `PAGE_FORWARDED_CHORDS`
  (`shared/browser.ts`). The other menu accelerators reach the menu when the page leaves them unhandled.

## Pictures

```ts
pictures.address(path: string): Promise<{ src: string; bytes: number }>
pictures.version(ref: PictureVersionRef): Promise<PictureVersion>
pictures.copy(png: ArrayBuffer): Promise<void>
pictures.takeZoom(on: boolean): Promise<void>
pictures.onZoom(cb: (step: ZoomStep) => void): () => void   // event `pictures:zoom`
pictures.restore(path: string, ref: PictureVersionRef): Promise<'restored' | 'created' | 'same'>   // created: no file was there
pictures.onRestored(cb: (p: { path; mtimeMs }) => void): () => void   // event `pictures:restored`
```

- `PICTURE_EXTS`, the one list of what Pomade shows as a picture, is `pomade-kit/protocol`'s, passed on by `src/shared/pictures.ts`; `src/main/pictures.ts`
  is main's half. The bytes of a picture never cross IPC.
- `address` gives the address an `<img>` draws the file from: `pomade-picture://<key>/<path>?v=<state on disk>`,
  and the file's size. `path` is workspace-relative or absolute (outside the workspace). It rejects when the file
  is gone or has no picture's name. The key is random for each run and only the renderer gets it, so no page or
  app can load a picture. `v` changes with the file: a caller that wants what is on disk now asks again.
- `version` gives the address of an earlier version, or why there is none: `absent` (the file did not exist in it),
  `gone` (the version is not kept), `too-big` (over `PICTURE_VERSION_MAX_BYTES`, 32 MB: main holds a version whole
  while it serves it). It rejects when `ref` names no picture or nothing this workspace could show. A
  `PictureVersionRef` names the version as its store does: `rev` (repo, rev, path), `conflict` (repo, path, side),
  `snapshot` (path, id: a local version) or `discarded` (path, id: a kept copy of a discarded picture).
  The address is `pomade-picture://<key>/<name>?v=<state>&version=<ref>`, with `HEAD` replaced by its commit.
- `src/main/picture-versions.ts` holds the stores. Main looks the ref up there both to issue an address and to serve
  it, with every check of the store, and serves only while the store's `state` is the address's. A new store is a kind
  in `PictureVersionRef` and an entry in `STORES`.
- The scheme is served in the default session only, for picture extensions only, with no caching; a file is streamed.
  The renderer's CSP allows it for images alone. An SVG drawn so runs no script and loads nothing.
- `restore` (`main/picture-restore.ts`) puts a version in place of the picture that is no text at the
  workspace-relative `path`, byte for byte. In this order: the version is read and checked; the picture on disk is
  kept as a local version and flushed; the version is written beside it and renamed over it, only while the file is
  still the one that was kept — another writer's change starts the round again, five times at most. The file keeps
  its permissions and Finder tags; a link stays a link. When the picture on disk cannot be kept (over 32 MB, no room
  under the cap, a disk error), or the file is read-only, it rejects with a plain sentence and the file is as it was.
- `onRestored` comes before any watcher event of that write: open tabs and comparisons show the picture as Pomade's
  own change, with no notice.
- `copy` puts PNG bytes on the clipboard; anything else is refused.
- `takeZoom(true)` says that a picture has the keyboard: the zoom menu items then arrive as `onZoom` (1, -1, or 0 for
  fit). `modules/editor/picture/picture-keys.ts` is its one caller.

## Quit pipeline

1. `window.on('close')` and `app.on('before-quit')` are intercepted while the gate is closed and
   forwarded as `app:confirm-quit` to the focused window (fallback: first window).
   `liveTermIds` comes from `ptyManager.list()` — main is the authority on liveness; the renderer
   splits the count into agents and terminals by tab kind (a group's session, T-403, is one of the agents),
   and counts the crewmates among the agents
   whose live state is `working` (`agent-live-store`). `reported` (`WorkingAgent[]`) are the agents apps'
   backends say are at work (`work.report`); `quit-model.ts#groupAtWork` adds them to those. Main keeps no dialog state: a repeat
   attempt re-sends and the renderer ignores it while its dialog is open.
2. Never unquittable: with no window, a page that has not finished its first load, or a crashed
   renderer, `requestQuitConfirm()` returns false and the quit proceeds unconfirmed.
3. The renderer's confirmation (stages and the dirty-docs stage are in
   `docs/modules/tabs/closing-tabs.md`) ends in `app.confirmQuit()`.
4. `before-quit` (gate open) → `app:flush` to every window; each renderer awaits
   `flushAllProjectState()` and calls `flushAck()`; main waits for all acks or 1 s.
   Then `closeAgentPages()` closes every page an app's agent works on ([agent-pages](./agent-pages.md)), before the windows.
5. `will-quit` → the workspace locks are marked as quitting ([ipc-workspace-and-files](./ipc-workspace-and-files.md)
   "The workspace lock"); nothing stops the quit from here on → `ptyManager.flushSnapshots()` (synchronous) → `closeHostSocketToNewClients()` →
   `flushPendingWrites()` + `ptyManager.killAll(true)` + `stopAllBackends()` + `finishPerfLog()` →
   `stopHostSocket()` → `flushPendingWrites()` (what the backends saved while they stopped) → the locks are
   released → `app.exit(0)`. A page's `beforeunload` cannot keep the window of a confirmed quit. A macOS logout or shutdown waits for these steps like any quit.
6. **The exit deadline** (`exit-deadline.ts`). `app.exit(0)` hands over to Chromium's own teardown,
   which waits for its helper processes (GPU, network service, renderers) with no bound of its own: on
   a heavily loaded Mac their low-priority threads get no CPU and the process stayed 30 s and more. A
   watchdog — Pomade's binary in Node mode, stdout and stderr discarded — starts idle at `will-quit`
   (`armExitDeadline`) and counts from right before `app.exit(0)` (`startExitDeadline`). A Pomade
   still alive 3 s later (`EXIT_DEADLINE_MS`) is killed, its child processes first (SIGKILL); every
   state write has landed by then. A normal teardown takes well under a second and exits 0; the
   watchdog, re-parented, ends without a kill. Steps 4–5 have their own bounds — renderer acks 1 s,
   the performance log 2 s, PTY reaping 2 s, all backends together 22 s (each its `stopGraceMs` before SIGKILL,
   [host-api-socket](./host-api-socket.md)) — except the state
   writes, which are never cut short.

**Asked to open while it quits** (`quit-reopen.ts`). macOS starts no second copy of a running app: a click
on the Dock icon, `open -a Pomade` and an app that opens Pomade for its work (`launchPomade()`) all reach the one
that quits as `activate`. From the start of step 4 on, Pomade notes it and starts again once it has ended,
once however often it was asked. An `activate` before that, while the question is open or after Cancel, does not
count, nor does one in a quit within 5 minutes of `powerMonitor`'s `shutdown` (a logout, restart or shutdown;
`POWER_OFF_MS`). The watchdog of step 6 starts it, for it alone outlives Pomade, killed or not: the installed Pomade
with `open -a` its bundle and an empty environment, so it gets the one macOS gives; a dev or test Pomade as its launch
record does (HOST-API §2 "Commands"), on the workspace open now. A request after `app.exit(0)` is lost.

Closing the window quits the app (a single-window hub never leaves a windowless process holding
PTYs). Under `NODE_ENV=test` the gate is open unless `POMADE_TEST_QUIT_CONFIRM=1`.

**A stop signal** — SIGINT (Ctrl+C in the terminal Pomade was started from), SIGTERM (`kill`), SIGHUP
(that terminal closed) — opens the gate and quits through steps 4–6, in every build: a signal is never
an accidental Cmd+Q, and nobody may be there to answer (an agent stopping the test build it started).
Main installs its listeners once the app is ready (they replace Chromium's own, which quits through
the gate); a signal before that is Chromium's quit, unconfirmed since no page has loaded. A repeat
while the quit runs is a no-op. `npm run dev` / `npm run test-build` start electron-vite through
`scripts/dev-run.mjs`, which runs it in its own process group, hands a stop signal to Electron alone
and exits with electron-vite once Electron has quit — so the command ends when Pomade has.

## `env`

```ts
env: {
  home: string     // os.homedir(), snapshotted at preload time; '' only if the OS reports none
  look: { theme: ThemeId; themeBackgrounds: ThemeBackgrounds }   // as they were when the page loaded; the preload has put them on the root element
}
```

A synchronous value, no channel. Used to `~`-relativise paths for display.

Tickets: T-036, T-049, T-081, T-082, T-083, T-098, T-149, T-164, T-168, T-349, T-373, T-390, T-424, pomade-agents:T-068, E-001, E-002, E-006, E-007, E-020, E-021.
