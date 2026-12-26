---
doc: docs/contracts/test-hooks.md
audience: engineers
holds: every environment variable and global the app honours for tests and diagnostics — storage redirects, dialog stubs, tuned intervals, test-mode behaviour, main and renderer globals, menu triggering
kind: reference
---

# Test hooks

None of these is product surface: product code never reads a renderer test global, and every
main-process hook below is inert in a normal run.
Every global below is typed for specs
in `e2e/fixtures/globals.ts` — a hook added here is declared there too.

## Environment variables read by main

**Main inputs.** A Pomade exports `POMADE_*` variables to its terminals, backends and commands
(`POMADE_HOME`, `POMADE_WORKSPACE`, `POMADE_TAB_ID`, `POMADE_PROJECT_ID`, the client identity —
[HOST-API](../HOST-API.md) §2), and a Pomade started from one of them inherits them. The main process
therefore never reads them: its own configuration comes from `POMADE_MAIN_*` variables (and
`POMADE_ALLOW_STABLE_WORKSPACE`), which no Pomade exports (`src/main/main-inputs-core.ts`). First thing
at start (`main-inputs.ts#takeInputs`) it:

- takes its inputs out of its environment and drops every other inherited `POMADE_*` but its test
  hooks (`POMADE_TEST_*`, `POMADE_DEV_APPS`, `POMADE_BUNDLED_APPS`, `POMADE_PICK_ROOT`,
  `POMADE_PICK_PATH`), so no terminal, backend, command or login item it starts inherits either; the
  host record's launch env (`host.json`) carries the inputs and the hooks;
- drops the other flavor's command folder from `PATH` — a dev Pomade `~/.pomade/bin`, the stable one
  `~/.pomade-dev/bin` (any spelling, case-insensitive);
- refuses a `POMADE_MAIN_HOME` or `POMADE_MAIN_USER_DATA` at or inside the other flavor's home or user
  data folder (a dev Pomade: `~/.pomade`, `…/Application Support/Pomade`; the stable one:
  `~/.pomade-dev`, `…/pomade-dev`): a line on stderr, exit 1, before anything is written.

A dev Pomade also refuses the installed Pomade's workspace — a root whose realpath is the realpath
of what `~/.pomade/workspace` names, from `POMADE_MAIN_WORKSPACE` or `app.json` alike: a line on
stderr, exit 1, before the workspace is claimed — unless `POMADE_ALLOW_STABLE_WORKSPACE=1`.

| Variable | Effect |
|---|---|
| `NODE_ENV=test` | Test mode: the clipboard is a per-process in-memory string; `app.openPath`, `app.showItemInFolder`, `app.openExternal` record instead of acting (globals below); the window is **unobtrusive** — activation policy `prohibited` (macOS never makes the app active, no Dock icon) / `skipTaskbar`, every window `focusable: false`, opacity 0, shown with `showInactive()` and parked 1 px on-screen in the display's far corner, no backgrounding — so test mode never calls `show()` / `focus()` / `moveTop()`; the quit confirmation is bypassed; commands, the Pomade home, the rc file and always-on backends are off unless their own inputs are set. An input that names the Owner's real place — `~/.pomade`, `~/.pomade-dev`, `~/Library/Application Support/Pomade*`, `~/Library/LaunchAgents`, a shell rc file in the home folder or `$ZDOTDIR/.zprofile` (`src/main/owner-paths.ts#isOwnersPath`) — is refused: logged on stderr and treated as unset. |
| `POMADE_TEST_ACTIVATE=1` | Normal activating window behaviour in a test run (debugging; no spec uses it). |
| `POMADE_TEST_QUIT_CONFIRM=1` | Opt a test run **into** the quit confirmation. A spec that leaves the app alive under it must quit-then-close (`app.close()` would re-raise the dialog). |
| `POMADE_MAIN_WORKSPACE=<abs>` | Use this workspace root; skip the picker. `npm run test-build` sets it to `~/pomade-test-ws`. |
| `POMADE_MAIN_BACKGROUND=1` | A background start: Pomade never activates itself. The window is shown with `showInactive()` and ordered behind the other apps' windows (`blur()`), at its normal place and opacity; the quit confirmation shows in the window without `restore()` / `show()` / `focus()`. A window the Owner reopens from the Dock shows as usual. Everything else is the normal build's. With `NODE_ENV=test` the window stays test mode's unobtrusive one — opacity 0 before it is shown, parked off-screen after — and only the reveal (`showInactive()` + `blur()`) and the quit confirmation are the background start's. Agents start the test build with it: `POMADE_MAIN_BACKGROUND=1 npm run test-build`, and stop it with SIGTERM to that command or Ctrl+C — a stop signal quits without the confirmation, and the command ends once Pomade has ([ipc-app](./ipc-app.md) §"Quit pipeline"). |
| `POMADE_TEST_BUILD_FLAVOR=stable\|dev` | With `NODE_ENV=test`: Pomade runs as the stable or the dev build — the local-history folder (documents §"Local history") and the perf folder ([perf-log](./perf-log.md)); otherwise packaged = stable, unpackaged = dev. |
| `POMADE_MAIN_USER_DATA=<abs>` | Redirect user data (`app.json`, recovery, local history, notices queue, app state, keys, the socket) — tests never touch real user data. Without it an unpackaged run uses `<appData>/pomade-dev` and the packaged app Electron's default. Under test it is required: without it, or set to the Owner's real folder, Pomade quits at start (exit 1). |
| `POMADE_PICK_ROOT=<abs>` | Stands in for `workspace.pickRoot`'s dialog (read on every call). |
| `POMADE_TEST_ALERT_ANSWERS=<JSON array>` | With `NODE_ENV=test`: seeds `__pomadeAlerts.answers` (below) — for an alert shown before a spec can reach main, such as the workspace lock's at start. |
| `POMADE_TEST_PICK_ANSWERS=<JSON array>` | With `NODE_ENV=test`: seeds `__pomadePick.answers` (below) — for a picker shown before a spec can reach main, such as the workspace lock's "Choose another workspace…" at start. |
| `POMADE_PICK_PATH=<abs>` | Stands in for `fs.pickImage`'s dialog (read on every call). |
| `POMADE_MAIN_HOME=<abs>` | This Pomade's home (`bin/`, `workspace`, `host.json`) instead of `~/.pomade` / `~/.pomade-dev`. Under test the only home (none without it). |
| `POMADE_MAIN_SHELL_RC=<abs>` | The rc file the PATH line goes in. Without it under test there is none: the Settings row is hidden. |
| `POMADE_ALLOW_STABLE_WORKSPACE=1` | A dev Pomade may open the installed Pomade's workspace (refused otherwise, above). |
| `POMADE_MAIN_LAUNCH_AGENTS=<abs>` + `POMADE_MAIN_LAUNCHD_PREFIX=io.github.dd-voronov.pomade.test.<random>.` | Where always-on backends' plists go and their label prefix. Under test both are required and the prefix must start with `io.github.dd-voronov.pomade.test.`, else always-on backends are off. Pomade records both in `<userData>/run/launchd.json`, which `pomade apps remove`/`unlink` read (under test only a test prefix). A spec boots its labels out in teardown. A launchd job cannot read `~/Documents`, so the always-on spec runs Pomade from a temp copy. |
| `POMADE_DEV_APPS=<path-or-url>[;…]` | Dev-link apps for one run without touching `app-links.json`: a build folder (absolute, or relative to the launch cwd) or `http://localhost:PORT`; the id comes from the manifest. Highest precedence. Conformance fixture: `e2e/fixtures/apps/hello/`. |
| `POMADE_BUNDLED_APPS=<abs>` | The bundled-apps folder (a packaged Pomade uses `<resourcesPath>/bundled-apps`). |
| `POMADE_TEST_EVENT_LOG=<file>` | With `NODE_ENV=test`: every platform event appended as one JSON line, synchronously (the only witness of events published while Pomade quits). |
| `POMADE_TEST_AGENT_PAGES=<JSON>` | With `NODE_ENV=test`: `{ max?, sites? }` — how many agents' pages may be open at once, and websites that are a server on this Mac (`{ "shop.example": 4431 }`, host → loopback port). The connection guard meets such a name at a public address; every other public name leads nowhere. |
| `POMADE_TEST_POWER_LOG=<file>` | With `NODE_ENV=test` Pomade never keeps the Mac awake; its hold (`main/power.ts`) is a line in this file instead: `hold` when macOS would be asked, `release` when let go. While `<file>.refuse` exists a new hold is refused. |
| `POMADE_TEST_WORKSPACE_LOAD_DELAY_MS=<n>` | With `NODE_ENV=test`: the window's workspace load (`workspace.get`) answers N ms late, so a spec meets a window whose projects are not loaded yet — a socket client connected before `pomade.ready`. Per launch only, never suite-wide. |
| `POMADE_TEST_WATCH_LOSS_MS=<n>` | Simulated native watcher loss: every in-workspace watch descriptor, and the notice queue's watcher, hears nothing for its first N ms and drops an event for a path it heard less than N ms before. Per launch only, never suite-wide. |

**Read by `pomade` and `pomade-git`** — the variables a Pomade's terminal or command shim sets,
which a command reads as the Pomade it serves (`src/git-core/pomade-homes.ts#commandHome` /
`commandUserData`): `POMADE_HOME` (the home), `POMADE_USER_DATA` (the user data), `POMADE_WORKSPACE`
(the workspace) and, for `pomade path`, `POMADE_SHELL_RC` (the rc file). A home or user-data folder
that is the other flavor's is ignored: a source checkout's command without `--stable` targets the dev
Pomade even with an inherited `~/.pomade`; with `--stable`, and the commands a packaged Pomade ships
(`pomade-homes.ts#builtFlavor`), the stable one even with an inherited `~/.pomade-dev`. Under test `pomade` takes
`POMADE_USER_DATA`, `POMADE_HOME` and `POMADE_SHELL_RC` only as set, never the Owner's real place,
and refuses a command that needs one without it.

**Tuned intervals** (`src/main/test-tuning.ts#tunedMs`): a positive number of milliseconds replaces
the production value; unset, empty or invalid ⇒ production, byte-identical behaviour.
`playwright.config.ts` exports the suite's values (`e2e/fixtures/timing.ts`) into every launch; a spec
opts one app back to production by setting the variable to `''`.

| Variable | Production | Interval |
|---|---|---|
| `POMADE_TEST_POLL_MS` | 1000 | session-watcher poll |
| `POMADE_TEST_SNAPSHOT_IDLE_MS` | 2000 | scrollback snapshot idle debounce |
| `POMADE_TEST_CONFIG_DEBOUNCE_MS` | 500 | config-store write debounce |
| `POMADE_TEST_LOCAL_HISTORY_DEBOUNCE_MS` | 1500 | local-history quiet window |
| `POMADE_TEST_LOCAL_HISTORY_MAX_WAIT_MS` | 20000 | local-history max wait |
| `POMADE_TEST_LOCAL_HISTORY_PRUNE_DELAY_MS` | 30000 | first local-history prune |
| `POMADE_TEST_PERF_INTERVAL_MS` | 60000 | performance log line (a quarter of it, at most 5 s, is the window's answer deadline) |
| `POMADE_TEST_PERF_PROFILE_MS` | 10000 | profile capture length |
| `POMADE_TEST_SESSION_BIND_WINDOW_MS` | 30000 | session (re)bind window, both ways, and its expiry to Unbound |
| `POMADE_TEST_SESSION_CLOSE_DELAY_MS` | 60000 | "Finish and close session": from the end of the answering turn to the closed tab |
| `POMADE_TEST_LOCAL_HISTORY_CAP_BYTES` | the setting `localHistoryCapMb` | size cap of the texts' snapshot store (bytes, not ms); set, it overrides the setting |
| `POMADE_TEST_LOCAL_HISTORY_PICTURES_CAP_BYTES` | the setting `localHistoryPicturesCapMb` | the same for the pictures' store |
| `POMADE_TEST_MACHINE_ID` | a hash of the hardware id | the name of this Mac's folder in local history's packs (`machine-id.ts`; not ms): another value is another Mac |

`SUBMIT_TIE_MS` has no hook — the tie window is product semantics.

**Made-up devices.** `POMADE_TEST_FAKE_MEDIA=1` (under `NODE_ENV=test`) gives pages Chromium's made-up camera and
microphone, never the Mac's. Under test Pomade never asks macOS for them.

**Screenshots.** `POMADE_TEST_SHOTS=<dir>` is read by the e2e specs, never by the app. Unset, no spec takes a
screenshot; set, each spec saves its review screenshots in `<dir>/<spec file name>/` (helper:
`e2e/fixtures/shots.ts`).

**Shells.** Every e2e run sets `ZDOTDIR` to a folder of its own (`e2e/fixtures/leftovers.ts`), so the shells an app
under test opens read no rc file of the user's and write no command into their history; each worker has its own
history file there. A spec that needs an rc file passes its own `ZDOTDIR`.

## Main-process globals (read with `electronApp.evaluate`)

| Global | Holds |
|---|---|
| `__pomadeOpenedUrls`, `__pomadeOpenedPaths`, `__pomadeRevealedPaths` | what `app.openExternal` (and `browser.openFileOutside`), `app.openPath`, `app.showItemInFolder` were asked under `NODE_ENV=test` |
| `__pomadeCopiedPicture` | the PNG bytes `pictures.copy` was last given under `NODE_ENV=test`; the clipboard stays as it was. While it is set, `app.clipboardMayHoldAssets` answers true |
| `__pomadeNativePastes` | how many times `app.nativePaste` was called under `NODE_ENV=test`; no paste is sent, a spec dispatches its own event |
| `__pomadePick` | `{ answers: (string \| null)[], requests: { defaultPath, message, extensions? }[] }` — under test the Host API folder and file pickers, `fs.pickAssetsFolder` and the workspace lock's "Choose another workspace…" folder dialog take the next queued answer (absolute path, or `null` = cancel; none queued = cancel) and log each request; created on first use, seeded from `POMADE_TEST_PICK_ANSWERS`. The app-facing description (shape of an answer, re-open on a refused path) is [HOST-API](../HOST-API.md) §2 "Testing hooks" |
| `__pomadeAlerts` | `{ answers: string[], shown: { message, detail?, buttons }[] }` — under test every native alert (`windows.ts#showAlert`: the workspace lock's two, [ipc-workspace-and-files](./ipc-workspace-and-files.md) "The workspace lock", and a sign-in window's questions) takes the next queued answer, a button label, and logs what it showed; none queued, or a label the alert lacks, answers its cancel button. A real alert never opens under test. Created on first use, seeded from `POMADE_TEST_ALERT_ANSWERS`; setting it replaces queue and log |
| `__pomadeTheme` | `{ set(theme: 'light' \| 'dark'), get() }` — sets the theme apps are told about (`theme.changed`), under test |
| `__pomadeNameIndex`, `__pomadeNameIndexRewalk()` | name-index stats (`builds`, `patches`, `watching`, `lastBuildMs`, `files`, `dirs`); force a re-walk |
| `__pomadeDocWatch` | `{ dirs }` — descriptors the open-doc watcher holds |
| `__pomadeOutsideWatch` | `{ size }` — outside-mount watch descriptors |
| `__pomadeMacPtySample` | under `NODE_ENV=test`, set by a spec: `{ used, pool, holders?: { name, pid, count }[] }` stands in for the perf log's sample of the Mac's PTYs and for the `lsof` read of their holders, so a spec drives the low-terminals warning without using up real PTYs ([perf-log](./perf-log.md) "The Mac's PTYs"); unset = the real reads |
| `__pomadeTreeReads` | under `NODE_ENV=test`, every folder `fs.tree` / `fs.treeOutside` read, in order (assign `[]` to reset) |

## Renderer globals (read with `page.evaluate`)

| Global | Holds |
|---|---|
| `__pomadeStores` | `{ useTabsStore, useWorkspaceStore, useWorkspaceUiStore, useTerminalsStore, useAppSettingsStore, useMountsStore, useAppsStore, useAgentLiveStore, useNoticesStore, useSettingsStore, showPictures, waitsToComeBack }` — for setup the UI does not cover; `waitsToComeBack(tabId)` is true while a tab of an earlier run waits to come back |
| `__pomadeEditorSelectionFrom()` | the visible editor pane's selection start (`-1` = none); used by `waitCaretRegistered` before a spec's first keystroke |
| `__pomadeEditorLinkResolve[tabId](text)` | whether a doc line's text holds a resolvable link |
| `__pomadeTermLinks[termId]`, `__pomadeTermLinkResolve[termId](token)` | terminal link scan; whether a token resolves to a link (no routing) |
| `__pomadeTermProvideLinks[termId](rowText)` | runs the real link provider on the buffer row holding `rowText`: each link's `{ target, startY, endY }` |
| `__pomadeAttachedBuffer[tabId]()` | an attached tab's whole buffer as text |
| `__pomadeCaretTrace` | ring of caret-restore trace entries (diagnostics) |
| `__pomadeRenderCounts` | per-component render counts (dev diagnostics) |
| `__pomadeWheelReportFactor` | set by a spec: overrides `MOUSE_WHEEL_REPORT_FACTOR` (wheel reports per xterm report while a program has mouse reporting on); `1` hands the wheel back to xterm's own one-report path |
| `__pomadeAgentStartMaxMs` | set by a spec: overrides `START_MAX_MS` (30 s), how long a started agent may show neither its input box nor a dialog before its first words are dropped |

## The window's focus

A test window never takes the system's focus and counts as focused (`windowFocused`). A spec that means it to be
away emits the event on the window: `app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('blur'))`,
then `'focus'`.

## Menu accelerators

Synthesized key events do not reach native menu accelerators, so e2e clicks the real menu item:
`electronApp.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('<id>').click())`
(ids in [ipc-app](./ipc-app.md) §"events"). That covers menu item → IPC event → renderer; only the
OS keystroke dispatch is untested. Quit paths are driven from main:
`app.evaluate(({ app }) => app.quit())` and `BrowserWindow.getAllWindows()[0].close()`.

Tickets: T-036, T-078, T-098, T-134, T-177, T-243, T-245, T-246, T-273, E-020, E-027, E-028.
