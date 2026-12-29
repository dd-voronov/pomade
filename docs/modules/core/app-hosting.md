---
doc: docs/modules/core/app-hosting.md
audience: engineers, product
holds: how Pomade hosts apps — where apps come from (installed, bundled, dev-linked), disabling an app, the pomade command, app frames, state, routes, shortcuts, the overlay, theme; how it is built
kind: reference
---

# App hosting — app frames, their state, routes, shortcuts and the overlay

**Module:** `core` · **UI:** app tabs, app side panels, the app overlay, the "App unavailable" card · **Code:**
`src/main/host-api.ts`, `src/main/host-api-core.ts`, `src/main/app-registry.ts`,
`src/main/app-install-core.ts`, `src/main/app-disable.ts`, `src/main/app-quick-actions.ts` (an app's quick actions: [side panels](./side-panels.md)), `src/main/bundled-apps.ts`, `src/main/bundled-apps-core.ts`,
`src/main/app-state.ts`, `src/main/theme.ts`, `src/main/app-icon-tint.ts`, `src/shared/app-manifest.ts`, `src/cli/`,
`bin/pomade`, `scripts/bundle-apps.mjs`, `src/renderer/modules/apps/` (`delegated-calls.ts` serves the calls that need the window), `src/renderer/modules/side-panels/app-panel-routes.ts`, `src/renderer/stores/apps-store.ts`, `src/renderer/stores/screen-store.ts` (apps' screens; `modules/apps/ScreenHost.tsx` shows them), `src/renderer/stores/popups-store.ts` + `modules/apps/PopupLayer.tsx` + `modules/apps/popup-calls.ts` (popups over a screen), `src/renderer/stores/pane-lend-store.ts` ·
**unit:** `src/cli/pomade-next-start.unit.test.ts`, `src/shared/app-manifest.unit.test.ts`, `src/main/host-api-core.unit.test.ts`, `src/main/app-install-core.unit.test.ts`, `src/main/bundled-apps-core.unit.test.ts` (the plan and the outside-the-workspace notice),
`src/main/app-icon-tint.unit.test.ts`, `src/main/app-registry.unit.test.ts`, `src/cli/pomade-removal.unit.test.ts`, `src/cli/app-skills.unit.test.ts` (skills: the summary lines; install links nothing), `src/cli/pomade-path.unit.test.ts`, `src/cli/projects.unit.test.ts`,
`src/renderer/modules/apps/overlay-geometry.unit.test.ts` (the overlay's sizes, clamp and placement), `src/renderer/stores/screen-store.unit.test.ts`, `src/renderer/stores/popups-store.unit.test.ts`, `open-app.unit.test.ts`, `open-app-tabs.unit.test.ts` and `which-app-tab.unit.test.ts` (which tab an opening goes to), `app-shortcuts.unit.test.ts`, `frame-bridge.unit.test.ts` ·
**e2e:** `app-hosting.spec.ts`, `app-next-start.spec.ts`, `app-bundled.spec.ts`, `app-kit-hello.spec.ts`, `app-state.spec.ts`, `app-routes.spec.ts`, `app-tab-project.spec.ts`, `app-opens-other-app.spec.ts`,
`app-start-on-launch.spec.ts`, `app-shortcuts.spec.ts`, `app-frame-keys.spec.ts`, `app-overlay.spec.ts`, `app-overlay-open.spec.ts`, `app-overlay-geometry.spec.ts`,
`app-keyed-tabs.spec.ts`, `app-several-tabs.spec.ts` (main tabs side by side), `app-tab-set-route.spec.ts`, `app-panel-show.spec.ts`, `app-call-answered.spec.ts`, `app-clipboard.spec.ts`, `app-open-file-focus.spec.ts` (the overlay hands the focus to an opened file), `app-screen.spec.ts` (an app's screen), `app-group-row.spec.ts` (an app's group row), `app-workspace-row.spec.ts` (an app's row under Workspace), `app-popups.spec.ts` (popups over a screen), `app-disable.spec.ts`, `settings-apps.spec.ts`, `app-quick-actions.spec.ts` (a view with a tab of its own) ·
**Contract:** [HOST-API](../../HOST-API.md) §1, §2, §4 "Own tab", §4 `panel`, §4 `overlay`, §4 `screen`, §4 `groupRow`, §4 `workspaceRow`, §4 `popups`, §5, §8 · internal surface: [contracts/host-api-frames](../../contracts/host-api-frames.md)

## What it does

Pomade hosts separately built apps ([PLATFORM](../../PLATFORM.md)). Each app runs in
`<iframe>` frames served from `pomade-app://<id>/` and talks to Pomade only through the Host
API. One app bundle serves every frame it gets; a frame learns where it lives from its
`welcome` — the **surface** (`tab`, `panel`, `overlay`, `screen`), the strip icon it was opened for, the
**route** to render, and its **project**: a tab's own project (at first open, after a restart
and on a reload, whichever project is in front), the active project for a panel or overlay. A
keyed tab's frame also learns its **key** and **kind** ("Opening an app at a route"). A call
that names no project acts in the frame's project: a tab frame's opens its tab in the tab's own
project and leaves the project in front where it is, even while that project is behind another
(`files.reveal` and `git.reveal` still switch: they only show something); a panel or overlay
frame's acts in the active project; a screen frame belongs to no project and acts in the Workspace
project. A frame's sandbox is `allow-scripts allow-same-origin allow-forms`; the app's own origin
(`pomade-app://<id>`) is what keeps it from Pomade's window and DOM. The `<iframe>` carries
`allow="clipboard-write"`: any app frame (tab, panel, overlay) may put text on the system clipboard
(`navigator.clipboard.writeText` in a user gesture); reading is denied, and no other powerful
feature is delegated. Like every pane a frame is hidden, never unmounted; it is replaced only when
the app's files change (below).

## Where apps come from

The registry (`app-registry.ts`) lists every app Pomade can host, from three sources; an id found
in several takes the highest:

1. `POMADE_DEV_APPS` — `;`-separated build folders or `http://localhost:PORT` URLs, for one run
   (tests); each entry's id is its manifest's.
2. **Dev links** — `<userData>/app-links.json`, written by `pomade apps link`: a build folder, or a
   loopback dev server (`http://localhost:PORT` or `127.0.0.1`; nothing else is accepted).
3. **Installed apps** — `<userData>/apps/<id>`, written by `pomade apps install` and by the bundled
   install at start.

`<userData>/apps/` (recursively), `app-links.json` and `app-disabled.json` are watched; a burst of file events
becomes one rescan 150 ms later. An install, update, removal, (un)link or disabling takes effect without a restart:
main pushes the new list to the window, and an app whose manifest text, origin, icon colours or
files changed gets a new `revision`, which replaces its open frames, so they reload on the new
build. The exception is an installed app whose running version declares `backend.update: "next-start"`: all
of it — manifest, frames, commands and backend — stays on the build it runs, and the newest version
installed meanwhile takes over at Pomade's next start (HOST-API §2 "Backends"). The user's **Reload** (an app tab's menu, an app panel's `⋯`) replaces one frame the same
way: a per-frame reload count joins the frame's key (`frame-reloads.ts`). A dev link to a folder serves from that folder and shows a change at the next frame load
(files are served `no-store`).

An app is **available** when it is not disabled, its `manifest.json` parses and validates, its `id` matches the
install folder's name or the link's id, and its entry file exists (a dev-server link: its manifest is
fetched within 2 s). Otherwise (a disabled app aside, below "Disabling an app") it is listed with the reason — "The manifest's id … does not match
…", "The entry file … is missing", "The dev server at … is not reachable (…)", "Invalid manifest:
…" — and every surface it had shows the **App unavailable** card: the reason, the app id, where it
is installed or linked from, the hint "Pomade is unaffected. Reinstall with `pomade apps install`",
and **Retry**, which rescans at once. An unavailable app has no strip icons and no shortcuts; its
tabs stay and come back when it does; its entry in the new-tab menu is disabled with the reason on
hover. A dev-server link has no local folder, so it has no backend, no commands and no skill
paths.

`pomade-app://<id>/<path>` serves the app's build folder, traversal-guarded, with the file's MIME
type and `cache-control: no-store`; the scheme is `standard` and `secure`, so each app has a real
origin of its own, cross-origin to Pomade's renderer.

### Installed apps

`pomade apps install` copies the build into a fresh `<userData>/apps/.builds/<id>-<stamp>/` and
swaps the link `<userData>/apps/<id>` to it in one rename, so a watching Pomade sees the old build
or the new one, never half of one. A process started from a build (a backend, the app's keeper)
keeps its files when the app is updated or removed. A build no longer current is retired and
deleted once no process has a file, a mapped library or a working directory in it (`lsof`, at
Pomade's start and after each install or removal; when `lsof` cannot be read nothing is deleted).
An install leaves the app's key and state in place; a removal deletes the key and records the
version removed in `<userData>/app-removals.json`.

### Bundled apps

A packaged Pomade carries app builds in `Contents/Resources/bundled-apps/<id>/` (outside the asar,
so backends and commands run from real files). `bundled-apps.json` pins the app repos and tags the
release carries; `npm run dist:mac` runs `scripts/bundle-apps.mjs`, which clones each, builds it,
checks each folder's manifest id and fails the packaging on any miss. At start, before the
registry's first scan, `installBundledApps` plans one step per bundled app
(`planBundledInstall`):

| State | Step |
|---|---|
| removed by the user at this build's version or a newer one | not put back |
| not installed | installed |
| installed older, or with no readable version | updated |
| installed at the same or a newer version (an install by hand) | kept |

An install is the one `pomade apps install` does (a fresh build folder, the app's key, the removal
record cleared); the registry then links the app's commands, starts its backend and loads its
launch panel like for any install. Apps outside the bundle are left alone. One notice from source
`pomade` lists what was installed or updated ("2 apps installed with Pomade"; body "Installed:
Planner 0.1.0, Board 0.1.0"), and only when something was. A failure is logged and start goes on.
A dev Pomade has no bundled apps (`POMADE_BUNDLED_APPS` names a folder for tests).

## Disabling an app

The switch in Settings ▸ Apps ([settings](./settings.md) "Apps") turns an app off on this Mac, for every
workspace, and on again with everything kept (`window.pomade.apps.setDisabled`, `app-disable.ts`; contract:
[HOST-API](../../HOST-API.md) §2 "Disabling an app").

- **Where it is kept.** `<userData>/app-disabled.json` (`{ "disabled": ["<id>"] }`), by the app's id, so it
  survives a restart, an update, a dev link and a bundled install (`pomade apps install` and `link` say the app
  stays disabled). Removing its last copy forgets it: installed again, the app is enabled. An installed app
  that updates at Pomade's next start is not held on its old build while disabled: enabled, it runs the version
  installed last.
- **What ends.** It runs nothing: no frames, no launch panel, no backend, login item or keeper session, no
  commands, no shortcuts, and its key is refused on the socket ([app backends](./app-backends.md) "Disabling an
  app"). Calls to it and `apps.open` of it are `app-absent`, so a caller falls back as for an app that is not
  there; its agents' pages close; an open overlay or screen of it closes, and the project comes back.
- **What is left in the window.** No strip icon, group row, row under Workspace, + menu entry or badge. Only Settings lists it
  (name, version, icon — the one file `pomade-app://` still serves). Its open tabs stay and read "<App> is
  disabled" with **Open Settings**; a side panel that showed it gives way to Files. Enabling brings both back.
  Its scope folders stay stored and do not apply.
- **What is kept.** The build, the key, its state folder, its keeper's records of ended sessions, its
  placement, the group rows hidden for it, and every file it wrote.
- **An unreadable file** never means "nothing is disabled": the registry keeps the apps as they were (at start,
  none), posts one notice from `pomade` with the file's path ("Cannot tell which apps are disabled" — repair
  it, or delete it to enable every app), and goes on once it reads.

## The pomade command

`bin/pomade` runs `src/cli/pomade.ts` under the Mac's Node (type stripping; no build, no running
Pomade). It acts on files in the target Pomade's user data, which a running Pomade picks up through
its watchers; nothing in it talks to Pomade.

| Command | Does |
|---|---|
| `pomade apps install <build-folder>` | validates the manifest (every invalid field reported), requires the entry file and each skill's `SKILL.md`, prints the install summary, installs the build, issues the app's key, warns about a call cycle through the app, prints where each skill is and, when a dev link for the id exists, that it takes precedence |
| `pomade apps remove <id>` | removes the install, records the removal, revokes the key; "is not installed" otherwise |
| `pomade apps link <folder \| http://localhost:PORT>` | validates the manifest (read from the folder, or fetched from `<url>/manifest.json`), prints the summary, writes the link, issues the key |
| `pomade apps unlink <id>` | removes the dev link |
| `pomade apps list` | the user-data folder, installed apps (id, version, name; `[overridden by a dev link]`, `[disabled]`) and dev links (`[disabled]`) |
| `pomade path install \| remove \| status` | the `~/.zprofile` PATH line ([app backends](./app-backends.md) "Commands on PATH") |
| `pomade projects [--json]` | the open workspace's projects, from `<workspace>/.pomade/workspace.json` ([app backends](./app-backends.md) "Commands on PATH") |

The install summary names what the manifest declares: Host API, entry, icon, capabilities, strip
icons with their action, tab views, tab kinds, symlink folders, the launch panel, shortcuts (and "Shortcut conflicts —
Pomade wins, these do nothing"), skills, events, backend mode, API offered, apps called, commands,
paths outside the workspace, and top-level keys this Pomade does not support yet.

The command targets the dev Pomade (user data `pomade-dev`, home `~/.pomade-dev`); `--stable`
targets the stable one and is used only on the owner's explicit word. `POMADE_USER_DATA` and
`POMADE_HOME` override both; a Pomade's terminals and its `pomade` launcher set them to that
Pomade's. A value that is the other Pomade's is ignored: run without `--stable` in a terminal of the
installed Pomade, the command still targets the dev one. A Pomade run from a source checkout puts the launcher in its command folder; a packaged
Pomade ships `pomade-git` there and no `pomade`.

## Theme and design tokens

An app looks like Pomade, not like the Mac's appearance. Its `welcome` carries Pomade's **theme**
(its base, `"light"` or `"dark"`, and in `themeInfo` its id, name and colours) and every frame, shown or hidden, hears
`theme.changed` when it changes. The theme has one source in Pomade, `src/main/theme.ts` (`toldTheme`), driven by the app settings
`theme` and `themeBackgrounds`. A socket client's `welcome` carries it too. A frame that loads is not seen until its page has painted
in the theme (`frame-loading.ts`), at most 2 s; the surface under it shows until then. Apps get Pomade's design
tokens from `pomade-kit/tokens.css`, generated from `src/renderer/tokens.css` by
`scripts/kit-tokens.mjs` (a unit test fails while the pinned kit's copy differs), and the kit's
`followTheme(host)` puts the theme's base on the frame's root as `data-theme` and its colours over the tokens, so an app
needs no release for a new theme. A side panel's page that paints no background shows the theme's gradient and texture
behind it; a tab is solid.

## App state

Every app has one machine-local key/value store, `<userData>/app-state/<id>/state.json`,
shared by all its frames. An app stores small things there that must outlive a frame — the
view selected per project, pins, the day of its last morning summary. `state.set` resolves once
the value is on disk; every other frame of the app then receives `state.changed` with the key
and the new value, so a panel follows what a tab stored without polling. Keys are strings of at most 200 characters; values are plain JSON
(at most 1 MiB and 64 levels deep each); `null` removes a key. Reads and writes of one app are
serialised, and writes are atomic (temp file and rename). A state file that is not a JSON object is
an error, never silently replaced. The store survives app updates, Pomade restarts
and removing the app; each app sees only its own.

## Opening an app at a route

An app can open its own tab: "Open in full tab" from its panel, a chooser that opens a
project's board. It names a route and, optionally, a project; Pomade switches to that project
and focuses the tab (a tab frame naming no project opens it in its own project, without a switch). A notice's
click action (E-032) and an app shortcut with action `tab` open an app at a route through the same path.

**Main tabs.** An app tab with neither a strip icon nor a key is a main tab; a project holds any number of them.
The new-tab menu opens a new one every time, at the default view, right of the active tab; the app's line there
says how many tabs of the app the project has, icon and keyed ones included (nothing at none). **Duplicate
this tab** in the tab menu opens a main tab beside any app tab, at the same page.

**Which tab a page goes to** (`which-app-tab.ts`), without a key, in the target project:

1. A tab that shows the page already (its recorded route equals it; icon and keyed tabs count) comes in front.
   Of several, the one used last.
2. A page that is a view with a tab of its own (`tabViews[].tab`) is that keyed tab, opened or taken back to the page:
   the very tab the app's own `tabs.openApp` opens under the same key, never a second one.
3. A page that one of the app's strip icons opens in a tab of its own is that icon's tab — unless the user set
   the app's icon to open a tab ([side panels](./side-panels.md) "Where an icon shows and what it opens").
4. Else a main tab is navigated there in place — the app keeps running and is told the new route
   (`route.changed`): the calling tab when a main tab's own frame asks, else the main tab used last.
5. With no main tab open, a new one opens at the page.

In the background the same tab is chosen and nothing comes in front. "Used last" is the active tab, else the
latest in the project's activation order, else the last in the strip. That order lives as long as the run; the
active tab is saved, so after a restart it is the one used last.

**The tab's route.** Every app tab records the route it renders (`AppTab.route`; absent = the
icon's route, or `""` for a main tab) and keeps it across restarts. The recorded route moves when
Pomade navigates the tab and when the app reports that it navigated by itself (`tabs.setRoute`,
tab frames only): then Pomade records it, answers `host.info` with it and opens a reload there, and
sends no `route.changed` back. A later open finds the tab at that route, no longer at the one Pomade last
sent. A click on a strip icon names no route and only focuses the open tab, wherever the app moved it —
unless the user picked a tab view for the icon, which is a page like any other.

**Tab views.** A manifest may list views its icon's tab may open (`tabViews`: `id`, `title`, `route`;
[HOST-API](../../HOST-API.md) §1); the user picks one in Settings ▸ Apps, or for a quick action. One with `tab` has a
tab of its own: a link, a notice, a shortcut, a quick action and a strip icon at the view all go there by the rules
above, and no main tab is moved. A click on the view (an icon, a quick action) leaves that tab where the app is while it is
inside the view, as it leaves a main tab. The new-tab menu opens a main tab all the same.

**Keyed tabs.** `tabs.openApp` with a `key` opens a keyed tab: one per (app, key, project), whatever
its route, so an app opens as many as it needs (a run's output beside its main tab). A new one opens
right of the active tab; an open one is focused, navigated when its route differs and retitled when
a `title` is given. The tab has no strip icon; a page asked for without a key brings it in front when it is at
that page, and navigates it only when it is the own tab of the view there. Its title is
the app's `title` as given, else its **kind's** title, else the app's name (`kind` names an entry of
the manifest's `tabKinds`, which also gives the tab its image, else the app's icon). The frame
learns `key` and `kind` in its `welcome` and from `host.info`, and may retitle (`tabs.setTitle`) or
close (`tabs.close`) its own tab; the answer to `tabs.close` is posted before the tab goes. A title
the user gave (**Rename tab**) always wins over the app's; a title the app gave no longer follows the
manifest. A title the app gives marks the tab app-titled even when it equals the title the tab already
shows (`tabs.setTitle`, or `tabs.openApp` on an open keyed tab with a `title`), so a later manifest change of
the kind's title leaves that tab alone, while a tab the app never titled follows the manifest. With
`background` nothing comes in front. `tabs.update` changes an open keyed tab: its title, its red unread
dot (never on the tab in front; gone when the tab comes in front), `quiet` (the dot shows, but the project's
number leaves the tab out) and the `state` of what runs in it, kept for the run and drawn nowhere
(`app-tab-marks.ts`; spec `app-tab-marks.spec.ts`). A manifest that drops a kind keeps its tabs, with the app's icon and (unless the app or the
user titled them) the app's name. Key, kind, route and title persist across restarts.

## Showing the app's own side panel

An app brings its own side panel forward with `panel.show { icon?, route? }`, from any of its frames
— tab, overlay or panel, shown or hidden — and from none other: a backend or a command is refused
(`capability-denied`), and it needs no capability. It does what a click on the app's strip icon does,
minus the tab: the active project's side-panel selection loads first (so it cannot overwrite this
one), the panel of that icon is selected, and a collapsed side panel expands. `icon` names one of the
app's strip icons with action `panel` or `both` (default the first such icon); main resolves it against
the app's manifest (`panelShowIcon`) and answers `not-found` when there is none, so the window only
gets a valid icon id. The window refuses it, `not-found`, when the user set the app's icon to open a tab; an
icon the user hid in the project still shows its panel. Keyboard focus is not moved: an open overlay keeps the
keyboard and stays open, a call from a tab leaves focus in the tab.

A `route` is the panel frame's route afterwards. It is recorded per strip key
(`app:<appId>/<icon>`; one panel frame per icon, not per project) in `useAppPanelRoutes`, before the
panel is selected: a frame the call mounts opens at it (`AppPane`'s request `route` overrides the
icon's `panelRoute`), a mounted one is navigated and hears `route.changed` when the route differs from
the one Pomade last sent it. The route lasts for the run; after a restart the panel opens at its icon's
`panelRoute` (else `route`). Without a `route` the panel's route is left as it is. Contract: [HOST-API](../../HOST-API.md)
§4 `panel`; [host-api-frames](../../contracts/host-api-frames.md) "Delegated calls". Spec:
`app-panel-show.spec.ts`.

## An app's screen

An app's **screen** is a view of its own that takes the whole area beside the Projects panel —
Crew's Group Leader of a group. The app declares its screens in the manifest (`screens`, by id, each
with a title) and brings one in front with `screen.open { screen?, key?, route? }` from a visible
frame of its own (its active tab, shown panel, overlay or screen in front; a hidden frame's call is
refused): the icon strip, the side panel, the tab strip and the panes give way, the Projects panel
stays and draws no project row active. `key` gives a frame per key (a screen per group). Pomade opens
a screen itself only on a click on the app's group row or its row under Workspace (below); otherwise the
app's own frames do, or another app's (below).

The columns sit in one box (`App`'s `project-columns`), and `ScreenHost` lies exactly over it, so
neither moves: nothing jumps when the screen comes or goes. Both sides are hidden with
`visibility: hidden`, never unmounted or collapsed, so the project keeps its tabs, panel, frames,
sizes and scroll positions, and each screen frame — one per (app, screen, key), for the run — keeps
its own state: a screen opened again is the same document, navigated only when the call names a new
route. The shown screen frame takes the keyboard.

Any way a project comes forward takes the screen out of front: a click on a project row (the active
project's too), Cmd+T, Cmd+Shift+T, and every call that shows a project (`tabs.openFile`,
`files.reveal`, `project.activate`, `panel.show`, `agentTabs.show`, a notice's action) —
`setActiveProject` leaves the screen. A screen frame's calls that name no project act in the
Workspace project, its `welcome.project`. Behind a screen Cmd+W closes nothing, and an agent's
attention marks its tab unread (no tab is in front). An app's overlay opens over the screen, its
scrim dimming the screen's area, and closes when a project comes forward. `screen.close`, from the
screen frame, answers and then removes the frame; the project comes back. Screens are not kept
across a restart. Contract: [HOST-API](../../HOST-API.md) §1 "Screens", §4 `screen`;
[host-api-frames](../../contracts/host-api-frames.md) "Delegated calls". Spec: `app-screen.spec.ts`.

## Opening another app's page

An app brings a page of another app in front with `apps.open { app, page }`: a click on a Group Leader in
Agents shows Crew's screen for that group. A page is a tab of that app or one of its screens, written
with the params of that app's own `tabs.openApp` or `screen.open`, and what opens is what that call
would open, by the same code (`openTabPage`, `openScreenPage` in `delegated-calls.ts`): the same tab,
keyed tab or kept screen frame. A tab without a `projectId` goes where the caller's own would: the
caller's project from a tab, the project in front from a panel, the Workspace project from a screen.

- **Who may call it:** a visible frame of an app with the capability `tabs.open`. A hidden frame is
  refused for a tab too, though its own `tabs.openApp` works from there: a background app never puts
  another app in front of the user. Backends and commands are refused (`capability-denied`). The other
  app need not be in the caller's `calls`: opening a page reads nothing, and two apps may link to each
  other.
- **What is checked, in this order:** the page's form, the app, its manifest (the screen, the tab
  kind), then in the window the calling frame and the project. Main checks against the named app's
  manifest (`findApp`, `parseAppsOpenParams`). An app that is not installed or cannot be hosted now is
  `app-absent`. A refused call opens nothing and moves nothing.

Contract: [HOST-API](../../HOST-API.md) §4 `apps`; [host-api-frames](../../contracts/host-api-frames.md)
"Delegated calls". Spec: `app-opens-other-app.spec.ts`.

## An app's group row

An app with a screen per group declares a `groupRow` (`title`, `icon?`, `screen?` — default the first
screen; one without a screen makes the manifest invalid). Pomade draws it first in every top-level
group of the Projects panel ([groups and projects](../projects/groups-and-projects.md) "Apps' group
rows"); a click opens the app's screen keyed by the group's id (`screen-store.open`), and the row is
active while that screen is in front. The user hides the row per group, from the group's menu or in
Settings ▸ Apps. `groupRow.setCount { groupId, count }` — from any frame, shown or
hidden, or a backend or command — sets the row's number in one top-level group: main checks the
manifest declares a row, the renderer checks the group (none → `not-found`, a sub-group →
`invalid-params`) and sets a mark from `app:<appId>`, so the numbers clear when the app reloads, as its
badges do. Contract: [HOST-API](../../HOST-API.md) §1 "Group row", §4 `groupRow`. Spec:
`app-group-row.spec.ts`.

An app that opens the screen of its row in a group (`screen.open` with the group's id as `key`) takes the user to
that group: it unfolds in the Projects panel and the row comes into view.

## An app's row under Workspace

An app with one screen for the whole workspace declares a `workspaceRow` (`title`, `icon?`, `screen?`, as a
`groupRow`). Pomade draws it as a line of the Workspace row
([groups and projects](../projects/groups-and-projects.md) "The Workspace project"); a click opens the app's
screen without a key. `workspaceRow.setCount { count }` sets its number, a mark from `app:<appId>`, so it clears
when the app reloads. The user hides the line from the Workspace row's menu, for the workspace
(`appPlacement`); `workspaceRow.get` answers `{ hidden }`, and the platform event `workspaceRow.changed` tells
the app alone of each change. Contract: [HOST-API](../../HOST-API.md) §1 "Workspace row", §4 `workspaceRow`.
Spec: `app-workspace-row.spec.ts`.

## Popups over a screen

Over its screen an app opens **popups** (`popups.open`): a live terminal — the very terminal or agent
tab of its project, kept running — a file in Pomade's own viewer, so every file type Pomade shows
works, or a **view** of the app's own. There is a **main popup** in the middle (a terminal, a file, a view, or the
app's own card, which the app draws where Pomade reports it) and a **stack beside** it: the terminal first (one),
then the files and views in the order opened, one open,
the others rolled up to one line each with its own ×; a click on a line opens it in place. A divider
between the sides sets their widths; a header dragged sideways past a quarter of the area swaps
them; ⤢ lets one side take the whole area. The stack, the open item, the divider and the side are
kept per main popup (Crew's card by its key) for the run. The app sets the area the popups lie in,
clear of its own header, list and message box, and hears every change as `popups.changed` — Crew
hides its "Waiting on you" there; Pomade draws nothing of the app's.

Of a **view** Pomade draws the frame and the header: a word on the label and a title, both the app's, ⤢, × and,
when the app named a page of its own, "Open in project", which opens that page. The inside is a hole in
Pomade's layer (`PopupLayer.tsx`): the app draws there on its own screen, in the rectangle `popups.changed`
gives, and pointer, wheel and keys there are the app's. A view that opens, unrolls or comes back in front
gives the app's frame the keyboard; Esc typed there is the app's, and closes the view when its header has the
focus. While a header is dragged the frame moves empty, and the app draws the view at its new place after the
drop.

An **agent's page** (`{ kind: "browser", key }`) is Pomade's own view of a page the app's agent works on
([agent-pages-view](../browser/agent-pages-view.md)), labelled "Agent’s page". "Open in project" opens its tab.

A popup's body is the tab's own pane, moved into the popup while it shows there and moved back after
(`pane-lend-store`): the terminal keeps running, and its scrollback, the editor's undo and scroll
position stay. A terminal restored from the previous run and not brought back yet comes back when a
popup shows it, even if its project has not been opened since the restart: an agent resumes on its
session, a plain terminal gets its fresh shell. Only that tab: the project's other tabs still wait for
the project to be opened. "Open in project" (not shown for a group's session, which has no project — T-403) brings that tab's project forward with the tab active; back on the
screen, the popup holds it again. A file's popup is a tab of the project that owns it (else the
Workspace project): the open tab for the path when there is one, else a **popup's own tab**, in no
tab strip and never restored, closed with the popup — kept, in the strip, when it has unsaved
changes; "Open in project" puts it in the strip. Contract: [HOST-API](../../HOST-API.md) §4
`popups`; [host-api-frames](../../contracts/host-api-frames.md) "Delegated calls". Specs:
`app-popups.spec.ts`, `app-popup-revive.spec.ts`, `app-view-popup.spec.ts`.

## Calls are always answered

Every call a live frame makes is answered exactly once (`frame-bridge.ts`), however long main or
the window takes, whether the frame was just shown or hidden. A frame that sends `hello` again (a
reload) starts a new handshake; the calls still in flight from the old document are answered
`not-ready` before the new `welcome`, so a late answer never meets the id of a call the reloaded
document made, and a call whose renderer-side work had not begun is not done. A failure inside the
bridge is answered `io-error`; a handshake that throws is logged and leaves the frame without a
session (its calls answer `not-ready`) without stalling the ones after it. A frame that is gone
(its tab closed, its app updated) is answered nothing. Contract: [host-api-frames](../../contracts/host-api-frames.md) "Frame sessions and the gate".

## Start on launch

An app's panel normally loads the first time its icon is shown. An app that declares
`startOnLaunch` gets its launch panel — its first strip icon that fills the panel — loaded,
hidden, when Pomade starts (or as soon as the app is installed or linked). It can then compute
and set its badge, and do its first-run-of-the-day work, before the user opens it. Clicking the
icon shows that same running frame; nothing reloads. The install summary names the panel that
starts.

## Keys and app shortcuts

Pomade's shortcuts keep working while an app frame has focus, and each runs once. A menu
chord (Cmd+W, Cmd+B, …) the frame leaves unhandled goes straight to Pomade's menu; Cmd+Shift+B
never reaches the frame at all (Pomade takes it first). Every other Cmd/Ctrl chord the app did not
handle it forwards (never a modifier key alone, so an app cannot inject plain keystrokes), and
Pomade treats it as pressed in Pomade — the forwarded copy of a menu chord is dropped, so nothing
runs twice. An app can also declare
Pomade-wide shortcuts in its manifest — a chord of Cmd plus optional Ctrl, Alt, Shift and one
letter or digit. Such a shortcut works from anywhere: a terminal, an editor, Pomade's own UI, or
inside any app's frame; the keystroke goes to the app's action and never reaches the focused
pane; holding the chord does not repeat the action. A shortcut with action `tab` opens or focuses the app's tab at its route, like the app
opening its own tab; one with action `overlay` opens the app's overlay (below). Chords match the physical key, so they work with any keyboard layout.

Pomade's own chords win. A shortcut on a chord Pomade uses (Cmd+W, Cmd+S, the editor's
formatting keys, …) does nothing and is listed under "Shortcut conflicts" in the install summary;
when two apps declare the same chord, the app whose id sorts first keeps it.

## The overlay

An app's overlay shortcut — a quick-add form, say — opens a small frame of the app, 420 wide and
220 high to start, centred over whatever tab is active, under the same dimming scrim as Pomade's
in-pane dialogs. The scrim dims the pane area only; the tab strip, the Projects panel and the side
column stay undimmed, and the card is fixed in the window above all of them. In a narrow window the card is narrower than 420 (it keeps its 16 px margins). It works over a terminal, an editor or another app,
and the app does not need to have been opened. The frame takes the keyboard right away, so the user
can type at once; an input the app focused before its frame finished loading keeps focus (`focusAppFrame`
in `AppPane.tsx` re-focuses through the frame's window when the frame already has focus, which leaves
the app's focused element alone). Escape (pressed in Pomade, or forwarded by the frame), a click on the dimmed area, or the app itself (`overlay.close`, after saving) closes it,
and the keyboard goes back exactly where it was — the terminal prompt, the editor caret, the other
app's field — unless a file was opened meanwhile: when the overlay's app calls `tabs.openFile` for the
project in front (a quick-add form that opens the note it saved), the overlay keeps the keyboard until it
closes and then the opened editor tab takes it, with the focus the call gives it
([workspace data API](./workspace-data-api.md) "Opening tabs"); the last file opened wins
(`overlay-store.ts#focusOnClose`). Pressing the shortcut again while it is open just puts the focus back in it; another app's overlay
shortcut, or an `overlay.open`, replaces the open overlay and keeps the first open's focus target.
An overlay whose app becomes unavailable closes. Each open
starts a fresh frame, so an overlay keeps what it must remember in the app state.

The user moves it. A thin handle with a grip sits above the frame; dragging it moves the card
anywhere in the window below the title bar — over the pane area, the tab strip, the side panel, the
icon strip and the Projects panel — and Pomade keeps the whole card inside that area with a 16 px
margin (`overlay-geometry.ts`; the title bar stays the window's drag region). Where the user left it
is where that app's next overlay opens, whether it comes from the shortcut or from `overlay.open`
without an anchor or with `"center"`, until it is moved again; an open with `anchor: "panel"` ignores
the spot (below). The spot is window coordinates (`OverlayPosition`), clamped into the window as it is
at that open (a smaller window, another display); it is kept per
app, per workspace, on this machine (`overlayPositions` in `.pomade/state/workspace-ui.json`, a gitignored workspace file), and across restarts. The
frame keeps the keyboard while the card is dragged, and lets the pointer through while the drag
lasts so a release over the frame is never lost.

The app sizes it. A form that grows with its text asks for a height — in `overlay.open`, or with
`overlay.resize` from the overlay frame — and Pomade gives it between 120 px and 60% of the height of
the window below the title bar (never so tall that the card leaves its margins); the width stays 420.
The card grows downward from where it is and moves up only as far as needed to stay whole inside the
window.

The app can also open the same overlay from its own tab or panel — the Planner panel's **+**
opens its quick-add form over the active tab (`overlay.open`, at a route the app names). Only a
frame the user can see may do it: a tab in the background or a panel that is not shown is
refused, so an app never pops a form over the user from behind. The call may name an anchor:
`"panel"` names a place — the card opens beside the side panel (the pane area's top corner next to it;
the middle of the pane area when the side panel is collapsed), every time, whatever spot the user left
the app's overlay at; `"center"` (the default) names none, so the card opens at the remembered spot,
else in the middle of the pane area. Closing returns the keyboard to the frame that called `overlay.open`,
even when the keyboard was in another frame of the same app (the Planner tab) when the call came,
and `pomade-kit` puts it back on the very button that was pressed.

## Agent skills an app ships

An app can ship agent skills — folders with a `SKILL.md`, kept in the app's repo next to the
format they describe (Runner's job format, Agents' session format) and shipped in its build.
Pomade does not give them to agents. Installing the app checks each skill folder has its
`SKILL.md` and reports where the skill is in the installed build, with one plain line on how to
use it: *"Skill pomade-runner-jobs is at …/apps/pomade-runner/skills/pomade-runner-jobs. To give
it to an agent, copy or link this folder into the agent's skills folder."* A dev link to a build
folder reports the same, at the linked folder. Assigning skills to agents belongs to the Agents
app.

## Paths outside the workspace

An app that reads or writes outside the workspace — Agents reads the agents' session stores and
writes shell aliases — says so in its manifest (`outsideWorkspace`: `~/.claude/`, `~/.codex/`,
`~/.zshrc`). Pomade shows the list once, when the app is installed: `pomade apps install` prints
"Outside the workspace: …" in its summary, and a bundled app installed at Pomade's start gets a
notice "Outside the workspace — Agents uses ~/.claude/, ~/.codex/, ~/.zshrc" next to the install
notice. A bundled update that adds paths shows only the new ones ("now also uses"). The list is for
people to see what an app touches; Pomade does not fence the app in.

## Boundaries worth knowing

- Installing, linking and removing apps is a command-line act (`pomade apps …`); Pomade's window has
  no screen for it. Settings ▸ Apps lists the apps, places them and disables them. A packaged Pomade ships no
  `pomade` command, so there it runs only from a source
  checkout (aimed at that Pomade's user data with `--stable`). Tickets: T-254.
- Which apps a packaged Pomade has is its bundle plus what was installed by hand; a bundled app the
  user removed stays removed until a release carries a newer build.

Tickets: E-027, E-045, E-066, T-429, T-431, T-432, T-236, T-237, T-244, T-246, T-247, T-268, T-269, T-270, T-271, T-295, T-325, T-326, T-358, T-409, T-438.
