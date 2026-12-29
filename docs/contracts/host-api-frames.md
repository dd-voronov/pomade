---
doc: docs/contracts/host-api-frames.md
audience: engineers
holds: Pomade's host side of the Host API for app frames — the apps IPC namespace, frame sessions and the capability gate, serving and discovery, installs and bundled apps, icon strip and badges, app state, routes, overlays, shortcuts, the workspace data methods, delegated calls, pickers, git state for apps
kind: reference
---

# Host API — host side, frames

The contract apps code against is `docs/HOST-API.md`; protocol types and pure logic come from
`pomade-kit/protocol` (`HOST_API_VERSION`, `METHOD_CAPABILITY`, `parseAppMessage`, the
workspace-path rule, `parseManifest`, `resolveFrameTarget`, `readFrontmatter`, …) and Pomade keeps
no copies. This page pins Pomade's internal surface for it. The socket channel (backends,
commands, the broker) is [host-api-socket](./host-api-socket.md); events and notices are
[events-and-notices](./events-and-notices.md).

## `apps` IPC (frame side)

```ts
list(): Promise<HostedApp[]>              // installed + dev-linked; unavailable ones with a reason
refresh(): Promise<HostedApp[]>           // rescan now (re-fetches dev-server manifests)
setDisabled(appId, disabled: boolean): Promise<void>   // T-432 — resolves once the app list says so
openFrame(frameId, appId, appHostApi: unknown, request: AppFrameRequest): Promise<AppFrameOpen>
closeFrame(frameId): Promise<void>        // end the session, drop its watches
call(frameId, method: unknown, params: unknown, ctx: AppCallContext): Promise<AppCallResult>   // never rejects
pickFolder(frameId, root: string, initial: string | undefined): Promise<AppCallOutcome>
setRoute(frameId, route: string): Promise<void>
onChanged(cb)       // EV 'apps:changed'        HostedApp[]
onFilesChanged(cb)  // EV 'apps:files-changed'  AppFilesChanged   (to the frame's webContents)
onBadge(cb)         // EV 'apps:badge'          AppBadge
onStateChanged(cb)  // EV 'apps:state-changed'  AppStateChanged
onEvent(cb)         // EV 'apps:event'          AppBusEvent
runQuickAction(appId, actionId, projectId, detail?): Promise<QuickActionRunResult>   // E-067
quickActionChoices(appId, actionId): Promise<QuickActionChoicesResult>               // E-067
```

`frameId` is renderer-minted, one per handshake. Frame events from main are dispatched by `frameId`
through one shared IPC listener per event (`perFrame` in `frame-bridge.ts`). The socket-side
members of `apps` (`setActiveProject`, `delegatedResult`, `onServeDelegated`, `apiResponse`,
`onApiRequest`) are in [host-api-socket](./host-api-socket.md).

## Frame sessions and the gate

- **Identity by frame.** One `FrameBridge` per `<iframe>` (`modules/apps/frame-bridge.ts`) accepts
  messages only from the frame it created and passes main the app id of the **tab** that owns the
  frame, never a message field. Every `hello` is a new handshake (new `frameId`; the old session and
  its watches are dropped).
- **Every call answered once.** The bridge keeps the calls it has not answered; each gets one
  `result`, unless the bridge is disposed (the frame is gone: nothing is posted). When a new
  handshake's `openFrame` returns, the calls still pending from the old session are answered
  `not-ready` ("The frame started a new handshake before this call was answered") before the
  `welcome` (or `reject`) goes out, so a late answer never meets an id of a reloaded document. A
  delegated call whose session ended before its work began is answered `not-ready`, not served; a
  failure inside the bridge (IPC, `serveDelegated` throwing) is answered `io-error`. A handshake that
  throws is logged and leaves the frame sessionless (`not-ready`); later handshakes and calls still run.
- **Main enforces** (`host-api.ts`): capability check against the manifest, params validation
  (unknown keys dropped), the path rule plus the `ws-path` escape guard, and every method runs in
  main. The renderer supplies only state it owns: `ctx.activeProject` (the Workspace project =
  `{ id: '__workspace__', kind: 'workspace', name: 'Workspace', root: '' }`).
- **One path parse** (`host-api-core.ts#workspacePath`): the kit's rule plus `invalid-params` for a
  non-string or NUL path, and `capability-denied` for any path whose first segment is `.pomade`
  (case-insensitive). Real-path checks in `host-api-fs.ts`: writes require the real path (or nearest
  existing ancestor's) under the workspace's real root (`outside-workspace`) and outside `.pomade`
  (`capability-denied`); reads and opens refuse an existing path whose real path is in `.pomade`.
  `files.readFolder` skips `.pomade` and symlinks into it; change events inside it are dropped.
- Errors: ENOENT / ENOTDIR → `not-found`, EEXIST → `already-exists`, else `io-error`.

## Serving, discovery, installs

- `pomade-app://<id>/…` (privileged standard + secure scheme, registered before `ready`) serves an
  installed or folder-linked app from disk, traversal-guarded, `cache-control: no-store`. A URL dev
  link frames `http://localhost:PORT/<entry>`. Renderer CSP: `frame-src` and `img-src` allow
  `pomade-app:`, `http://localhost:*`, `http://127.0.0.1:*`. Frames are sandboxed
  `allow-scripts allow-same-origin allow-forms`.
- `app-registry.ts` scans installs (`<userData>/apps/`), `app-links.json` (`{ links: [{ id, target }] }`)
  and `POMADE_DEV_APPS` (precedence low → high; a dev link wins over an install with the same id),
  watches `apps/` (one recursive descriptor) and `app-links.json`. A changed manifest or origin, or
  any file event under an installed app, bumps `revision`; `AppPane` keys the `<iframe>` on it.
  `onAppsChanged(fn)` notifies main-side listeners.
- **Held apps** (T-410): an installed app no dev link overrides, whose running manifest has
  `AppManifest.updatesAtNextStart` (`backend.update: "next-start"`), keeps its record — manifest,
  revision, `held` build folder — over every rescan while it stays installed; `appFolder(id)` and
  `pomade-app://` use `held`. `appStablePath(id)` is `<userData>/apps/<id>` (or the dev link's
  folder), for paths handed out to be kept (skills). A successful scan releases the holds no record uses.
- `shared/app-manifest.ts` wraps the kit's `parseManifest`: every invalid field reported with its
  name and value; `entry` defaults to `index.html`, `capabilities` deduped, `strip` / `shortcuts` /
  `skills` / `symlinks` default to `[]`; unknown top-level keys come back as `unsupportedKeys`. It
  imports packages only (`bin/pomade` runs it directly).
- **Installs** (`main/app-install-core.ts`, also used by the CLI): a build is copied to
  `apps/.builds/<id>-<stamp>` and `apps/<id>` becomes a relative symlink to it;
  `collectRetiredBuilds` deletes `.builds/` entries no link targets and no open file lies in
  (`lsof`; nothing when it lists nothing), never a `.staging-*` younger than 10 minutes.
  `holdBuild(build)` keeps the build's `manifest.json` open until released or the process ends;
  `heldBuild(userData, id, openPaths)` finds an app's held build from any process — `pomade apps
  install` prints the "next start" line by it. `<userData>/app-removals.json` records a
  removed app's version so a bundled install does not bring it back.
- **Disabled apps** (T-432, `main/app-disable.ts`): `<userData>/app-disabled.json` is read by every scan
  (`readDisabledApps`; it rejects with `DisabledAppsUnreadable` for an unreadable or malformed file, which
  fails the scan and posts one notice) and changed by `markDisabled` (`app-install-core.ts`, atomic). A
  disabled app stays in `knownAppIds()` — its stored data is not swept — and leaves `enabledAppIds()`, by
  which login items and keepers are stopped; `appManifest`, `appFolder` and `appStablePath` are null,
  `findApp` answers the reason, `pomade-app://` serves only its icon and its quick actions' icons, and it holds no build. In
  `HostedApp` it is `disabled` and `unavailable`, with its name, version, icon, `quickActions` and `calls`. `setDisabled`
  runs one change at a time, and enabling first waits until the app's keeper is gone (`keepersSettled`).
  It rejects for an unknown app, an unreadable file, and when the scan after the change failed (the change
  is kept and follows). Its screen frames close (`ScreenHost`).
- **Bundled apps** (`bundled-apps.ts`, awaited before the registry's first scan): source
  `POMADE_BUNDLED_APPS`, else `<resourcesPath>/bundled-apps` when packaged. Per app: install,
  update, keep, or skip-removed (semver order); the notice is queued with source `pomade`.
- `pomade apps install|remove|link|unlink|list [--stable]` — no Pomade running; the command
  folder's `pomade` (Pomade's runtime) or a source checkout's `bin/pomade` (Node ≥ 22.18). The dev
  `pomade-dev` user data by default — the packaged Pomade's own `pomade` its own — `--stable` the
  packaged app, `POMADE_USER_DATA` overrides.
  App-shipped skills (`AppSkill { name, path }`) are checked for `SKILL.md` and reported as paths;
  nothing is linked anywhere.
- Theme: `main/theme.ts#toldTheme()`, `{ theme, themeInfo }` — the base (`'light' | 'dark'`) and the id, name,
  base and colour tokens of the theme in the app settings — feeds every `welcome` and is the payload of
  `theme.changed`, published on every change of the theme or its background (`tokensInUse`). `scripts/kit-tokens.mjs` generates the kit's
  `tokens.css` from `src/renderer/tokens.css` and, for its dark set, Diamond dark of `src/shared/themes.ts`;
  a unit test fails while the pinned kit's copy differs.
- A loading frame: `modules/apps/frame-loading.ts` holds `data-loading` on the `<iframe>` (opacity 0) until
  the page's `drawn`, or its `hello` when that promises none, or 2 s after its `load` or `hello`, whichever
  came first. A `panel` frame's element has no background: the side panel's shows through an unpainted page.

## Strip, panels, badges, routes

- **Target.** Main resolves `openFrame`'s target with `resolveFrameTarget(strip, surface, icon)`: a
  tab takes the icon's `route`, a panel `panelRoute ?? route`; unknown or absent icon → route `''`;
  `request.route` overrides; `surface: 'overlay'` → `{ surface: 'overlay', route }`. The session
  keeps it and `host.info` answers it. `apps.setRoute` replaces it when a live frame is navigated
  (the bridge also posts `route.changed`).
- **Strip model** (`modules/side-panels/strip-model.ts`, pure): built-in panels (`BUILTIN_PANELS`:
  Files, Git, Notices) first, then each available app's icons in manifest order; keys `'files'`,
  `'git'`, `'notices'`, `app:<appId>/<iconId>`. `ProjectState.sidePanel` stores the selection; a stored key that no
  longer exists or is tab-only resolves to Files without rewriting it. With `AppSettings.sidePanelAcrossProjects`
  at `same` the selection is `AppSettings.sharedSidePanel` instead ([stores](./stores.md) `side-panel-store`). App panels mount on first
  show (or at launch for `startOnLaunch`, `HostedApp.launchPanel`) and are then hidden, never
  unmounted.
- **Placement** (`modules/side-panels/app-placement.ts`, pure; `AppSettings.appPlacement`). `iconShown` (`shownIn`,
  shared with the quick actions): the
  project's own entry, else the nearest group's up the group tree (`groupsOf`; none for the Workspace project
  and ungrouped ones), else the default. `buildStrip` lists hidden icons too, so a shown panel of a hidden
  icon stays; `visibleIcons` is what the strip draws. `iconAction`: `opens` over the manifest's action, `panel` and `both`
  only for an icon whose manifest action has a panel. With `opens` at `tab` or `both` (`opensMainTab`) the
  icon — and `openAppRoute` at an icon's route — goes to the app's main tabs (`open-app.ts#openMainTab`). A click
  goes to the view `tabView` names, by the rules of "Which tab" below, where a main or an icon's tab shows the
  view while it is inside it (`tabViewRoute`), as the view's own keyed tab does (`tabViews[].tab`), and another keyed one only at the view's own route: a route is inside the
  view with the longest route that equals it or is followed in it by `/`, `?` or `#`. No `tabView`, one the manifest
  dropped, or one whose route is `""` (without a tab of its own): the main tab used last is focused as it is, else a new one opens at `""`,
  never at the icon's own `route`. `inPlusMenu: false` leaves the app out of the new-tab menu.
- **Badges.** `strip.setBadge` needs no capability; main checks the icon is in the **calling** app's
  manifest (`invalid-params` otherwise) and sends `apps:badge`. A badge is a mark on
  `strip:<key>` from source `app:<appId>` ([stores](./stores.md) §"marks-store"), cleared when the
  app's revision changes, it goes unavailable or is removed.
- **`tabs.openApp`** — delegated: target project (`projectId` else the caller's own, see "Delegated calls"; unknown → `not-found`),
  then `open-app.ts#openAppRoute(app, route, projectId, keyed?, bring?, callerTabId?)`, the one way to open
  an app at a route. A tab is navigated via `updateTab({ route })`. An app tab's title follows the manifest
  (`appTabTitle`, `startAppTabTitles`) until the user renames it (`AppTab.renamed`) or the app titles
  it (`AppTab.appTitled`).
- **Which tab** (T-434) — `modules/apps/which-app-tab.ts`, pure, on the project's tabs, its active tab and its
  activation stack ([stores](./stores.md) `activationHistoryByProject`). A main tab has neither `icon` nor `key`.
  `tabForPage(app, { route, shows?, icon?, callerTabId? }, open)`: a tab of any kind at the page
  (`recordedRoute` equal, or `shows`), of several the one used last → `navigate: false`; else the own tab of the view
  at that route (`tabViews[].tab`, the kit's `ownTabForRoute`) → `{ own }`, which `openKeyedAppTab` opens or takes back; else, with `icon` (the
  first `tab`/`both` icon with that route, `iconForRoute`; none when `opensMainTab`), that icon's tab; else the
  calling tab when it is a main tab, else the main tab used last → `navigate: true`; null → a new tab.
  `usedLast`: the active tab, else the latest in the stack, else the last in the strip — the stack is not saved,
  so after a restart the saved active tab counts.
- **Openings with no page** — `openNewAppTab` (the new-tab menu): always a new main tab. `openIconTab` (an icon
  with its own tab): one per icon and project, focused as it is; at the route of a view with a tab of its own it goes where that view goes. `duplicateAppTab(projectId, app, tab)` (the tab
  menu's "Duplicate this tab", `onDuplicateApp`): a main tab right of `tab`, active, with its `recordedRoute`, title
  and colour; `renamed` is copied, and a title other than the app's name is `appTitled`, so no manifest replaces it.
  The new-tab menu's count is `tabsOfApp(tabs, appId).length`, every kind of tab included.
- **Quick actions** (E-067) — `main/app-quick-actions.ts`. The window names the action; main takes its method from the
  manifest and calls it through the broker (`askAppApi`): `run` with the kit's `quickActionRunParams` for at most 60 s,
  `detail.choices` with `{}` for 5 s, the answers read by `checkQuickActionRun` and `checkQuickActionChoices`. The
  result is data, never a rejection, in words for the user; an error of the app's own is passed on as given. The
  click and the strip: [side panels](../modules/core/side-panels.md) "Quick actions".
- **Keyed tabs** (T-268) — main checks `tabs.openApp` params with the kit's `checkOpenAppParams`
  against the calling app's `tabKinds` (`host-api-core.ts#parseOpenAppParams`; `title`/`kind` need
  `key`, unknown kind → `invalid-params`). With `key`, `openAppRoute(app, route, projectId, { key,
  title?, kind? })` → `openKeyedAppTab`: lookup `keyedAppTab(tabsFor(projectId), appId, key)`; new →
  `AppTab { key, tabKind?, route?, title, appTitled? }` right of the active tab; open → `updateTab`
  with `route` (the bridge posts `route.changed`) and, unless `renamed`, `title` + `appTitled`, then
  focus. `AppPane` passes `key`/`kind` in the `AppFrameRequest`; main's `openFrame` puts them on the
  session's `FrameTarget`, so `welcome` and `host.info` carry them. The tab strip's `AppIcon` takes
  `tabKind`: `HostedApp.tabKinds[kind].iconUrl` (the kind's image, else the app's), else the app's.
- **How far a tab comes in front** (T-415) — `BringTab`, the `bring` argument of `openAppRoute` and `openKeyedAppTab`: `front` (tab and project), `in-project` (a tab frame's call without `projectId`: active in
  its project, which stays where it is; the unread dot stays while that project is behind) or `background`
  (`params.background`: neither; a new tab goes through `background-start.ts#openTabInBackground`). The tab is
  made active before its project, so the tab active there before never comes in front.
- **`tabs.update`** (T-415) — no capability, frames and socket. Main checks with the kit's `checkUpdateAppTab`
  (`parseUpdateAppTabParams`) and delegates `{ method, params, appId }`. The renderer hydrates the target project
  and runs `modules/apps/app-tab-marks.ts#updateAppTab(projectId, appId, params)`: `title` + `appTitled` unless
  `renamed`, `attention` (never set on the tab in front, `tab-in-front.ts#isTabInFront`), `AppTab.quiet`, and the
  state in `useAppTabStates` (by tab id, this run only, dropped with the tab). Nothing reads the state but the
  strip's `data-app-state`. `startAppTabMarks()` (from `App`) clears the dot of an app tab that comes in front.
- **`visible`** (T-415) — `FrameBridge` adds it to main's `host.info` answer and posts `visibility.changed`
  (`sendVisible`). `modules/apps/frame-visible.ts`: `isFrameVisible(iframe)` = `isFrameShown` (its
  `checkVisibility`) and the window visible; `watchFrameVisible` looks again when a `class`, `style` or `hidden`
  of an ancestor changes, or the window's visibility ([ipc-app](./ipc-app.md) `app:window-visible`).
- **The keyboard** (T-425) — `modules/apps/page-keyboard.ts`, `startPageKeyboard()` from `App`: a page (an app
  frame, or a browser or file tab's `<webview>`) that is not `isFrameShown` never keeps it. Pomade looks when a page's
  visibility changes (`pageVisibleChanged`, from `AppFrame` and `PageView`), on the window's `focusin` and `blur`, and every 100 ms between `blur` and `focus`: focus moving from
  one page to another fires nothing in Pomade's document. It goes back to what in view had it last, else to
  nothing. The page that went out of view with it gets it back in view when nothing else has it. Pomade focuses an
  app frame only with `focusAppFrame` (`giveKeyboard` for an element that may be one), never `iframe.focus()`:
  after that call `document.activeElement` keeps naming the iframe though another page has the keyboard. A frame
  focused before its document is there is focused again at its first message or `load` (`frameLoaded`).
- **`tabs.setTitle` / `tabs.close`** (T-268) — main: only from a `tab` session (`invalid-params`
  otherwise), frame-only (socket → `capability-denied`); `setTitle`'s `title` trimmed, non-empty.
  Delegated to the calling frame's bridge, which passes its `tabId` (`CallerFrame.tabId`): `setTitle`
  → `updateTab({ title, appTitled: true })` unless `renamed`; `close` answers `{}` then
  `requestClose(projectId, tabId)` on the next task.
- **`tabs.setRoute`** (T-269) — main: the same surface rules (`invalid-params` off a `tab` session,
  frame-only); `route` checked with the kit's `checkTabRoute`; main sets the session's
  `target.route` (so `host.info` answers it) and delegates. The renderer finds the caller's tab,
  calls `CallerFrame.atRoute(route)` — the bridge's `atRoute` sets its frame request's route and its
  posted `route` — then `updateTab({ route })`; the bridge's `setRoute` from `AppPane` then finds the
  frame already there and posts no `route.changed`. `recordedRoute` is a tab's `AppTab.route`, else its
  icon's route, else `""`. `AppPane`
  passes an icon tab's `route` in its `AppFrameRequest` when it has one; main's `openFrame` lets it
  override the icon's route.

## App state

`state.get` / `state.set` → `main/app-state.ts`: one JSON object per app at
`<userData>/app-state/<id>/state.json`, read once per run then served from memory, per-app FIFO
queue, atomic writes (a `set` resolves after the file is written). Keys: non-empty, ≤ 200 chars;
values: plain JSON ≤ 1 MiB, nesting ≤ 64; `null` removes. An unreadable file is `io-error`, never
overwritten. After a write main sends `apps:state-changed` to every **other** live frame session of
the app (hidden ones included). `pomade apps remove` leaves the folder.

## Overlays and shortcuts

- `overlay.open { route?, height?, anchor?: 'center' | 'panel' }` (not from an overlay session),
  `overlay.resize { height }` (only from an overlay session), `overlay.close` (only from an overlay
  session) — all delegated; frame-only (socket → `capability-denied`). The renderer refuses
  `overlay.open` from a frame that is not visible (`FrameBridge.isShown()`). `useOverlayStore`
  (runtime only) holds one overlay; a forwarded plain Escape closes it. Its `close` returns the focus
  to the element kept at the first open, unless `focusOnClose(take)` was called while it was open
  (`tabs.openFile` does, for a tab in front): then `take` runs instead — the last call wins. Geometry
  (`overlay-geometry.ts`, window coordinates): width 420, height clamped to [120, 60 % of the window
  below the title bar], 16 px margin; the card (`position: fixed` inside the pane-scoped scrim) is kept
  whole inside the window below the title bar. The drop position is remembered per app in
  `WorkspaceUiState.overlayPositions` (window coordinates) and used by opens with anchor `'center'`
  (the shortcut, `overlay.open` without an anchor); anchor `'panel'` ignores it and never writes it.
- **`panel.show { icon?, route? }`** (no capability, frame-only: socket → `capability-denied`) — from
  any session of a frame (tab, panel, overlay; shown or hidden). Main parses the params
  (`checkShowPanelParams`) and resolves the icon against the calling app's manifest
  (`panelShowIcon`: the named icon with action `panel` / `both`, else the first such icon; none →
  `not-found`), then delegates `{ icon, route?, appId }` with the resolved icon id. The renderer:
  see "Delegated calls".
- **`screen.open { screen?, key?, route? }`, `screen.close`** (T-401; no capability, frame-only:
  socket → `capability-denied`). Main parses `screen.open` against the calling app's manifest
  `screens` (`parseOpenScreenParams` → the kit's `checkOpenScreenParams`: the screen defaults to the
  first declared; none / unknown → `not-found`) and delegates `{ screen, key?, route?, appId }`.
  `screen.close` is answered `invalid-params` unless the session's target surface is `screen`, then
  delegated. A screen frame's session: `openFrame` with `request.surface: 'screen'`, target
  `screenTarget(screens, request.screen)` (`{ surface: 'screen', route: '', screen }`), `key` from
  the request; its welcome project is `__workspace__` (`AppPane`'s own project for the surface).
- **`apps.open { app, page }`** (T-409; `tabs.open`, frame-only: socket → `capability-denied`). Main
  checks the params against the manifest of the app they **name**, not the caller's
  (`host-api-core.ts#parseAppsOpenParams` → the kit's `parseAppOpen`, `checkAppPageOf`;
  `app-registry.ts#findApp`: its manifest, `{ unavailable: reason }`, or null → `app-absent`) and
  delegates `{ app, page: CheckedAppPage }`. The caller's `calls` is not consulted. The renderer: see
  "Delegated calls".
- **`groupRow.setCount { groupId, count }`** (T-405; no capability; frames and socket clients). Main
  parses it against the calling app's manifest `groupRow` (`parseSetGroupRowCountParams` → the kit's
  `checkSetGroupRowCountParams`: shape → `invalid-params`, no `groupRow` → `not-found`) and delegates
  `{ groupId, count, appId }`. The renderer: see "Delegated calls".
- **`workspaceRow.setCount { count }`, `workspaceRow.get`** (T-449; no capability; frames and socket
  clients). Main checks them against the calling app's manifest `workspaceRow`
  (`parseSetWorkspaceRowCountParams` → the kit's `checkSetWorkspaceRowCountParams`; `workspaceRowProblem`;
  none → `not-found`) and delegates `{ count, appId }` / `{ appId }`. The renderer: see "Delegated calls".
- **`popups.get` / `open` / `close` / `arrange` / `forget`** (T-402; frame-only; `popups.open` needs
  `tabs.open`). Main answers `invalid-params` unless the session's target surface is `screen`, checks
  the params with the kit's `checkOpenPopups` / `checkClosePopups` / `checkArrangePopups` /
  `checkForgetPopups` (`host-api-core.ts#checkPopupsCall`), stats an opened file
  (`host-api-data.ts#requirePopupFile`: missing → `not-found`, a folder → `io-error`, `.pomade` →
  `capability-denied`) and delegates `{ method, params }`. The renderer: see "Delegated calls".
- **`browsers.*` and `tabs.openBrowser`** (`agent-pages/api.ts#callBrowsers`). `call` refuses them without the manifest's `browsers`
  (the kit's `needsBrowsers`), and `browsers.take` / `useSignIn` for a backend's or command's session even if the socket let one
  through. The app's id comes from the session. Params: the kit's checks; then the project, then the folders on their
  real paths (`agent-pages/folders.ts`), then the service ([agent-pages](./agent-pages.md)). `take`, `useSignIn` and
  `openBrowser` are delegated. `popups.open` with a `browser` item needs `browsers` too. While Pomade quits, `not-ready`.
- **Shortcuts.** Manifest `shortcuts[]` (`AppShortcut { id, title, key, action: 'tab' | 'overlay', route, height? }`;
  `height` only on `overlay`). `runAppShortcut` opens an overlay shortcut through `useOverlayStore.show`
  with its `height`, so the card takes it from its first render, clamped by `frameHeight` like
  `overlay.open`'s.
  `POMADE_SHORTCUTS` (`shared/app-manifest.ts`) lists Pomade's own Cmd chords — `MAIN_SHORTCUTS`
  (menu accelerators and the chords main takes before the page) plus renderer window shortcuts and
  editor keymaps; keep it in sync when Pomade gains a chord. `resolveAppShortcuts`: Pomade always
  wins; among apps the first by id keeps a chord. One capture-phase `keydown` listener
  (`useAppShortcuts`) runs them. A key forwarded from a frame is re-dispatched as a synthetic
  `keydown` on the `<iframe>`; a forwarded `MAIN_SHORTCUTS` chord is dropped (the menu already ran
  it). No renderer handler binds a `MAIN_SHORTCUTS` chord.

## Workspace data methods (`host-api-data.ts`)

`host-api.ts` gates the capability and hands every data method to `callData(method, params)`
(`DATA_METHODS`, params parsed by `host-api-data-core.ts#parseDataParams`).

- **Files** (`files.read` / `files.write`): `readFile` (`frontmatter` parse optional; size and mtime
  from the same handle), `create` (`createFileAtomic`: tmp hard-linked into place, never partial),
  `write`, `setBody`, `setField`, `removeField`, `setKeyLines` (field edits via
  `pomade-kit/frontmatter`), `move` (refuses an existing destination), `delete { paths }`
  (≤ 1000 paths, each trashed independently: a folder → `invalid-params`; results per path, in
  order). Replacing writes use `writeFileAtomic(target, text, { mode, ifMtime })` on the real path,
  keeping permission bits; unchanged bytes write nothing.
- **Conditional writes.** `write` and every field/body edit run under a per-real-path lock
  (`withFileLock`), refuse a stale `ifMtime` up front, and the atomic write re-checks the mtime
  immediately before its rename (`ChangedOnDiskError` → `changed-on-disk`, target untouched).
- **Watches.** `files.watch` holds the platform watcher entry covering the path ([ipc-workspace-and-files](./ipc-workspace-and-files.md)
  §"watchers"); raw events arrive through `tapWorkspaceChanges`, batched per watch (120 ms),
  filtered by the workspace's ignored items, classified (delete / create / change; one deleted path plus one
  created folder in a batch = one `rename`). Each watch also **settles**: it keeps a reading of its
  scope (`watch-scope.ts`: folder presence, file size + mtime, ≤ 5000 entries), re-reads it at
  `SETTLE_DELAYS_MS` (300, 1200 ms) after registration and after every batch, and reports whatever
  the native watcher missed. A workspace switch drops every app watch.
- **Symlinks** (`files.symlink` capability): `files.symlink` / `files.removeSymlink` require the
  manifest's `symlinks` scopes to cover the link path and its folder to be real under the root;
  remove unlinks only a symbolic link, never following it.
- **`files.reveal { path, projectId? }`** (`files.read`) — `path` may be `""`; main checks it exists
  and is outside `.pomade` (by real path), then delegates (`requireExists`). A method the kit knows
  that `host-api.ts` neither handles nor lists in `DATA_METHODS` answers `unknown-method`.
- **`git.reveal { path, projectId? }`** (`git.read`) — `path` must be absolute (`invalid-params`
  otherwise); main resolves it and the workspace root with `fs.realpath` and takes the
  workspace-relative root (`host-api-data-core.ts#revealRepoRoot`) — a missing path or one outside the
  workspace is `not-found` — then delegates with `root` on the call.
- **Pickers.** `files.pickFolder` is delegated (the renderer resolves `root` from a project id) and
  comes back through `apps.pickFolder`, where main re-checks the session, the capability and both
  paths, then loops the native dialog until the real choice is a folder inside the root.
  `files.pickFile { under?, extensions? }` is served by main directly (frame-only), looping until the
  choice is a file inside `under`, outside `.pomade`, with an allowed extension. Cancel → `null`.
  `globalThis.__pomadePick` answers both under test ([test-hooks](./test-hooks.md)).

## Delegated calls

Main gates and validates, checks the disk (`tabs.openFile`: a file; `tabs.openTerminal`: a folder; `pictures.show`: no folder),
normalizes `tabs.openLink`'s `url` (`checkWebLink`: http/https only),
then answers `apps.call` with `{ delegate: AppDelegatedCall }`; the bridge serves it with
`modules/apps/delegated-calls.ts#serveDelegated` and posts the outcome. For `project.getSettings`,
`project.setSettings`, `tabs.openApp`, `tabs.update`, `overlay.open`, `panel.show`, `screen.open`, `groupRow.setCount`, `workspaceRow.setCount`, `workspaceRow.get`, `notices.post` and `notices.withdraw` main puts the **calling**
app's id on the call, never a param.

- `files.reveal` — the target project (below), or `__workspace__` when `path` lies outside the target
  project's folder (`revealProject`); the renderer hydrates and switches to it and hydrates its
  side-panel selection, expands a collapsed side panel, then `reveal-store.reveal(path, projectId,
  { expand: true })`: `SidePanel` brings Files forward and `FileTree.revealPath` expands the
  ancestors and the folder itself, selects and scrolls to the row.
- `tabs.openFile` — the target project (below), hydrated and switched to unless the call stays put;
  `useTabsStore.openDocByPath`. When the project is in front, the tab takes the keyboard focus through
  `jump-store.focusTab(tabId, 'start' | 'focus')` (`'focus'` when a tab already showed the file); the
  editor's `EditorController.focusStart` puts the caret at the document's start (raw: past the
  frontmatter, `bodyStartOffset`). With an overlay open the request waits for its close
  (`useOverlayStore.focusOnClose`).
- `tabs.openLink` — the target project (below); `web-links.ts#linkPlace(url)` reads the setting, then for
  `pomade` the project is hydrated and switched to unless the call stays put, and
  `openLinkAt(url, place, projectId)` opens the browser tab there; for `default-browser` it goes to
  `app.openExternal` and no project moves. The outcome waits for the hand-over.
- `panel.show` — an icon the user set to open a tab (`appPlacement` `opens: 'tab'`) has no panel: `not-found`,
  nothing changes. Else, in the active project: hydrates its side-panel selection, records `route` (when
  given) for the strip key `app:<appId>/<icon>` in `side-panels/app-panel-routes.ts#useAppPanelRoutes`
  (runtime only, per icon — one panel frame per icon), selects that key (`useSidePanelStore.select`)
  and expands a collapsed side panel — a strip-icon click minus its tab. `SidePanel`'s `AppPanel`
  passes the recorded route in its `AppFrameRequest`: a frame mounted by the call opens at it (main's
  `openFrame` lets `request.route` override the icon's panel route), a mounted one is navigated
  (`FrameBridge.setRoute` → `route.changed` when it differs from the route Pomade last sent). No
  focus moves: nothing is focused, and a hidden element never had it. Then the project comes in front
  of an app's screen (`setActiveProject(active)`).
- `screen.open` — refused (`invalid-params`) unless the caller `isShown()` (a hidden frame never takes
  the window); an unavailable app → `not-found`. `useScreenStore.open(appId, screen, key, route)`
  (`stores/screen-store.ts`, runtime only): one `ScreenFrame` per `screenFrameId` =
  `<appId>/<screen>/<key>`, created at `route ?? ''`, else kept and its `route` set only when given and
  different; it becomes `shown`. `ScreenHost` (inside `App`'s `project-columns`, absolutely over the
  icon strip, side panel and main) mounts a frame per `ScreenFrame` and keeps it, hidden with
  `visibility: hidden` when not shown — the columns under a shown screen are hidden the same way, so
  neither side loses size or scroll position — and focuses the shown frame (`focusAppFrame`). A kept
  frame's new route goes through `FrameBridge.setRoute`. `FrameBridge.isShown` reads
  `checkVisibility({ visibilityProperty: true })`. When the screen is that of the app's `groupRow` and `key`
  a top-level group that shows the row (`group-rows.ts#groupRowShownFor`),
  `useRevealActiveProject.ts#revealGroupRow` unfolds the group and scrolls the row, its header above it,
  into view — at once when the row is there, else after the render that draws it.
- `apps.open` — refused (`invalid-params`) unless the caller `isShown()`, for a tab and a screen alike; an
  app gone since main's check → `app-absent`; a tab page's unknown project → `not-found`. Then the
  functions `tabs.openApp` and `screen.open` themselves run (`openTabPage`, `openScreenPage`) for the
  named app. A tab page without `projectId` takes the caller's `home`, and stays put for a tab frame.
- `groupRow.setCount` — once the workspace is loaded, `projects-panel/group-rows.ts#setGroupRowCount`: the
  kit's `groupRowGroupProblem` against `useWorkspaceStore.groups` (no group → `not-found`, a sub-group →
  `invalid-params`), then the mark `row:group-app:<groupId>/<appId>` from the source `app:<appId>`
  (`marks-store`; `count: 0` removes it) — so it clears with the app's strip badges when the app
  reloads (`apps-store`'s `appsWithStaleBadges`). `ProjectsPanel` drops the marks of groups that stop
  taking a row (`withoutStaleGroupRows`). A click on a group row is no call: the panel runs
  `useScreenStore.open(appId, groupRow.screen, groupId)` itself.
- `workspaceRow.setCount` — `projects-panel/workspace-rows.ts#setWorkspaceRowCount`: the mark
  `row:workspace-app:<appId>` from the source `app:<appId>`, cleared as above.
- `workspaceRow.get` — once `app-settings-store` is hydrated, `{ hidden }` from
  `appPlacement[appId].workspaceRow`. `platform-events.ts` watches the same setting and publishes
  `workspaceRow.changed { hidden }` to that app alone.
- `screen.close` — refused unless the caller has a `screenId`; answered, then
  `useScreenStore.close(id)` on the next task (the frame unmounts; `shown` clears when it was in front).
- **Leaving a screen.** `useWorkspaceStore.setActiveProject` always calls `useScreenStore.leave()`
  first, the same project included — so every "show the project" path (a project row, Cmd+T,
  Cmd+Shift+T, `showProject`, `panel.show`, `agentTabs.show`, comment delivery, a background agent's
  "Show tab") calls it unless it stays put. While a screen is `shown`, Cmd+W does nothing, the
  Projects panel draws no active row (`tree-context` `shownProjectId: null`), and
  `terminals-store.handleAttention` counts no tab as in front. `AppOverlay` is mounted twice —
  `where="panes"` in `PaneHost`, `where="screen"` in `ScreenHost` — and renders only in the place in
  front; the panes one closes the overlay when the place changes.
- `browsers.take` / `useSignIn` — only while the calling frame is shown; `modules/agent-pages/hand-over.ts` shows the page (a popup of
  the calling screen, else its tab), and calls `agentPages.take` / `useSignIn` (this one first: a refusal shows nothing). A `handle` that is not the key's open browser
  shows nothing. `tabs.openBrowser` — `agent-page-tabs.ts#openAgentPageTab`; a project that is gone gives the Workspace project.
- `popups.*` — refused unless the caller has a `screenId`; `modules/apps/popup-calls.ts#servePopups`
  checks a terminal item's tab (none → `not-found`; not a terminal or agent tab → `invalid-params`),
  applies the kit's pure change (`openPopups`, `closePopups`, `arrangePopups`, `forgetPopups`) to the
  screen frame's `PopupsModel` in `stores/popups-store.ts` (runtime only; one model per screen frame,
  dropped with it) and answers `popupsState` of it. Every change of a model reaches its screen frame
  as `popups.changed` (`onPopupsChanged`, registered by `AppFrame` on the screen surface;
  `FrameBridge.sendPopups`), once per distinct state. `PopupLayer` (one per `ScreenSlot`, over the
  frame, `pointer-events: none` but on its popups) measures the frame into the store, lays the
  popups out with the kit's `layoutPopups`, and turns the user's moves into the same kit changes.
  A popup's body is the tab's own pane: `PaneSlot` renders its pane through a portal into a
  detached body element and appends it to the host `pane-lend-store` lends (`lend(tabId, el)` /
  `giveBack`), else to its pane — the same xterm or editor, moved, never remounted; a lent pane
  counts as visible. A file's tab: `startPopups` keeps one per wanted file — the project's own tab
  for the path, else `openDocByPath(owner, path, { inPopup: true })`, a hidden **popup's own tab**
  (`DocTab.inPopup`) — and closes it when no popup wants it (unhides it when dirty). Owner:
  `ownerProjectOf(path)`, the deepest project whose `rootPath` holds it, else `__workspace__`. A
  terminal tab that closes leaves every model (`dropGoneTerminals`).
  A **view** (T-414) has no tab: its popup is a frame without a background, `pointer-events: none` but
  on the header. A `Rim` behind it, clipped to the column minus the view's rectangle (`popupsState`
  `views`, the numbers the app hears), takes the pointer on the edge and in the gaps. A view's box that
  mounts or comes in front focuses the screen frame (`focusAppFrame`). Its "Open in project" is
  `delegated-calls.ts#openAppPage(appId, page, home)`: `checkAppPageOf` against the app's manifest, then
  the same `openTabPage` / `openScreenPage` as `apps.open`, always in front.
- `pictures.show` — main refuses an overlay session, runs the kit's `checkShowPictures` and stats each path
  (`host-api-data.ts#requirePictures`: a folder is `io-error`, a missing file passes). The renderer
  refuses a frame that is not visible (`FrameBridge.isShown()`), then calls `showPictures`
  ([renderer](./renderer.md)) with a `returnFocus` that focuses the calling `<iframe>`.
- `git.reveal` — the target project (below; unknown → `not-found`); `root` must be a repo of the
  git-state snapshot (`loadGitState()`), else `not-found`; the Workspace project shows it when the repo
  is not in the target project's `reposInScope` (`gitRevealProject`). The renderer hydrates and
  switches to that project and its side-panel selection, expands a collapsed side panel, selects
  `GIT_PANEL`, then `git-panel-store.revealRepo(projectId, root)`: the project drills into the repo, so the
  panel shows the repo's view — the one its row opens — whatever the number of repos in scope.
- Target project = `params.projectId ?? home.id` (a store project or `__workspace__`, else
  `not-found`); the renderer hydrates and switches to it, then `tabs-store.openDocByPath` or
  `terminals-store.newCommandTerminal(projectId, { cwd, command?, title? })`. `home` is the
  `ProjectRef` the caller's bridge hands `serveDelegated` as the default project
  (PLATFORM rule 9): `FrameBridge` passes the frame's own project — a tab frame's tab's, resolved now
  by `ownProject()`, so a moved tab follows — and the active project for a panel or overlay frame;
  `socket-bridge.ts` passes the Workspace project. A call from a tab frame that names no project
  (`stayPut`) hydrates its target but does not switch: `showProject(projectId, stayPut)`,
  `openAppRoute(…, stayPut)` and `agent-tab-calls.ts#serveAgentTabs(…, stayPut)` leave the project in
  front in front. `files.reveal` and `git.reveal` still switch (their effect is the display).
  `project.getActive` and `host.info` keep reporting the active project, from `ctx.activeProject`.
- `project.activate` (`tabs.open`) — main validates `{ projectId }` only (a string) and delegates; the
  renderer resolves it with `targetProject` (a store project or `__workspace__`, else `not-found`) and
  calls `showProject`: hydrate the project's tabs, then `workspace-store.setActiveProject` unless it is
  active already. No tab store action, so the project's own active tab shows; the switch is not a
  user pick, so `useRevealActiveProject` reveals the row (T-311).
- `project.create` (`project.create`) — main (`host-api-data.ts#callProjectCreate`) checks the params by
  the kit's `checkProjectCreateParams`, then the folder on disk: a `new` one must not exist (`lstat`) and
  its nearest existing folder must be a folder whose real path is inside the workspace and outside
  `.pomade` (`requireRealAllowed`); an `existing` one must be a folder (`requireKind`, real path checked
  the same way); `git` on an existing folder `git-ops.ts#folderInfo` reports `inside` another repository
  is `invalid-params`. It delegates the checked params (`CheckedProjectCreate`); the renderer waits for
  `workspace-store` to be hydrated, refuses by the kit's `projectCreateRefusal` against the store's
  projects and groups, then runs the New project dialog's steps (`projects-panel/new-project.ts`):
  `fs.createDir` for a new folder, `newProject` → `workspace-store.addProject` (not made active;
  `platform-events.ts` raises `project.created`), `startRepository` when `git`. A failed first commit is
  the answer's `gitProblem` (the `GitFailure` message).
- `project.list` = `modules/apps/project-list.ts#buildProjectList` (the Projects panel walk), served
  once `workspace-store` is `hydrated` — asked earlier, it waits (`delegated-calls.ts#workspaceLoaded`).
  Each group's and project's `icon` from `modules/apps/project-icons.ts#loadIcons`: `Group`/`Project`
  `icon` (emoji, or a `lib:` id → `icon-library` SVG, `tint: true`) over `image` (read with
  `fs.readDataUrl`, drawn to a 128 px canvas cropped to its middle, `toDataURL('image/webp', 0.9)`,
  kept per path for the run; a failed read is retried next time and answers `null`).
- `project.getSettings` / `setSettings` — `Project.appSettings[appId]`, merged by the kit's
  `mergeProjectSettings`, capped at `PROJECT_SETTINGS_MAX_BYTES` (65536), written through
  `workspace-store.updateProject`; an emptied entry is dropped. `project.getAgents` / `setAgents` —
  `Project.visibleAgents` (`__workspace__` answers `['*']` for get, `invalid-params` for set).
- `project.getScopeFolders` / `addScopeFolder` / `removeScopeFolder` are **not** delegated: main serves
  them (`main/app-scope-folders.ts`) on `ProjectState.appScopeFolders` ([types](./types.md)), the
  caller's app id on each entry. The project must be in `workspace.json` (a save waiting for its
  debounce counts; `__workspace__` is `invalid-params`); the path goes through the kit's
  `scopeFolderPath(path, workspaceRoot)`; the list logic is `main/app-scope-folders-core.ts`.

## Git state for apps

`git.getState` / `git.watch` / `git.unwatch` (capability `git.read`) are delegated and served by
`modules/apps/git-calls.ts` from `git-state-store`: scope root `''` for an absent projectId or
`__workspace__`, else the project's `rootPath`; repos = `appRepos(snapshot, scopeRoot)` = the kit's
`gitReposInScope` (nearest enclosing repo always included) + `toAppRepo` (documented fields only).
Watches are per frame session (ids `g<n>`, dropped with the session) and post `git.changed` only
when the scope's repos differ from what they last delivered.

Tickets: E-027, E-029, E-030, T-236, T-241, T-243, T-244, T-245, T-246, T-320, T-324.
