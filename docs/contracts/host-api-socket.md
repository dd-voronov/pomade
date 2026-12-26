---
doc: docs/contracts/host-api-socket.md
audience: engineers
holds: the Host API socket — listening, handshake and keys, socket sessions, the window's half of delegated calls, with-Pomade and always-on backends, the app-to-app broker, app commands and the Pomade home, the PATH line, platform commands
kind: reference
---

# Host API — host side, socket, backends, commands

App backends and command-line commands reach Pomade over a unix socket that carries the same Host
API as frames, through the same `host-api.ts#call`. App-facing contract: `docs/HOST-API.md` §2–§3.
Protocol from `pomade-kit/protocol` (`socket.ts`: `PLATFORM_CLIENT_ID` = `'pomade'`,
`SOCKET_PATH_MAX_BYTES` 103, `encodeLine` / `createLineDecoder`, `FRAME_ONLY_METHODS`,
`POMADE_ENV`, `HOME_FILES`, `HostRecord`); the client side is `pomade-kit/node`.

## The socket (`main/host-socket.ts`)

- `startHostSocket(userData)` in `whenReady`, before `reapLeftoverBackends()` and the registry's
  first scan: `<userData>/run/pomade.sock` (folder 0700, socket 0600). A path over 103 bytes, a live
  socket already there (another Pomade with the same user data, probed by connecting) or a listen
  error → logged, socket off, Pomade runs on. A stale file is removed first.
- **Quit.** `closeHostSocketToNewClients()` at the start of `will-quit`: closes the server, removes the
  file synchronously, destroys connections not yet welcomed, and any later `hello`; calls for the window,
  pending ones too, answer `not-ready`. Welcomed clients are served on until `stopHostSocket()`, which
  destroys every connection once the backends have exited.
- **Connection.** One JSON message per line (a line over 16 MiB destroys the connection), each
  parsed with `parseAppMessage`, handled in order. No welcoming `hello` within 5 s → closed.
- **Handshake.** `negotiate(hostApi)` (mismatch → `reject` with the version reason), then
  `authenticate(client: { appId, key, role })`: the app must be hosted (after
  `app-registry.appsScanned()`) or be the platform client (role `command` only); role `backend` only
  for an app declaring a backend, role `command` only for an app declaring commands; the key must
  equal `<userData>/app-keys/<id>` (constant-time compare) — else `reject` `unauthorized`. A welcomed
  app client becomes a `host-api.ts` session `socket:<n>` with target `{ surface: role, route: '' }`;
  a second `hello` ends the first session. `welcome = { hostApi, pomadeVersion, appId, surface:
  role, route: '', project: <active project> }`. A `command`'s `hello` may carry `client.tabId` /
  `client.projectId`: main reads them off the raw message with the kit's `commandTabOf` (the
  kit's parser keeps only the identity) and keeps them on the connection as its `origin` (never for a
  backend); every `notices.post` it delegates carries that `origin`.
- **Calls.** Before `welcome`: `not-ready`. Platform client: `host.info`, `apps.call`,
  `agents.liveIn`, `notices.post`, `notices.withdraw`; anything else `capability-denied`. App client:
  `FRAME_ONLY_METHODS` → `capability-denied`; else the frame path with
  `{ activeProject }`. `key` messages are ignored.
- **Backend-only.** `BACKEND_ONLY_METHODS` (`work.report`, `power.hold`, `power.release`) from a session whose surface
  is not `backend` → `capability-denied` (`host-api.ts#call`).
- **Sink.** `files.changed`, `state.changed`, bus events and broker `request`s are written as protocol
  messages; a backend's `strip.setBadge` goes to every window as `apps:badge`.
- Seams: `sendEventToSession(sessionId, event)`, `socketSessionsOf(appId)`,
  `onBackendSession(listener)` (a backend's connection opened or ended), `currentActiveProject()`,
  `hostSocketPath()`.

## Sessions (`host-api.ts`)

`Session { appId, target, sink: SessionSink, owner: WebContents | null, watches, bus }` — a frame
(`owner` = its window) or a socket client (`owner` null). `SessionSink { alive(), filesChanged,
stateChanged, badge, event, request }`. Exported for the socket: `call`, `openSession`,
`closeSession`. Each session opens one bus connection; a frame subscribes `project.changed` and
`theme.changed` at the handshake, a socket client only what it subscribes.

## The window's half (IPC)

```ts
apps.setActiveProject(ref: ProjectRef): Promise<void>   // every change; the first marks the window ready
apps.delegatedResult(requestId: string, outcome: AppCallOutcome): Promise<void>
apps.onServeDelegated(cb)   // EV 'apps:serve-delegated'  AppDelegatedServe { requestId, call }
apps.apiResponse(frameId, requestId, outcome): Promise<void>
apps.onApiRequest(cb)       // EV 'apps:api-request'      AppApiRequest
```

`modules/apps/socket-bridge.ts#useSocketBridge()` (mounted once) reports the active project and
serves each delegated call with `serveDelegated(call, WORKSPACE_REF, '')` — a socket client is in
no project, so every optional `projectId` (`files.reveal`, `git.reveal`, tabs, agent tabs, notices) defaults to the Workspace project;
a `notices.post` with an `origin` is posted from `commandProjectNow(origin)` ([events-and-notices](./events-and-notices.md) "`notices.post`").
Main sends `project.changed` to subscribed socket clients when the active project changes, waits up
to 10 s for the window's first report before serving a delegated call, and answers `not-ready` when
the window does not answer within 10 s.

## Keys (`main/app-keys.ts`, also used by the CLI)

`<userData>/app-keys/<id>`: 32 random bytes hex, folder 0700, file 0600, exclusive create
(concurrent issuers agree; an empty file is re-issued). Issued by `pomade apps install` / `link`, by
Pomade for every hosted app after each registry change, and for `pomade` at socket start;
`pomade apps remove` deletes it.

## With-Pomade backends (`main/app-backends.ts`)

- Manifest `backend: { entry, mode: 'with-pomade' | 'always-on', restartOnUpdate, update?, stopGraceMs? }`.
- **Reconcile** (serialized, on every registry change; restart all on workspace ready): wanted =
  every available app with `mode === 'with-pomade'` and a local folder, keyed by entry path +
  revision. A backend whose app is gone, or whose entry or revision changed, is stopped (and started
  again when still wanted). `reapLeftoverBackends()` (once at start) SIGTERMs processes a crashed
  Pomade left (`<userData>/run/backend-<id>.pid`, matched against `ps`). A held app
  ([host-api-frames](./host-api-frames.md) "Serving, discovery, installs") keeps its folder and
  revision, so an install of it changes nothing here.
- **Spawn**: `process.execPath <entry>` in the app folder, `env = clientEnv(id, 'backend')`, stdout
  and stderr to `<userData>/app-logs/<id>/backend.log` (rotated to `.1` past 2 MiB at spawn).
  `clientEnv(appId, role)` = `HOME USER LOGNAME SHELL PATH LANG TMPDIR TZ LC_*` from Pomade's env +
  `ELECTRON_RUN_AS_NODE=1`, `POMADE_APP_ID`, `POMADE_APP_KEY_FILE`, `POMADE_CLIENT`,
  `POMADE_APP_STATE` (`<userData>/app-state/<id>`, created), `POMADE_SOCKET` (while listening),
  `POMADE_KEEPER_SOCKET` (backends), `POMADE_HOME` (this Pomade's home, whenever it has one — so
  pomade-kit's `pomadeHome()` default, the stable `~/.pomade`, is never reached from a dev Pomade),
  `POMADE_WORKSPACE` (when a root is set). Pomade's own env holds no inherited `POMADE_*` and no other
  flavor's command folder on `PATH` ([test-hooks](./test-hooks.md) "Main inputs").
- An exit not asked for → restart after `min(1 s × 2^(crashes−1), 30 s)`; `crashes` resets when a run
  lasted ≥ 30 s. Stop = SIGTERM, SIGKILL after `stopGraceMs` of the manifest it was started under
  (`BACKEND_STOP_GRACE_MS` 3000 when it names none).
- **Order** (`app-stop-order.ts#stopCallersFirst`, pure): backends that stop together — a reconcile, a
  workspace switch, a quit — are told one after another along `calls`: each once every backend that reaches it
  has exited, members of a circle together; after 10 s (`STOP_ORDER_MAX_MS`) the rest at once.
  `stopAllBackends()` joins the quit drain, waits for backends a reconcile is still stopping too, and
  resolves after 22 s at most.
- **A stopping backend is still served.** `app-registry.ts#backendManifest(id)` is the app's manifest or,
  once the app is gone, the one its running backend was started under; `host-api.ts#call` for a backend's
  session and the broker use it.
- **`app.backend`**: `started` on the child's `spawn`, `stopped` on its `exit`.
- **Status** → `HostedApp.backend` (`AppBackendStatus`, [types](./types.md)); every status change
  (spawn, exit, a backend's socket session opening or closing) re-sends `apps:changed`.

## Always-on backends (`main/app-launchd.ts`)

- launchd agents in `~/Library/LaunchAgents`, label prefix `io.github.dd-voronov.pomade.app.`
  (packaged) / `io.github.dd-voronov.pomade-dev.app.` (dev); overridable by `POMADE_MAIN_LAUNCH_AGENTS`
  and `POMADE_MAIN_LAUNCHD_PREFIX`, which are required under test ([test-hooks](./test-hooks.md)).
- Reconcile on every registry change: for each available app with `mode === 'always-on'` and a
  local folder, write the plist when changed (`RunAtLoad`, `KeepAlive { SuccessfulExit: false }`,
  `ThrottleInterval 10`, `LimitLoadToSessionType Aqua`; env = `clientEnv` minus `POMADE_WORKSPACE`;
  log as above). Not loaded → `launchctl bootstrap`; loaded, and its plist text changed (environment,
  program) or its build stamp (`<userData>/run/always-on-<id>.stamp`) changed with `restartOnUpdate` →
  `bootout` + `bootstrap`; else left running. A plist whose app id the registry does not know at all is booted out and
  deleted. Quitting Pomade touches nothing.
- **`app.backend`** compares the pid `launchctl print` names with the one last seen: around a bootstrap and
  a bootout, when the backend's connection opens, and every 0.5 s for up to 25 s after it ends. A process
  already there at the first look is not told.

## Agents at work (`main/work-reports.ts`)

`WorkReports` (pure): `appId → { sessionId, agents }`, set by `work.report` (checked with the kit's
`checkWorkReport`), dropped by `endSession(sessionId)` from `closeSession`. `agents()` goes with every
`app:confirm-quit` ([ipc-app](./ipc-app.md) "Quit pipeline").

## Keeping the Mac awake (`main/power.ts`, `main/power-holds.ts`)

- `PowerHolds` (pure): `appId → { sessionId, reason }` and one `SystemHold { granted, stop }` for all of
  them. `hold(appId, sessionId, reason): Promise<boolean>` (false = refused: that app holds nothing and
  the next hold asks again), `release(appId)`, `endSession(sessionId)` from `closeSession`.
- The system hold is `powerSaveBlocker.start('prevent-app-suspension')`: a `NoIdleSleepAssertion`. Electron
  creates it on another thread and only logs a refusal, so `granted` waits until `pmset -g assertions`
  lists a new one of this process (2 s at most; a list that cannot be read counts as granted).
- `registerPowerEvents()`: `powerMonitor` `suspend` → `power.sleep`, `resume` → `power.wake`.
- Under test the hold is a line in `POMADE_TEST_POWER_LOG` ([test-hooks](./test-hooks.md)).

## Broker (`main/app-broker.ts`)

- Manifest `api: string[]` (methods the app serves) and `calls: string[]` (apps it calls);
  `callCycles(apps)` warns at install. Methods `api.serve` (a session offers its app's API — a
  backend is preferred over the latest registration) and `apps.call` (capability-free; the caller
  must list the target in `calls` unless it calls its own app or is the platform, and the method
  must be in the target's `api`). Errors `app-absent`, `app-not-responding`, `app-error`. `apps.open` does
  not go through the broker: it is a delegated call ([host-api-frames](./host-api-frames.md)).
- `callFromApp`, `callFromPlatform`, and `callAppApi(app, method, params?, timeoutMs = 2000):
  Promise<JsonValue | null>` — main's own reads of app APIs (null = absent, not responding or error:
  show nothing or fall back). `askAppApi(app, method, params, timeoutMs, noAnswer?)` is the same call with its whole
  outcome, for a call the user made; `noAnswer` hears `late` (the time ran out) or `gone` (the app went away). `respond` accepts only the session the request went to; a non-JSON
  value → `app-error`. `dropSession` withdraws a server and fails its pending requests.
  `onServingChange(listener)` hears an app's API become served or unserved.
- Every request carries `Caller { from, client }`: `client` is the kit's `clientKindOf(session.target.surface)`
  for an app's session, `command` for the platform client, `pomade` for `callAppApi` and `askAppApi`. The surface is set where
  the session is opened: a frame's by the window, a socket client's from its `role`, `backend` or `command`.
- A request to a frame goes out as `apps:api-request` and comes back through `apps.apiResponse`; to a
  socket session as a `request` line answered by a `response` line.

## Commands and the Pomade home (`main/app-commands*.ts`, `shell-path-line.ts`, `owner-paths.ts`)

- **Home**: `POMADE_MAIN_HOME`, else off under `NODE_ENV=test` (where the Owner's real home is refused —
  `owner-paths.ts`), else `~/.pomade` (packaged) / `~/.pomade-dev`; never the `POMADE_HOME` a
  Pomade terminal carries, and never the other flavor's home ([test-hooks](./test-hooks.md) "Main
  inputs"). Refreshed (serialized) on every registry change, on workspace ready, and once at
  start: `<home>/workspace` (`<root>\n`), `<home>/host.json` (`HostRecord`, 0600: how to launch this
  Pomade — packaged `/usr/bin/open -a <bundle>`, else this process's argv with its app path resolved
  against the folder it started in, and its `POMADE_MAIN_*` inputs, test hooks (a relative
  `POMADE_DEV_APPS` folder made absolute) and `NODE_ENV`, without `-r` / `--inspect` /
  `--remote-debugging-port` and never `ELECTRON_RENDERER_URL` — so it starts this Pomade from any
  folder, on the built renderer), and `<home>/bin/<name>`
  shims (0755, atomic, only when changed): every available app's commands by id order (first name
  wins; env `POMADE_HOME`, `POMADE_APP_ID`, `POMADE_APP_KEY_FILE`, `POMADE_CLIENT=command`,
  `POMADE_APP_STATE`; a held app's entry in its held build, with the entry under `<userData>/apps/<id>`
  as the fallback once that file is gone — `ShimSpec.fallbackEntry`), and Pomade's own `pomade` and `pomade-git` → the built `out/main/pomade.js` /
  `out/main/pomade-git.js` next to the main bundle (inside `app.asar` when packaged), run by
  `process.execPath` under `ELECTRON_RUN_AS_NODE=1` with `POMADE_HOME` and `POMADE_USER_DATA` set to
  this Pomade's — no Node or source checkout needed. A `bin/` file carrying the shim marker that
  is not wanted is removed; anything else is left alone. Command names: the app id or `<id>-…`;
  `pomade` and `pomade-git` are reserved.
- **A dev Pomade without a renderer**: started with no `ELECTRON_RENDERER_URL` (as the launch
  record starts it) and no built `out/renderer/index.html`, Pomade quits before its socket listens —
  code 1, the reason on stderr (`index.ts`, `app-commands-core.ts#rendererProblem`) — so a
  `launchPomade()` fails at once.
- Manifest `outsideWorkspace: string[]` (absolute or `~/…` paths an app uses) is shown at install and
  as a notice when a bundled update adds paths.
- **Terminals** get `PATH=<home>/bin:…`, `POMADE_HOME` and `POMADE_WORKSPACE` (`commandTerminalEnv`).
- **PATH line** (explicit action only — refresh never touches the rc file):

  ```ts
  commands.pathLine(): Promise<PathLineStatus | null>          // null: no home or no rc file
  commands.setPathLine(on: boolean): Promise<PathLineStatus | null>   // add (repointing another Pomade's line) / remove
  ```

  rc file = `POMADE_MAIN_SHELL_RC` (`bin/pomade`: `POMADE_SHELL_RC`; `owner-paths.ts#resolveShellRc`;
  under test never a real rc file), else off
  under test, else `${ZDOTDIR:-~}/.zprofile`. One marked line
  `[ -n "$POMADE_HOME" ] || export PATH='<bin>'":$PATH" # Pomade: …`; written only when changed.
  `pomade path install | remove | status [--stable]` uses the same functions.
- **Commands' target** (`src/git-core/pomade-homes.ts`, shared by `pomade` and `pomade-git` in
  every form): the flavor is stable with `--stable` or when the running file is inside a packaged
  Pomade (`builtFlavor`: under `…/Resources/app.asar` or `…/Resources/app`), else dev; home =
  `POMADE_HOME`, user data = `POMADE_USER_DATA`, unless the value is the other flavor's home or user
  data — then, like when unset, the flavor's own (dev: `~/.pomade-dev` / `pomade-dev`; stable:
  `~/.pomade` / `Pomade`).
- **`pomade projects [--json]`** (`src/cli/projects.ts`): workspace = `POMADE_WORKSPACE`, else
  `<home>/workspace`, else `app.json`'s `workspaceRoot`; lists `.pomade/workspace.json` projects
  (`{ id, name, root, path }`, by name then id). Works with Pomade closed.

## Platform commands on the socket

- `agents.liveIn { folder }` (capability `platform`, which no manifest can list): `folder` absolute,
  answered by `agentsReaching(folder, workspace root)` — agents at, below or above `folder` ([git-operations](./git-operations.md)
  §"In progress", "Agents live") — as
  `{ live, agents: LiveAgentEntry[] }` — each with `state?` and `terminalPids?` (kit `pomade-kit/protocol`), and `pids?` (`LiveAgent`,
  `shared/git-branches.ts`): the root processes of a session outside Pomade's terminals. Beside them `noFolderPids?`: the
  root processes of the sessions that change no folder, which are in neither `agents` nor `live`.
- `notices.post` from the platform client: `checkNotice`, then served in the window with `appId` =
  the call's `source` (an app id or a platform command like `pomade-git`), else `pomade`, and the
  connection's `origin`. `notices.withdraw` from it (`checkWithdrawNotice`) takes its `source` the same way.
- `host.info` answers `skills: []` for the platform client; for an app, `HostInfo.skills` =
  each manifest skill's folder (null for a dev-server link). Every client's `host.info` carries
  `startId` = `config-store.ts#pomadeStartId()`: one `randomUUID()` per main process, so the same
  over reconnects and workspace switches, new at every launch.
- A delegated `project.list` waits in the window until `workspace-store` is `hydrated`
  (`delegated-calls.ts#workspaceLoaded`): `rendererReady` is set at the window's mount, before the
  workspace config loads. With no workspace open the wait ends in the delegate timeout
  (`not-ready`, 10 s).

Tickets: E-027, E-028, E-031, E-032, E-034, E-042.
