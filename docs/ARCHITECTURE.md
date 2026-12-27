---
doc: docs/ARCHITECTURE.md
audience: engineers
holds: the map of Pomade — what it is, the stack, the process model, the repo layout, git-core, the platform and apps, the data model and persistence, key flows, the design language
kind: reference
---

# Pomade — Architecture

**Pomade** (Project Management + Agentic Development Environment) is a personal macOS desktop app
and a **platform for separately built apps** for one user. It is the cockpit for running AI agents
(Claude Code, Codex, and specialized instances) across many projects inside one workspace, with
first-class project switching, persistent terminals, a doc editor and git.

Not a general IDE. No extension marketplace, no LSP, no debugger, no Windows/mobile. Terminals and
agents are *hosted*, not re-implemented.

This page is the map. Interfaces are in [CONTRACTS](./CONTRACTS.md), the index of the sub-docs in `docs/contracts/`; how each
feature behaves and is built is in `docs/modules/`; what apps code against is [HOST-API](./HOST-API.md).

## Stack

| Layer | Choice | Why |
|---|---|---|
| Shell | **Electron 44** | First-class `node-pty`; persistent PTYs are the core feature |
| Build | **electron-vite 5** (Vite 5 + TS 5.9) | Main / preload / renderer split, fast HMR |
| UI | **React 18 + TypeScript (strict)** | |
| State | **Zustand 5** | Simple per-slice stores |
| Terminal | **node-pty** (main) + **@xterm/xterm 6** (renderer) | What VS Code uses |
| Raw editor | **CodeMirror 6** | Any text format, highlighting by extension |
| Rendered MD editor | **Milkdown 7** (ProseMirror) | Markdown-native WYSIWYG; canonicalizes on save |
| Live MD editor | **CodeMirror 6** decorations (`cm-live.ts`) | Rendered-looking editing over the raw source; only typed bytes change the file |
| Git | system `git` via `execFile` | Zero deps, always the user's git |
| Shared logic | **pomade-kit** (git dependency pinned to a tag, bundled) | Host API protocol and manifest rules, event-bus core, frontmatter, terminal scanners, the keeper and its client — one implementation shared with the apps |
| Tests | **Vitest 4** (unit) · **Playwright** (`_electron`, e2e) | Pure logic in unit tests; acceptance against the real app. How to run them: the [README](../README.md) "Check it" |
| Packaging | **electron-builder** (mac dmg/zip) | The stable Pomade installs from the dmg; development runs from source with its own user data |

## Process model

```
┌─ Main process ──────────────────────────────────────────────┐
│ windows · config-store (.pomade JSON + app.json, atomic,    │
│   debounced) · the app menu and main-taken shortcuts        │
│ pty-manager (node-pty, keyed by termId — lives for the app's│
│   life; killed only by its tab closing, a workspace switch, │
│   a project deletion, or quit) · session-watcher            │
│ fs-service (tree, read/write, the outside-workspace doors,  │
│   native recursive fs.watch — one descriptor per root) ·    │
│   name index · frontmatter index · doc-watch (open docs)    │
│ agent-service (roster, session scan) · agents-live ·        │
│   agent-sessions (the agents app's sessions, via the broker)│
│ git: git-state (discovery + status) · git-service (diffs,   │
│   deleted files) · git-history · git-ops (preview → run) ·  │
│   git-operator · git-branches · git-runs — logic in         │
│   src/git-core/ (no Electron, shared with pomade-git)       │
│ recovery-store (unsaved edits, drafts) · local-history      │
│ app-registry · host-api (+ host-api-data: the gate, every   │
│   method) · host-socket (unix socket) · app-broker ·        │
│   app-backends · app-launchd · app-commands · bundled-apps  │
│ event-bus · notice-queue · attached-terminals · theme       │
└──────── typed IPC: window.pomade (contextBridge) ───────────┘
┌─ Renderer (React) ──────────────────────────────────────────┐
│ Projects panel (workspace → groups → projects) · icon strip + side │
│   panel (Files, Git, Notices, app panels) · TabStrip ·      │
│   PaneHost                                                  │
│ Panes: EditorPane (raw | live | rendered | table) ·         │
│   TerminalPane (xterm) · AttachedTerminalPane · AppPane     │
│   (iframe on pomade-app://<id>/, frame bridge) · CommitPane │
│   · ComparePane · ConflictPane · BranchPane · BrowserPane   │
│   (a page in a sandboxed <webview>)                         │
│ Overlays: quick peek, deleted-file view, app overlay,       │
│   modals (project, group, settings, agent mapping, Session history) │
└─────────────────────────────────────────────────────────────┘
```

### The one invariant that makes Pomade work

**Panes are hidden, never unmounted** — on project switch, tab switch and cross-project moves, app
frames included. `PaneHost` renders the panes of *all* projects keyed by tab id; only the active
project's active tab is visible (`display: none` for the rest), so xterm and editor instances and
their scrollback survive. PTYs live in main and are untouched by what the renderer shows: switching
projects is flipping `activeProjectId`.

**App restart.** PTY processes are gone; tab metadata is restored from `.pomade/state/`. When a
project is opened, its terminals that were live at quit are revived (a group's session at once, a tab
an app's popup shows when the popup shows it): a plain terminal gets a fresh
shell at its last directory with its scrollback replayed above a "session restored" divider and its
last command pre-typed (not run); an agent with a bound session id is resumed (`--resume <id>`). An
agent without a session, or one the disk cannot back, shows a dead pane with **Relaunch**. A project
never opened keeps its saved state byte-identical.

## Repo layout

```
src/
├── shared/                  # pure, cross-process (no Electron, no React)
│   ├── types.ts             # every cross-process type (contracts/types.md)
│   ├── ipc-api.ts           # CH / EV channel names, PomadeApi, ChannelMap
│   ├── app-manifest.ts      # Pomade's manifest wrapper over pomade-kit, user-data app layout, POMADE_SHORTCUTS
│   ├── paths.ts             # normalizeWorkspaceRelPath, canonicalRelPath, classifyScope
│   ├── ignore-names.ts      # walk ignore lists (watcher, indexes, repo discovery)
│   ├── settle.ts            # a watch's settle: re-check after a trigger until nothing new
│   ├── change-batch.ts      # a watcher's batch of changed paths: quiet window with a maximum wait
│   ├── recovery.ts · local-history.ts · doc-history.ts · doc-version.ts · compare.ts · text-change.ts
│   │                        # document models: recovery, snapshots, Document history rows, version tabs, comparisons
│   ├── project-sessions.ts  # a project's sessions out of the agents app's answer
│   ├── doc-comments.ts      # comments on a document: the review, its anchors, the message to an agent
│   ├── page-comments.ts     # which pages in the browser take comments, and what a review of one is keyed by
│   └── git-state.ts · git-history.ts · git-ops.ts · git-conflict.ts · git-branches.ts · git-runs.ts · git-glossary.ts
│                            # git models: snapshot, history, operations, conflicts, branches, run log, wording
├── main/
│   ├── index.ts             # app entry: user data, menu, service registration, start-up, quit pipeline
│   ├── exit-deadline.ts     # the watchdog that bounds Chromium's teardown after app.exit (3 s, then SIGKILL) and starts Pomade again when asked
│   ├── quit-reopen.ts       # when a Pomade asked to open during its quit starts again, and with what command (pure)
│   ├── ipc.ts               # defineHandler (handlers typed from PomadeApi)
│   ├── windows.ts · window-shortcuts.ts   # broadcast helpers, native dialogs and alerts; chords taken before the page
│   ├── config-store.ts      # .pomade/{workspace,settings,agents}.json, state/*.json, app.json; workspace switch hooks
│   ├── app-settings-files.ts # app settings: preferences / view state split, the build flavor (pure)
│   ├── workspace-lock.ts · workspace-lock-core.ts   # one Pomade per workspace: .pomade/state/instance.lock, the held-workspace alert, the wait for one that quits
│   ├── atomic-write.ts · ws-path.ts · test-tuning.ts   # atomic writer; the workspace-escape guard; tuned test intervals
│   ├── fs-service.ts        # fs.* IPC registration over the fs subsystem
│   ├── fs-shared.ts · fs-tree.ts · fs-ops.ts · fs-watch.ts · watch-scope.ts
│   │                        # path guards + bounded walk; tree walk; copy/move/trash + outside doors; watchers; a watch's scope reading
│   ├── doc-watch.ts · file-watch.ts   # the open-doc watcher (rule 8); watching single files by their folders
│   ├── name-index.ts · path-probe.ts · fm-index.ts · fm-values.ts
│   │                        # basename/stem index and its ranking; path probe; frontmatter index
│   ├── recovery-store.ts · discarded-copies.ts   # recovery copies and discarded drafts; byte copies of discarded files (user data)
│   ├── comments-store.ts    # the comments on documents (user data)
│   ├── local-history.ts · local-history-store.ts · local-history-scheduler.ts   # file snapshots (Apps/Pomade/local-history)
│   ├── local-history-pack.ts · local-history-loose.ts · machine-id.ts   # its packs; an older Pomade's files; this Mac's name in the packs
│   ├── perf-log.ts · perf-log-core.ts   # the performance log and profile capture (Apps/Pomade/perf)
│   ├── pty-pressure.ts · pty-pressure-core.ts   # the Mac's PTYs in use; the Workspace notice when they run low
│   ├── pty-manager.ts       # PTYs, zsh shim markers, busy/cwd/exec/attention, scrollback snapshots
│   ├── terminal-theme.ts    # what a terminal's programs ask about the theme, and the report of its change
│   ├── pty-spawn-leftovers.ts # closes the PTY fds node-pty's macOS spawn leaves open
│   ├── session-watcher.ts · codex-rollout.ts   # prompt-gated session attribution; a Codex rollout's identity
│   ├── agent-service.ts · agent-check-core.ts  # roster, session scan, command check
│   ├── agents-live.ts · agent-sessions.ts      # agents live in a folder; the agents app's sessions
│   ├── git-state.ts · git-service.ts · git-history.ts   # repo state; diffs and deleted files; history reads
│   ├── git-ops.ts · git-run.ts · git-discard.ts · git-operator.ts · git-branches.ts · git-runs.ts
│   │                        # the operation entry; rails; staging/sync/rebase/conflicts; the panel's branch reads (operations in git-core); pomade-git runs
│   ├── app-registry.ts · app-icon-tint.ts      # hostable apps, pomade-app:// scheme; icon tint check
│   ├── app-install-core.ts · bundled-apps.ts · bundled-apps-core.ts   # build folders, retired builds, removals, disabled apps; bundled installs
│   ├── app-disable.ts                  # disabling and enabling an app
│   ├── app-quick-actions.ts            # the calls behind an app's quick actions
│   ├── host-api.ts · host-api-core.ts · host-api-data.ts · host-api-data-core.ts · host-api-fs.ts
│   │                        # Host API sessions, gate, methods; pure decisions; data methods; fs error mapping
│   ├── app-state.ts · theme.ts · theme-rotation.ts   # apps' state files; the theme apps are told; themes take turns
│   ├── window-look.ts       # the window's colour, or its see-through material
│   ├── host-socket.ts · app-keys.ts · app-broker.ts   # the socket; per-app keys; app-to-app calls
│   ├── app-backends.ts · app-launchd.ts · app-launchd-core.ts   # with-Pomade and always-on backends
│   ├── app-stop-order.ts · work-reports.ts   # which backend stops first and how long all may take; the agents apps report at work
│   ├── power.ts · power-holds.ts   # apps keep the Mac awake; power.sleep / power.wake
│   ├── app-commands.ts · app-commands-core.ts · shell-path-line.ts   # command folder, home, host record, PATH line
│   ├── owner-paths.ts       # the Owner's real places outside the workspace; a test run refuses them
│   ├── main-inputs.ts · main-inputs-core.ts   # main's own POMADE_MAIN_* inputs, taken first; inherited POMADE_* dropped
│   ├── event-bus.ts · notice-queue.ts · notice-queue-core.ts   # the bus; the closed-Pomade notice queue
│   ├── browser.ts          # the browser: each <webview> locked, its keys and new windows, the session, page icons
│   ├── page-questions.ts · site-permissions.ts · file-grants.ts   # what pages ask the Owner; remembered permissions; picked files
│   ├── visited-pages.ts · browser-data.ts   # visited pages; Clear browser data
│   ├── page-script.ts · page-windows.ts   # Pomade's script in every page; sign-in windows
│   ├── page-comments.ts     # the kit's comment script in the pages that take comments, and its messages
│   ├── agent-pages/        # pages for agents in hidden windows: host/ the engine (copied, MIT), window-mark.ts which windows they are
│   ├── local-pages.ts · mime.ts   # html files as pages: the local-page:// scheme, its reading rules; file types
│   ├── page-files.ts        # what a local page was made from: changes to its files, the Editor's text it is served
│   ├── pictures.ts          # pictures: the pomade-picture:// scheme, copying one, the zoom of the focused one
│   ├── picture-restore.ts   # Restore of a picture: keep what is on disk, then replace it
│   └── attached-terminals.ts   # attached tabs following keeper sessions
├── git-core/                # git logic with no Electron, shared by main and the pomade-git command:
│                            #   repo-state, rails, lock, commit, sync, branches, landings, agent-processes, live-agents,
│                            #   run-log, command, branch-command, pomade-git (entry),
│                            #   pomade-homes (each Pomade's home and user data; what a command targets — also bin/pomade's)
├── cli/                     # the `pomade` command: bin/pomade runs it under Node type stripping, the built
│   │                        #   out/main/pomade.js (pomade-entry.ts) under Pomade's runtime
│   ├── pomade.ts · pomade-entry.ts   #   `pomade apps … / path … / projects`; the built entry
│   ├── app-skills.ts        #   app-shipped skills: SKILL.md check, install summary lines
│   └── projects.ts          #   `pomade projects`, Pomade running or closed
├── preload/index.ts         # exposes window.pomade (invoke / makeEvent / makeTermEvent helpers)
└── renderer/
    ├── App.tsx · main.tsx · tokens.css · global.css · backdrop.css   # shell, boot, design tokens, what is drawn behind the side areas
    ├── layout/              # PaneHost, TabStrip (+ tab and strip menus, tab details), ColumnDivider, QuitConfirm, WorkspacePicker
    ├── panes/registry.ts    # pane component per tab kind
    ├── components/          # shared primitives: ContextMenu, FindPanel, Popover, Modal, DialogShell, ConfirmDialog, CheckToggle, Tooltip, ScopeMark, fields
    ├── hooks/ · lib/ · dnd.ts · font-catalog.ts · dev/   # clamp hook, toasts, close guard; IPC error text; tab-drag marker; fonts
    ├── stores/              # shared zustand stores (contracts/stores.md)
    └── modules/
        ├── Projects panel/         # groups and projects, icons, rail, project/group modals
        ├── side-panels/     # icon strip + panel slot, strip model, built-in panels
        ├── filetree/        # the tree, mounts, file management, go-to-path, symlink popover
        ├── editor/          # EditorPane, raw / live / rendered / CSV engines, picture/ (the picture view and tab), find, links, recovery, save pipeline
        ├── comments/        # comments on a document: panel, box, session picker, strip, delivery to an agent tab, rounds, finishing and closing the session
        ├── terminal/        # TerminalPane, attached panes, "+" menu, links, Session history, unbound popover
        ├── git/             # tree marks, Git panel, commit / compare / conflict / branch tabs, Document history, operations
        ├── browser/         # PagePane (a file's Editor and page in one tab), BrowserPane: the bar, PageView (the one <webview> component), the page's menu and find, page icons
        ├── apps/            # AppPane, frame bridge, delegated calls, overlays, shortcuts, platform events, socket bridge
        ├── agents/          # agent-tab info and Host API calls
        ├── notices/         # notices panel, notice toasts, actions
        ├── perf/            # the window's half of the performance log; live terminal views
        └── settings/        # the Settings modal
bin/pomade · bin/pomade-git  # a source checkout's Node entry points (CLI; the built pomade-git command)
scripts/                     # smoke-scale, bundle-apps, kit-tokens, perf-report and other build/check scripts
e2e/                         # Playwright specs (e2e/<feature>.spec.ts) + fixtures (workspace, apps, timing); spec-times.json — what each spec is known to take
```

**`pomade-kit`** (`github:dd-voronov/pomade-kit#<tag>`, a devDependency) is bundled by
electron-vite — with its own dependencies (`js-yaml`, `@xterm/headless` and its addons) — into
main, preload and renderer, so the packaged app needs no `node_modules` for it:
`out/main/index.js` requires only `electron`, `node-pty` and Node built-ins; `bin/pomade` loads it
from `node_modules` under Node. It is the source of the Host API protocol (types,
`HOST_API_VERSION`, `METHOD_CAPABILITY`, `parseAppMessage`, `WORKSPACE_PROJECT_ID`, the
workspace-path rule, manifest validation, `resolveFrameTarget`, `readFrontmatter`), of the editor's
frontmatter logic (`splitFrontmatter` and the properties panel's block core), of the terminal output
scanners (`MarkerScanner`, `AttentionScanner`, `AgentStateScanner`), of the event-bus core, and of
the attach protocol and its client (`followSession`; the keeper itself, `pomade-kit/keeper`, runs in
apps' backends and the e2e test keeper, never in Pomade). Pomade imports `pomade-kit/protocol`,
`/frontmatter`, `/scanners` and `/node` directly and keeps no copies. Bumping the pin is a normal
change with the full gate.

## git-core and the `pomade-git` command

`src/git-core/` holds the git logic — discovery, a repo's state, the rails, the repo lock, commit,
catching up with the upstream, branches and worktrees — with no Electron dependency. Main uses it for the Git panel;
electron-vite also builds it into `out/main/pomade-git.js`, the `pomade-git` command, which runs
with Pomade closed (from Runner, a terminal, an agent). Both take the same per-repo lock (a file in
the repo's git directory). The command appends each result to a run log in Pomade's user data;
Pomade watches it for the repo rows and the badge. Details: `docs/modules/git/pomade-git.md`.

## Platform and apps

Pomade hosts apps built and released in their own repos (`pomade-planner`, `pomade-runner`,
`pomade-agents`). The platform/app split, the rules and the shared building blocks: [PLATFORM](./PLATFORM.md).
The contract apps code against: [HOST-API](./HOST-API.md).

- **UI.** An app's UI runs in an `<iframe>` served from `pomade-app://<id>/` — in a tab, a side
  panel or a small overlay — and talks to Pomade only through the Host API over `postMessage`.
- **One gate.** Main validates every call against the app's manifest capabilities and the
  workspace path rule; `<workspace>/.pomade/` is closed to apps. Calls on state the renderer owns
  (tabs, groups and projects, the git-state snapshot, notices, agent tabs) are validated in main and
  then served by the renderer.
- **Backends and commands.** An app may ship a backend — a Node process run on Pomade's own
  Electron binary — that lives with Pomade or stays on as a per-user launchd agent, and commands
  linked into Pomade's command folder. Both reach the same Host API over a unix socket in user data,
  identified by a per-app key.
- **Attached terminals.** An app's backend keeps terminal sessions in a keeper (`pomade-kit/keeper`)
  at a fixed per-app socket under user data. Attached tabs connect there and follow a session by
  reference `{ app, session }` — a serialized screen on attach, live output, input, resize — across
  Pomade restarts and keeper updates; the session runs on when the tab closes or Pomade quits.
- **Broker.** An app offers an API and calls other apps' APIs through Pomade, which answers
  "absent" or "not responding" when the target cannot serve. Pomade itself reads app APIs the same
  way (the roster, sessions, Runner's jobs) and shows nothing when an app does not answer.
- **Agent tabs.** Apps list the agent tabs (bound session, title, live state read from the agent's
  output), name or mark a session unnamed, and focus, launch or resume agents in tabs. The "+" menu's
  roster and the Session history button come from the agents app when it is installed, else from Pomade's own
  scan and Session history dialog. Every terminal knows its tab and project (`POMADE_TAB_ID`, `POMADE_PROJECT_ID`).
- **Events and notices.** Pomade publishes platform events (ready, projects, agent tabs changing and
  ending), apps publish their own, and every subscriber is a connection — a frame or a socket
  client. Apps post notices with a click action; notices posted while Pomade is closed wait in a
  queue folder.
- **Install.** `bin/pomade apps install` copies a build into its own build folder and points
  `<userData>/apps/<id>` at it (or dev-links it); the app appears without a restart. A release
  carries bundled apps (`bundled-apps.json`), which a packaged Pomade installs at start. Pomade works
  with zero apps.

## Data model

- **Workspace** — the folder picked on first launch, remembered in `app.json`; one at a time.
- **Group** — a visual bundle of projects, app-only (no folder); nests up to 4 deep (`parentId`).
  `{ id, name, description?, image?, icon?, parentId?, order, highlighted?, color? }`.
- **Project** — `{ id, name, groupId?, rootPath (workspace-relative), area?, description?, image?,
  icon?, visibleAgents, order, highlighted?, color?, appSettings? }`; `appSettings` holds hosted apps'
  per-project settings by app id. Deleting a project or group touches only `.pomade`, never files.
- **Workspace project** (`__workspace__`) — fixed at the top of the Projects panel, rooted at the
  workspace root, every agent visible; the project socket clients and the notice queue belong to.
- **Agent** — `{ id, name, command, kind: 'claude' | 'codex' | 'custom', configDir?, resolved, modes }`.
  Roster = the agents app's `roster.list` when it answers; else built-ins `claude` and `codex`
  (always) plus one agent per `<workspace>/Agents/<name>/` holding a `CLAUDE.md` (excluding
  `_shared` and any name containing "template"). Commands are checked in one interactive login zsh
  per roster build (first word, `whence`; only a definite "not found" is unresolved); an unresolved
  agent gets a warning badge and a mapping dialog whose override lands in `.pomade/agents.json`
  (it applies to Pomade's own roster; an answering agents app owns its agents' commands).
- **Tab** — per project: `doc` (path — absolute when outside the workspace —, mode raw | rendered |
  live, dirty; a version tab holds an earlier version) · `terminal` / `agent` (termId, cwd, status,
  agent and session facts) · `app` (app id, strip icon or route) · `commit` · `compare` · `conflict` ·
  `branch` · `attached` (a session reference) · `browser` (a web page's address; on a local html file the tab is that file's `doc`). Full shapes: `docs/contracts/types.md`.

### Persistence layout

```
<workspace>/.pomade/
├── workspace.json        # groups, projects, file-tree settings, identity — git-synced
├── settings.json         # app settings: the preferences — git-synced
├── agents.json           # command overrides / hidden agents — git-synced
├── assets/<id>.<ext>     # images copied in from outside the workspace
├── state/                # GITIGNORED (machine-local)
│   ├── <projectId>.json  # open tabs, active tab, reopen stack, mounts, side panel
│   ├── workspace-ui.json # collapsed groups, last active project, overlay positions
│   ├── view.json         # app settings: the view state — column widths and collapses, folds, view switches
│   └── scrollback/<tabId>  # a plain terminal's scrollback snapshot
├── worktrees/<repo>/<branch>  # Check out to a worktree, for repos no project holds (see below)
└── .gitignore            # written by Pomade: "state/"

<workspace>/Apps/Pomade/
├── local-history/        # file snapshots (packs/<machine-id>/, one Mac's each, and pictures/ alike; 7 days, a 256 MB cap each; its own .gitignore "*";
│                         #   skipped by path by watchers, indexes and the tree — shown only with ignored items)
├── perf/                 # the performance log: <day>.jsonl, one line a minute, and captured profiles
│                         #   (30 days; its own .gitignore "*"; skipped by path like local-history)
└── dev/local-history/ · dev/perf/   # the same, for a dev build
```

A project's folder gets `<project>/.pomade/worktrees/<repo>/<branch>` — Check out to a worktree's folders for
the repos it holds; kept out of `git status` by the holding repository's `info/exclude`, skipped by path like
local-history ([git-operations](contracts/git-operations.md) "In progress and branches").

Writes are atomic (tmp + rename) and debounced 500 ms, flushed on quit and workspace switch;
`settings.json` and `view.json` are written at once, one file per change, never the other.
Activating a workspace creates `.pomade/` and the active build's local-history store folder (before
the tree and the watchers start). Switching workspace switches the settings and the local-history store; a workspace without
settings gets the defaults. Local-history records are keyed by workspace-relative path, so a copy of
the workspace at another path keeps its versions.

Machine-local state lives in Pomade's user data (`~/Library/Application Support/Pomade`; an
unpackaged Pomade uses `pomade-dev`, so dev and stable never share it):

```
<userData>/
├── app.json              # the workspace root
├── Partitions/browser/   # the browser's session: sign-ins, cookies, site data
├── browser-permissions.json   # what each site may use
├── browser-visited.json   # visited pages, for the address field's suggestions
├── recovery/buffers/ · recovery/drafts/ · recovery/discarded/   # unsaved-edit copies; discarded drafts and files (7 days)
├── doc-reviews/          # the comments on documents, a file per document
├── doc-review-shots/     # the screenshots of areas drawn on pages, for those comments
├── git/runs.jsonl        # the pomade-git run log
├── zsh-integration/      # the generated zsh shim
├── apps/<id>             # installed app → its current build in apps/.builds/
├── apps/.builds/         # build folders; an earlier one stays while a process runs from it
├── app-links.json        # dev links
├── app-disabled.json     # apps the user disabled on this Mac
├── app-removals.json     # apps the user removed (a bundled app is not put back)
├── app-state/<id>/       # each app's own state (its keeper's records too)
├── app-keys/<id>         # per-app socket key
├── app-logs/<id>/        # backend logs
├── run/pomade.sock       # the Host API socket
├── run/keepers/<id>.sock # each app's keeper
├── run/backend-<id>.pid · run/always-on-<id>.stamp   # backend bookkeeping
└── notices/queue/        # notices posted while Pomade was closed
```

Pomade's home — the command folder `bin/`, the `workspace` pointer and `host.json` — is `~/.pomade`
(`~/.pomade-dev` for an unpackaged Pomade); worktrees default to `<home>/worktrees`.

What may live outside the workspace, and why: [PLATFORM](PLATFORM.md) rule 10 and "Storage outside
the workspace".

## Key flows

- **"+" button** (tab strip): *New terminal* (interactive login zsh, cwd = project root) · one entry
  per **visible** agent of the project → a PTY whose shell submits the agent's command once it is up
  (aliases resolve because the shell is interactive login zsh) · hosted apps.
- **Bulk tab actions** (tab-strip menu, current project): close all docs · close saved docs · stop
  all plain terminals · exit all agents (sends `/exit`, then reaps the shell and closes the tab).
- **Session history**: per project and agent, the provider's own store — claude-family
  `<configDir>/projects/<encoded-cwd>/*.jsonl` (built-in claude: `CLAUDE_CONFIG_DIR`, else
  `~/.claude`), codex `<CODEX_HOME or ~/.codex>/sessions/**` filtered by cwd. **Resume** starts an
  agent tab with `--resume <id>` (codex `resume <id>`). Gone from disk ⇒ gone from the list.
- **Quick peek** (`Cmd+Shift+G`): side-by-side merge view — saved vs unsaved for any doc, plus HEAD
  vs working and previous commit vs HEAD inside a repo.
- **Document history** (editor header, tree *Show history*, `Cmd+Shift+H`): a panel in the doc pane
  listing the current version (unsaved edits and the saved file), discarded drafts and git discards,
  local versions and the commits that touched the file (renames followed). A row opens a comparison tab or a version
  tab; Restore puts a version in as one undoable edit.
- **Git panel** (strip): repos in scope with uncommitted / unpushed / behind and the remote;
  Changes with staging; Not pushed; In progress (worktrees and branches main lacks, with live agents
  and sessions); History; operations through preview → run with safety rails; conflicts in a
  conflict tab.
- **Disk is truth** (rule 8): open docs are watched in every project; a file changed on disk while
  it has unsaved edits shows *"File changed since your edits"* with Compare, and nothing is
  overwritten silently. Unsaved buffers are copied to user data ~2 s after typing stops and restored
  after a crash; discarded edits are kept 7 days.
- **Create project**: modal (name, group, area, description, icon) and an explicit choice between
  an existing folder and a template (a workspace folder copied under a parent folder, default
  `Projects` when it exists); optional "Track with git".

## Design language

VS Code-inspired ergonomics (Projects panel → icon strip → side panel → tabbed main area), **14 themes**
(light and dark) over one layout. Tokens are CSS variables. `src/renderer/tokens.css` holds the
sizes, fonts and spacing, and the colours of the default theme, Diamond light; `src/shared/themes.ts` holds each theme's few seed colours and works out every colour
token from them (the kit's `tokens.css` is generated from the two: Diamond light and Diamond dark):

- Diamond light: `--accent: #4FB8D8` · `--accent-soft: #EAF6FA` · selection and badge tints from the accent
- Background `#FAFBFC`, panel `#F1F4F6`, borders `#E2E8EC`, text `#1F2933` / `#5A6B7A`
- Font: system SF Pro for UI; terminal and raw-editor fonts are user-configurable from a curated
  catalog (`font-catalog.ts`), default SF Mono. 13 px base, compact density.
- The theme is the app setting `theme` (this Mac's view state). The preload puts its tokens on the root
  element before the page is parsed, `renderer/theme.ts` when it changes; `main/theme.ts` gives the window
  its look, tells apps the theme (its base, `light` or `dark`, its id, name and colours) and answers the
  programs in terminals. Themes can take turns by themselves: `main/theme-rotation.ts` owns the clock
  ([ipc-app](contracts/ipc-app.md)).
- **Backgrounds.** Each theme has a gradient, a texture and see-through, each on or off, and a strength
  (`shared/theme-backgrounds.ts`: the defaults, and the app setting `themeBackgrounds` with what differs
  from them). They are drawn behind the side areas: the title bar, the Projects panel, the icon strip, the
  side panel and the tab strip. Everything else is opaque.
  - One element, `.backdrop`, draws them (`renderer/backdrop.css`): the page's stands in `index.html`, each
    theme preview has its own. `shared/backdrop.ts` makes the drawing, all of it in code, as CSS variables:
    in pixels from the bottom left corner, never stretched with the window. `putTheme` sets them with the
    tokens, so the first frame has them.
  - A side area's own colour is `--panel-veil` or `--bg-veil`, never `--panel` or `--bg`: part of the
    backdrop shows through it. With no layer on, a veil is the plain colour.
  - `themeTokens(id, background)` gives a theme's colours over a background: muted and faint text and git's
    colours correct themselves to its strongest point. `tokensInUse(settings)` gives the ones in use.
  - See-through is macOS's window material: `main/window-look.ts` puts it on the live window, with a clear
    window colour, only while the theme in use has it. A test window stays opaque.
