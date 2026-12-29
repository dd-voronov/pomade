---
doc: docs/HOST-API.md
audience: app developers and Pomade engineers
holds: the Host API contract between Pomade and the apps it hosts — manifest, install, transport, methods and events, hosting behavior, release
kind: reference
---

# Pomade Host API

The contract between Pomade (the host) and every app it hosts. Pomade owns this protocol and
implements its host side. `pomade-kit` carries its code form — the message
types, the client apps call, and a fake host for standalone runs — so apps never import platform
code ([[PLATFORM]] rule 3). An app talks to Pomade only through this API.

**Version: 0.** Until the first app is installed into the stable Pomade, any part of this
document may change; Pomade, the kit and the apps move together. Then it is frozen as v1 and
changes become additive ([[PLATFORM]] rule 3).

The protocol runs over two channels: `postMessage` for an app's UI frames, and a local socket for
its backend and commands (§3 "Socket").

---

## 1. Manifest

Every app ships `manifest.json` at the root of its build folder.

```jsonc
{
  "id": "pomade-planner",        // ^[a-z][a-z0-9-]{1,63}$ — also the pomade-app:// host
  "name": "Planner",              // shown in Pomade's UI
  "version": "0.1.0",             // semver
  "hostApi": 0,                   // the Host API version the app speaks
  "entry": "index.html",          // optional; default "index.html"
  "icon": "icon.svg",             // optional; path inside the build folder
  "capabilities": ["project.read", "files.read"],  // methods the app may call (§4)
  "symlinks": ["Projects/*/links"],  // optional; folders where it may create / remove symlinks (§4 files.symlink)
  "strip": [                      // optional; icons in Pomade's icon strip, in this order
    { "id": "planner", "title": "Planner", "icon": "planner.svg", "action": "panel" },
    { "id": "board", "title": "Board", "icon": "board.svg", "action": "both",
      "route": "board", "panelRoute": "needs-you" }
  ],
  "tabViews": [                    // optional; views a strip icon's tab or a quick action may open
    { "id": "board", "title": "Board", "route": "board", "tab": { "key": "board", "kind": "page" } }
  ],
  "tabKinds": {                    // optional; kinds of keyed tabs the app opens (§4 "Own tab")
    "output": { "title": "Output", "icon": "output.svg" },
    "page": { "title": "Board" }
  },
  "screens": {                     // optional; views that take the whole area beside the Projects panel (§4 `screen`)
    "leader": { "title": "Group Leader" },
    "first-mate": { "title": "First Mate" }
  },
  "groupRow": { "title": "Group Leader", "icon": "flag.svg", "screen": "leader" },  // optional; a row first in every top-level group (§4 `groupRow`)
  "workspaceRow": { "title": "First Mate", "icon": "wheel.svg", "screen": "first-mate" },  // optional; a line under Workspace (§4 `workspaceRow`)
  "browsers": { "command": "pomade-crew-browser" },  // optional; it opens web pages for its agents (§4 `browsers`)
  "startOnLaunch": true,           // optional; load the first panel/both icon's panel hidden at launch
  "shortcuts": [                   // optional; Pomade-wide shortcuts
    { "id": "today", "title": "Open Today", "key": "Cmd+Shift+Y", "action": "tab", "route": "today" }
  ],
  "quickActions": [                // optional; buttons the user may add to the icon strip
    { "id": "note", "title": "Create a quick note", "action": "overlay", "route": "note", "height": 228 },
    { "id": "clear-done", "title": "Clear done tasks", "action": "run", "method": "tasks.clearDone",
      "detail": { "title": "List", "choices": "lists" } }
  ],
  "skills": ["skills/pomade-planner-tasks"],  // optional; agent skills the app ships (§2)
  "events": {                      // optional; the event bus (§4 events)
    "publish": ["summary.posted"],                       // the app's own events
    "subscribe": ["pomade.ready", "project.renamed", "pomade-runner:run.finished"]
  },
  "backend": { "entry": "backend/main.js", "mode": "with-pomade" },  // optional; §2 "Backends"
  "api": ["today", "lists", "tasks.clearDone"],  // optional; methods it offers other apps and Pomade (§4 `apps`)
  "calls": ["pomade-agents"],      // optional; apps whose APIs it calls (§4 `apps`)
  "commands": [{ "name": "pomade-planner", "entry": "cli/main.js", "title": "Today as JSON" }],  // optional; §2 "Commands"
  "outsideWorkspace": ["~/.claude/", "~/.zshrc"]  // optional; paths outside the workspace it uses
}
```

**Strip icons** (`strip`, each an object):

| Key | Type | |
|---|---|---|
| `id` | `^[a-z][a-z0-9-]{0,31}$` | unique within the app; names the icon in `welcome` and `strip.setBadge` |
| `title` | non-empty string | tooltip, panel header, and the title of the tab it opens |
| `icon` | path inside the build folder, optional | falls back to the app's `icon`; see "Icon images" below |
| `action` | `"panel"` \| `"tab"` \| `"both"` | fill the side panel · open (or focus) a tab · both at once |
| `route` | string, optional, default `""` | what the opened surface(s) render; `""` = the app's default view |
| `panelRoute` | string, optional, `both` only | the panel's route when it differs from the tab's |

**Icon images** (the app's `icon`, each strip icon's, each tab kind's and each quick action's): an SVG drawn in `currentColor` on a
transparent background, 18×18 viewBox, 1.3px strokes — the language of Pomade's own icons.
Pomade draws such an icon in its own colours, as it draws Files and Git: muted idle, darker on
hover and when selected, the tab strip's text colour in a tab. An SVG in one fixed colour is
treated the same (the colour is replaced). Any other image — a raster, or an SVG with several
colours, a gradient or an embedded image — is shown as it is and does not follow the state.

`action` is the default: per workspace, the user may choose another for the app's icons (never a panel for an
icon that has none), and may hide the icons in some projects. An icon the user set to open a tab goes to one of the
app's main tabs (§4 "Own tab"), at a view the user picked, or to that view's own tab when it has one; a hidden icon changes nothing else for the app.

A tab opened from an icon is one per icon per project: a second click focuses it. Its title is
the icon's `title` (the app's `name` for a tab from the new-tab menu) and follows the manifest:
a reinstall that renames the icon retitles the open tab, unless the user renamed it or the app
titled it (`tabs.setTitle`). An invalid
icon makes the manifest invalid (the error names it, e.g. `"strip[1].action"`); keys inside an
icon beyond these are ignored.

**Tab views** (`tabViews`, an array of views): what the tab of the app's strip icon, or a quick action that
opens a page of the app, may show. The
default view (route `""`) is always offered: an app declares it only to give it its name, else Pomade
calls it "Main tab". Pomade lists the views in this order.

| Key | Type | |
|---|---|---|
| `id` | `^[a-z][a-z0-9-]{0,31}$` | unique within the app; names the view |
| `title` | non-empty string | the view's name in Pomade |
| `route` | string | what the tab renders |
| `tab` | `{ key, kind? }`, optional | the view has a tab of its own: the app's keyed tab `key` (§4 "Own tab"), of the tab kind `kind` when given. Default: it opens in one of the app's main tabs |

With `tab`, whatever opens the view — a click, a notice, a shortcut, `tabs.openApp` without a `key` — goes to a
tab that shows it, else to that keyed tab, and never moves a main tab away from its page. `key` follows
`tabs.openApp`'s rule and belongs to one view; `kind` is one of the manifest's `tabKinds`, whose title and icon the tab takes
(without one, the app's name and icon).

An invalid view makes the manifest invalid, the error naming it (`"tabViews[1].route"`,
`"tabViews[1].tab.key"`); keys inside a view beyond these are ignored. The install summary lists them, saying
which have a tab of their own (`Tab views:     Week, Board (own tab)`).

**App tab kinds** (`tabKinds`, an object of kinds by id): the kinds of keyed tabs the app opens
(`tabs.openApp` `kind`, §4 "Own tab") — Runner's run output.

| Key | Type | |
|---|---|---|
| id (the key) | `^[a-z][a-z0-9-]{0,31}$` | what `tabs.openApp` `kind` names |
| `title` | non-empty string | the title of a tab of this kind when the app gives none |
| `icon` | path inside the build folder, optional | the tab's icon; falls back to the app's `icon`; see "Icon images" |

An invalid kind makes the manifest invalid, the error naming it (`"tabKinds.output.icon"`); keys
inside a kind beyond these are ignored. A kind's title follows the manifest like a strip icon's: a
reinstall that renames it retitles the open tabs of that kind that carry no title of the app's or
the user's. A reinstall that removes the kind keeps its tabs open, with the app's icon and name.
The install summary lists the kinds (`Tab kinds:     Output`).

**Screens** (`screens`, an object of screens by id): the app's views that take the whole area beside
the Projects panel (§4 `screen`) — Crew's Group Leader of a group.

| Key | Type | |
|---|---|---|
| id (the key) | `^[a-z][a-z0-9-]{0,31}$` | what `screen.open` `screen` names |
| `title` | non-empty string | the screen's name: the install summary, the frame's accessible name |

An invalid screen makes the manifest invalid, the error naming it (`"screens.leader.title"`); keys
inside a screen beyond these are ignored. The first declared is the default of `screen.open`. The
install summary lists them (`Screens:       Group Leader, First Mate`).

**Group row** (`groupRow`, an object): the app's row first in every top-level group of the Projects
panel — Crew's Group Leader of a group (§4 `groupRow`).

| Key | Type | |
|---|---|---|
| `title` | non-empty string | the row's text, and the group menu's `Hide …` / `Show …` |
| `icon` | path inside the build folder, optional | the row's image; falls back to the app's `icon`; see "Icon images" — drawn in the accent |
| `screen` | a `screens` id, optional | the screen a click on the row opens, keyed by the group's id; default the first declared |

A `groupRow` needs a screen to open: without `screens`, or with a `screen` it does not declare, the
manifest is invalid (`"groupRow.screen"`); an invalid key names itself (`"groupRow.title"`,
`"groupRow.icon"`); keys beyond these are ignored. The install summary lists it
(`Group row:     Group Leader (opens Group Leader)`).

**Workspace row** (`workspaceRow`, an object): the app's line under the name in the Workspace row of the
Projects panel — Crew's First Mate, the one of the whole workspace (§4 `workspaceRow`).

| Key | Type | |
|---|---|---|
| `title` | non-empty string | the line's text, and the Workspace row's menu `Hide … completely` / `Show …` |
| `icon` | path inside the build folder, optional | the line's image; falls back to the app's `icon`; see "Icon images" — drawn in the accent |
| `screen` | a `screens` id, optional | the screen a click on the line opens, without a key; default the first declared |

It needs a screen to open and is checked as a `groupRow` is (`"workspaceRow.title"`,
`"workspaceRow.icon"`, `"workspaceRow.screen"`). An app may declare both. The install summary lists it
(`Workspace row: First Mate (opens First Mate)`).

**Web pages for agents** (`browsers`, an object): the app opens web pages for its agents. The key is the
permission for every `browsers.*` call, for `tabs.openBrowser` and for a popup's `browser` item (§4 `browsers`).

| Key | Type | |
|---|---|---|
| `command` | `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` | the command the app's agents run; Pomade's answers to them name it. It need not be one of the manifest's `commands` |

It is no value of `capabilities`, so a Pomade that does not know it accepts the app and lists the key as not
supported yet. The install summary lists it (`Web pages:     opens web pages for its agents (pomade-crew-browser)`).

**Shortcuts** (`shortcuts`, each an object) — Pomade-wide: they work whatever has focus, a
terminal, an editor, Pomade's own UI or any app frame:

| Key | Type | |
|---|---|---|
| `id` | `^[a-z][a-z0-9-]{0,31}$` | unique within the app |
| `title` | non-empty string | what it does, for people (install summary) |
| `key` | chord | `Cmd`, then any of `Ctrl`, `Alt`, `Shift`, then one letter or digit, joined by `+` (`Cmd+Shift+Y`); case-insensitive, unique within the app; matched on the physical key, so it works under any keyboard layout |
| `action` | `"tab"` \| `"overlay"` | `tab`: open or focus the app's tab at `route` in the active project — exactly `tabs.openApp({ route })` (§4). `overlay`: open the app's **overlay** frame at `route` (§5) |
| `route` | string, optional, default `""` | the route the opened surface renders |
| `height` | number, optional, default 220 | `overlay` only: the frame's height when it opens, with `overlay.open`'s rules (§4 `overlay`): a positive number, rounded and clamped by Pomade. Declare the form's own height, so the frame opens at it and never resizes while it opens; on a `tab` shortcut it makes the manifest invalid |

An invalid shortcut makes the manifest invalid (`"shortcuts[0].key"`); a repeated id or chord is
reported on the later one. A valid chord that **Pomade itself uses** (its menus, its window
shortcuts, its editors — Cmd+W, Cmd+S, Cmd+B, …) is a conflict: Pomade wins, the shortcut does
nothing, and the install summary lists it under "Shortcut conflicts". Between two apps declaring
the same chord, the app whose id sorts first wins; the other's shortcut does nothing.

**Quick actions** (`quickActions`, each an object): the buttons the app offers for the user's own part of
the icon strip, below its line. None is there until the user adds it in Settings ▸ Quick actions, where they also
name it and say in which projects it shows. A click acts in the project in front and never asks for anything.

| Key | Type | |
|---|---|---|
| `id` | `^[a-z][a-z0-9-]{0,31}$` | unique among the app's quick actions; the user's button is kept by it, so a renamed `id` is another action |
| `title` | non-empty string | what it does, for people; the button's name until the user gives another or chooses a `detail`, whose label then names it |
| `icon` | path of an `.svg` inside the build folder, optional | falls back to the app's `icon`; see "Icon images" |
| `action` | `"overlay"` \| `"run"` | `overlay`: open the app's overlay, a small form, at `route` (§5). `run`: Pomade calls `method` at once |
| `route` | string, `overlay` only | the route the overlay renders; `""` = the app's default view |
| `height` | number, optional, default 220, `overlay` only | the overlay's height when it opens, with a shortcut's rules |
| `method` | one of the manifest's `api`, `run` only | what Pomade calls |
| `detail` | `{ title, choices }`, optional | the one thing the user sets for the action in Settings: `title` (non-empty string) names it ("Job"), `choices` is one of the manifest's `api`, the method that answers what there is to choose |

Pomade calls both methods through the broker (§4 `apps`) as `from: "pomade"`, `client: "pomade"`:

```ts
// `detail.choices` — asked when Settings needs the list.
{}                                       // params
{ value: string; label: string }[]       // the answer, in the order Settings shows it

// `method` of a `run` action — a click.
{ projectId: string; detail?: string }   // params: the project in front ("__workspace__" for the Workspace project); the chosen `value`
{ message?: string }                     // the answer; `null` is one too
```

- **`run`**: while the method runs the button shows it; then a short message confirms, `message` or the button's
  name + " — done". An error's message is shown as given and stays until dismissed, so throw one a person can read. There is
  no confirmation step. Pomade waits 60 s, and then says that the app has not answered yet and may still be at work:
  answer once the work has started when it takes longer.
- **`overlay`**: the frame learns its project as any overlay does. A chosen detail reaches it in the route, as the
  query parameter `detail` (`note` → `note?detail=inbox`, percent-encoded).
- **`choices`**: each `value` is a non-empty string, unique in the list; each `label` a non-empty string. Pomade keeps the
  label beside the chosen value, and takes a new label from the list. An action whose detail is not chosen is not in the strip.
  Pomade waits 5 s for the list and asks again every few seconds while the user has the action's settings open. A chosen
  value that has left the list still reaches the app on a click: answer it with an error.
- A malformed answer is an error in words. The rules are in `pomade-kit/protocol`
  (`checkQuickActionChoices`, `checkQuickActionRun`).

An invalid action makes the manifest invalid, the error naming the field (`"quickActions[1].method"`): a method missing
from `api`, `method` on `overlay`, and `route` or `height` on `run` are errors too; other keys are ignored. The
install summary lists them (`Quick actions: Create a quick note, Clear done tasks`).

**Skills** (`skills`, an array of folder paths inside the build): agent skills the app ships.
Each folder holds a `SKILL.md`; its last segment is the skill's name (`^[a-z0-9][a-z0-9._-]{0,63}$`,
unique within the app). A skill's master copy lives in the app's repo, versioned with the format
it describes, and ships in the build. An invalid entry makes the manifest invalid (`"skills[1]"`);
a folder without `SKILL.md` makes install refuse the app. Pomade reports where they are — in the
install output (§2) and to the app itself in `host.info` (§4 `host`) — and never links them;
giving a skill to an agent is the user's step. The app says it to the user: once, in a first-run
notice it remembers dismissing (`state`), and always in its About view (`pomade-kit`'s
`examples/hello` is the pattern).

**Events** (`events`, an object; both lists optional): `publish` lists the app's own event names
— dot-separated lowerCamel words (`run.started`, `session.statusChanged`; `^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*$`,
at most 64 characters) — and `subscribe` the events it listens to: platform events (§4 `events`)
and apps' events as `<appId>:<event>` — other apps' and the app's own (its backend publishes, its
frames hear it). Each list is unique. An invalid entry makes the
manifest invalid (`"events.subscribe[1]"`). The install summary lists both.
Subscribing to a platform event this Pomade doesn't have — a name shaped like one (an event name,
no `<appId>:`) that §4 `events` doesn't list, as a newer Pomade's event is to an older one — is
harmless: install drops it from `subscribe` with a warning line in the install summary (`pomade apps
install` and `link` alike: `Warning: this Pomade has no event project.purged — ignored; the app never
hears it`), the app's `events.subscribe` call for it succeeds, and the app simply never hears it. So
a new platform event never raises the Pomade an app needs. An app event keeps its check: a malformed
`<appId>:<event>` makes the manifest invalid.

**Start on launch** (`startOnLaunch`, boolean, default `false`): Pomade loads the app's **launch
panel** — the panel of its first strip icon with action `panel` or `both` — hidden when it starts
(and when the app appears while Pomade runs), so the app can badge its icon before the user opens
it. The frame is welcomed like any panel frame (`surface: "panel"`, that icon, its panel route)
and is the very frame the icon later shows. `true` without such an icon is invalid
(`"startOnLaunch"`). The install summary says which panel starts.

**Backend** (`backend`, an object): the app's background process (§2 "Backends").

| Key | Type | |
|---|---|---|
| `entry` | path inside the build folder ending in `.js`, `.mjs` or `.cjs` | the Node program |
| `mode` | `"with-pomade"` \| `"always-on"` | runs while Pomade runs · a login item that keeps running when Pomade quits |
| `restartOnUpdate` | boolean, optional, default `false`, `always-on` only | an app update restarts the running backend |
| `update` | `"now"` \| `"next-start"`, optional, default `"now"`, `with-pomade` only | when a new version of the app takes over: at the install · at Pomade's next start, for all of the app (§2 "Backends") |
| `stopGraceMs` | integer, 1000–10000, optional, default 3000, `with-pomade` only | how long the backend may take to exit after SIGTERM (§2 "Backends") |

An invalid key makes the manifest invalid (`"backend.mode"`); keys beyond these are ignored. The
install summary says which mode it runs in.

**API and calls** (`api`, `calls`; §4 `apps`): `api` lists the method names the app
serves to other apps and to Pomade (a quick action's methods) — each matching `^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)*$`, at most 64
characters, unique (`"api[1]"`). `calls` lists the ids of the apps whose APIs it calls — never the
app itself (an app always reaches its own API), unique (`"calls[0]"`). They are declarations of
dependency ([[PLATFORM]] rule 4): the install summary lists both, and install warns about a call
cycle among the hosted apps that includes the app.

**Commands** (`commands`, each an object; §2 "Commands"):

| Key | Type | |
|---|---|---|
| `name` | `^[a-z][a-z0-9-]{0,63}$`, the app id or `<app id>-…` | what the user types; never `pomade` or `pomade-git` (Pomade's own) |
| `entry` | path inside the build folder ending in `.js`, `.mjs` or `.cjs` | the Node program |
| `title` | string, optional | what it does, for the install summary |

A name is unique within the app; an invalid command is reported by index (`"commands[0].name"`).

**Outside the workspace** (`outsideWorkspace`, an array of paths): the files and folders outside
the workspace the app reads or writes — agents' session stores, shell startup files. Each entry is
absolute (`/etc/hosts`) or starts with `~/` (the user's home); a trailing `/` marks a folder; no
`.` or `..` segment, no empty segment, no backslash, at most 1024 characters; unique. Entries are
kept as written; an invalid one makes the manifest invalid (`"outsideWorkspace[0]"`). Pomade shows
them once, at install: `pomade apps install` (and `link`) prints them in the summary
(`Outside the workspace: ~/.claude/, ~/.zshrc`), and a bundled app's install posts a notice
"Outside the workspace" naming the app and its paths — an update of a bundled app, only the paths
the installed build did not declare. They are for people to see; Pomade enforces nothing.

- A missing or invalid required field makes the manifest invalid: install refuses it with a
  readable message for every invalid field, naming the field and the value received; an
  already-installed app with an invalid manifest shows
  the "unavailable" state.
- Top-level keys this Pomade does not know yet (`dashboard`, …) are
  accepted and listed in the install summary as "not supported by this Pomade yet". This lets
  an app declare surfaces before Pomade ships them.
- The id `pomade` is reserved for Pomade itself (its own commands on the socket, §3 "Socket").
- `capabilities` values are the method groups of §4 (`project.read`, `project.write`,
  `project.create`, `files.read`, `files.write`, `files.symlink`, `tabs.open`, `git.read`,
  `agentTabs.read`, `agentTabs.write`). An unknown capability is a validation error. The install
  summary lists them (`Capabilities:  project.read, project.create`).
- `symlinks` (optional) lists workspace-relative folder patterns where the app may create and
  remove symlinks; a segment that is exactly `*` matches any one folder name. A pattern that is
  absolute, empty, contains `.`/`..` segments, a backslash, or a `*` inside a name is invalid
  (`"symlinks[1]"`). Pomade lists them in the install summary.

## 2. Install, dev link, discovery

**Installed apps** live in `<userData>/apps/<id>/` — a full copy of the app's build folder,
manifest included. Pomade discovers them at launch and watches `<userData>/apps/`: an install,
update or removal while Pomade runs takes effect without a restart (open frames of that app
reload; a removed app's frames show "unavailable"). An update of an app that declares
`backend.update: "next-start"` waits for Pomade's next start ("Backends" below).

- **Build folders.** Each install copies the build into a fresh `<userData>/apps/.builds/<id>-<stamp>/`,
  and `<userData>/apps/<id>` is a link to it, swapped in one step: a watching Pomade sees the old build
  or the new one, never a half-copied folder. A process started from a build resolves its files there
  (Node follows the link), so an update or a removal never pulls them from under it — an app's keeper
  keeps spawning with its own node-pty and `spawn-helper` until the app's backend upgrades it. A build
  that is no longer current is deleted once no process has a file, a mapped library or its working
  folder in it (checked with `lsof` at Pomade's start and after each `pomade apps install` / `remove`;
  when `lsof` tells nothing, nothing is deleted). A running Pomade keeps the build an app waits on
  (`backend.update: "next-start"`) by holding its `manifest.json` open.
- **Removals** are recorded in `<userData>/app-removals.json` (`{ "<id>": "<version removed>" }`), so a
  bundled app (§8) the user removed is not put back by the same build; installing it again clears the
  record.

**The `pomade` command** (every Pomade, packaged or run from a source checkout, puts it in its command
folder, "Commands" below, aimed at its own user data and home, and run with Pomade's own runtime — no
Node needed; a source checkout also has `bin/pomade`, run by Node ≥ 22.18):

| Command | Effect |
|---|---|
| `pomade apps install <build-folder>` | validate the manifest, print the install summary, copy into a new build folder and point `<userData>/apps/<id>` at it (replacing an existing install), say where each shipped skill is and, when the running Pomade stays on the version it runs (`backend.update: "next-start"`), that the new one starts with Pomade's next start |
| `pomade apps remove <id>` | remove `<userData>/apps/<id>` and record the removal; unless a dev link of the app remains, stop what it runs (below) |
| `pomade apps link <build-folder \| http://localhost:PORT>` | register a dev link (the manifest is read from the folder, or fetched from `<url>/manifest.json`) |
| `pomade apps unlink <id>` | remove a dev link; unless an installed copy remains, stop what the app runs (below) |
| `pomade apps list` | installed apps and dev links, with versions; a disabled one is marked `[disabled]` |
| `pomade projects [--json]` | the open workspace's projects — stable id, name, folder — read from `<workspace>/.pomade/workspace.json`, with Pomade running or closed. The workspace is `POMADE_WORKSPACE`, else the home's `workspace` pointer, else the one recorded in `<userData>/app.json`. `--json`: `{ workspace, projects: [{ id, name, root, path }] }` (`root` workspace-relative, `""` = the workspace root; `path` absolute), by name |

**Removing an app's last copy** stops what it runs, with Pomade open or closed: first the command
says how many sessions its keeper ends (`Ending 2 sessions of quizlab…`), then it boots out its
login item and deletes the plist (`Stopped the background job <label> and removed its login item.`
— the always-on backend stops with it), then stops the keeper: every running session (SIGTERM,
SIGKILL after 3 s), the keeper process, its socket and its state folder (`Stopped the keeper of
quizlab (pid 4182); 2 sessions ended.`). Which login items are the target Pomade's it learns from
`<userData>/run/launchd.json`, which that Pomade writes at start; before it ever ran, the command
leaves login items to it. "No copy left" must be read, not assumed: when the apps folder or the
links file exists but cannot be read (permissions, too many open files), the command does what was
asked and leaves the app's background job and keeper running, saying so and why (`Left quizlab's
background job and keeper running: cannot read … (EACCES).`); a running Pomade then keeps the app
list it had and scans again. A running Pomade does the same when the app leaves its registry, however
it left, and at start it boots out every job under its own label prefix whose app it does not know
and stops every keeper in its user data whose app it does not know; attached tabs on the app's
sessions read "App removed".

**Disabling an app.** The user can switch an app off on this Mac and on again, with everything kept. A
disabled app stops as a removed one does — its backend (with `stopGraceMs`), its login item, its keeper
with every session — and nothing it stored is deleted: its build, key, state folder and the keeper's
records of the ended sessions stay. It runs nothing: no frames, no launch panel, no commands on `PATH`,
no shortcuts, and a hello with its key is refused (`unauthorized`). It has no strip icon, group row, workspace row, menu
entry or badge; its open tabs stay and say "<App> is disabled", with a button that opens Settings. A call
to it, and `apps.open` of it, is `app-absent` with the reason ("… is not available: The app is disabled in
Settings"), so a caller falls back as for an app that is not there. Its scope folders stay stored and do
not apply. Enabled, it starts as an install does, with no restart of Pomade: always the version installed
last. An update, a dev link and a bundled install leave a disabled app disabled (`pomade apps install` and
`link` say so); removing its last copy forgets that, so installed again it is enabled.

Disabled apps are named in `<userData>/app-disabled.json` (`{ "disabled": ["<id>"] }`). A missing file
means none. A file that cannot be read or holds anything else never means none: Pomade keeps the apps as
they were — at its start, it starts none — says so in a notice, stops nothing, and goes on once the
file reads again or is deleted.

**Which Pomade.** The `pomade` in a Pomade's command folder targets that Pomade. A source checkout's
`bin/pomade` targets the **dev** Pomade's user data (`pomade-dev`) by default; `--stable` targets the
stable Pomade and is used only on the Owner's explicit word (the app release ritual, §8).
`POMADE_USER_DATA` overrides both (tests, a Pomade's `pomade` shim) — unless it is the other Pomade's
folder: the dev Pomade's command ignores an inherited stable folder, and the stable one's a dev one.

**Skills.** Pomade links an app's skills nowhere. Install (and `link` for a build folder) refuses
a skill folder without `SKILL.md`, lists the skills in the summary (`Skills: <name> (<path>)`), and
prints one line per skill with its folder's absolute path in the installed build — or in the linked
build folder for a dev link:

```
Skill pomade-runner-jobs is at <userData>/apps/pomade-runner/skills/pomade-runner-jobs. To give it to an agent, copy or link this folder into the agent's skills folder.
```

A dev link to a dev-server URL lists the skills in the summary only (there is no local folder).

**Backends.** An app's `backend` (§1) is a Node program Pomade runs with its own Electron binary
in Node mode (`ELECTRON_RUN_AS_NODE=1` — no system Node needed), in the app's build folder
(installed copy or folder dev link; a dev-server link has no backend), with this environment:
`POMADE_APP_ID`, `POMADE_APP_KEY_FILE`, `POMADE_CLIENT=backend`, `POMADE_SOCKET`,
`POMADE_KEEPER_SOCKET` (where the app's keeper binds, below), `POMADE_APP_STATE` (the app's state
folder, below), `POMADE_HOME` (this Pomade's home, "Commands" below), `POMADE_WORKSPACE` (when a
workspace is open), and the user's `HOME`, `USER`, `LOGNAME`, `SHELL`,
`PATH`, `LANG`, `LC_*`, `TMPDIR`, `TZ` — nothing else of Pomade's. Its stdout and stderr go to
`<userData>/app-logs/<id>/backend.log` (rotated to `backend.log.1` past 2 MiB). It talks to Pomade
over the socket (§3 "Socket"), as `pomade-kit/node`'s `stayConnected()` does.

- **`with-pomade`** — started when Pomade starts and when the app appears (install, dev link);
  restarted when the app is updated and when the workspace is switched; stopped when the app is
  removed or unlinked and when Pomade quits ("Stopping", below). When it exits on its
  own it is restarted after a back-off — 1 s, doubling to at most 30 s; a run of 30 s or more resets
  it. A backend left running by a Pomade that crashed is stopped when Pomade next starts.
- **Stopping** (`with-pomade`) — SIGTERM, then SIGKILL when the backend has not exited after its
  `stopGraceMs` (the running version's; 3 s when it names none), wherever Pomade stops it: a quit, a
  removal, an update, a workspace switch.
  - Until it has exited its connection stays open and its calls are answered, so it can settle its
    work, save, and call other apps. During a quit the windows are gone: a call that needs one is
    `not-ready`, and no new client is let in — a backend that lets its connection go does not get it
    back.
  - **The one that calls stops first.** Of several backends stopping together, one is told to stop only
    when every backend whose app calls it (the manifests' `calls`, through other apps too) has exited, so
    a last report still finds the app it is for. Apps that call each other in a circle stop together.
    After 10 s of waiting the rest are told at once, so a quit waits at most 22 s for all backends.
- **`backend.update: "next-start"`** (`with-pomade`) — for an app whose backend must not be cut off by
  an update (agents work inside it). While Pomade runs, all of the app stays on the build it runs: the
  backend, its restarts after a crash and at a workspace switch, the frames (**Reload** too), the
  commands and the manifest. A newer version, however many are installed, takes over at Pomade's next
  start.
  - The **running** version's manifest decides. When only the new version asks for it, the new one
    takes over at once, and from then on the ones after it wait. When the running one asks for it and
    the new one does not, the new one still waits.
  - A first install and a removal take effect at once, as for every app. So does a dev link: it takes
    over from the installed copy at once, a linked app is never held, and after `pomade apps unlink`
    the copy installed last runs.
  - With Pomade closed a command of the app runs the version Pomade ran last while that build is
    there, else the installed one.
  - The skill paths Pomade reports (§4 `host.info`) go through `<userData>/apps/<id>`, so they stay valid
    across updates; they already show the new version's files while it waits.
- **`always-on`** — a per-user launchd agent (a login item): `~/Library/LaunchAgents/<label>.plist`,
  label `io.github.dd-voronov.pomade.app.<id>` (a dev Pomade: `…pomade-dev.app.<id>`). It runs the
  entry from the app's build folder with Pomade's runtime and the environment above — without
  `POMADE_WORKSPACE` (the backend reads the workspace pointer, §2 "Commands", which follows switches)
  — starts at login (`RunAtLoad`), is restarted by launchd when it exits with
  an error (`KeepAlive` `SuccessfulExit: false`, at most every 10 s), and keeps running when Pomade
  quits. Pomade writes and loads it when the app appears. An app update rewrites the plist but
  leaves the running backend alone — unless the manifest says `restartOnUpdate`, then the job is
  reloaded. A plist Pomade rewrites with a different text (another environment or program) reloads
  the job, so a job never keeps an environment Pomade no longer gives it. When the app is removed (while Pomade runs, or at its next start), the job is booted out
  and its plist removed. The backend reaches Pomade over the socket when it runs, and can start it:
  `pomade-kit/node`'s `launchPomade()` runs the launch Pomade records in `host.json` and waits for
  the handshake.
- **The app's state folder.** `POMADE_APP_STATE` is `<userData>/app-state/<id>/` (absolute): the
  app's machine-local state — run history, captured output, caches, a control socket its backend
  and its commands share ([[PLATFORM]] "Locations"). Pomade creates it before it starts the backend
  or writes the command's shim, and gives the same path to the backend (the login item too) and to
  every command of the app; `pomade-kit/node`'s `appStateDir()` reads it. Pomade's own `state`
  store (§4 `state`) is `state.json` in it; the kit's keeper keeps its records in `keeper/` in it.
- **The keeper socket.** `POMADE_KEEPER_SOCKET` is
  `<userData>/run/keepers/<appId>.sock` (the folder is 0700; Pomade creates it): where the app's keeper
  — `pomade-kit/keeper`, the process that holds the app's terminal sessions so they outlive Pomade —
  binds. The backend starts it (`pomade-kit/node`'s `startKeeper`); Pomade connects there directly to
  attach tabs (§4 `tabs.openAttached`), never through the app. The protocol is `pomade-kit`'s attach
  protocol (its README "Attached terminals"); macOS caps the path at 103 bytes, and the keeper refuses a
  longer one with a message saying so. The backend passes Pomade's theme on to its keeper
  (`followTerminalTheme`, `setTheme`; the same README, "The theme"), which answers the programs in the app's
  sessions with it: an agent whose theme follows its terminal then follows Pomade. Pomade's tab answers no
  program's question in an attached terminal.
- **Status** shows on the app's strip icons: the tooltip has a "Background: …" line (running, starting,
  stopped, crashed — restarting; with Pomade or always on) with a muted detail under it, and an amber
  dot marks a backend that is down.

**Commands.** Each Pomade has a home folder: `~/.pomade` for the stable Pomade, `~/.pomade-dev` for a
dev one (so a dev Pomade never shadows the stable one's commands), `POMADE_MAIN_HOME` for tests. A
dev Pomade never takes the stable one's home, workspace or commands, whatever environment it starts
in — a terminal of the installed Pomade included: Pomade reads its own configuration only from
`POMADE_MAIN_*` variables, never from the `POMADE_*` it exports to terminals and clients, and drops
the other Pomade's command folder from `PATH` ([test-hooks](contracts/test-hooks.md) "Main inputs").
In it:

| Path | What |
|---|---|
| `bin/` | the command folder: one shim per command of every hosted app with a local build folder, plus Pomade's own `pomade` and `pomade-git` |
| `workspace` | the current workspace root (one absolute path), rewritten on every workspace switch |
| `host.json` | `{ socket, launch: { argv, env } }` — the socket, and how to start this Pomade (§2 "Backends", always-on) |

- **The launch record** (`host.json` `launch`) starts this Pomade from any working folder: the
  installed Pomade as `/usr/bin/open -a <bundle>`; a dev or test Pomade as its Electron binary and
  its app path, made absolute (`npm run dev`'s `.` is recorded as the checkout's folder), with its
  `POMADE_MAIN_*` inputs, test hooks and `NODE_ENV` (a relative `POMADE_DEV_APPS` folder made
  absolute). The dev server's `ELECTRON_RENDERER_URL` is never recorded: a Pomade the record starts
  shows the built renderer (`out/renderer/`), and with none built it quits at once with code 1 and
  the reason on stderr — so `launchPomade()` fails at once instead of waiting out its timeout.

- A shim runs the command's `entry` with Pomade's runtime (`ELECTRON_RUN_AS_NODE=1`) and sets
  `POMADE_HOME`, `POMADE_APP_ID`, `POMADE_APP_KEY_FILE`, `POMADE_CLIENT=command`,
  `POMADE_APP_STATE` (the app's state folder, "Backends" above); the user's arguments follow. The
  `pomade` and `pomade-git` shims run the commands built into Pomade the same way and set
  `POMADE_HOME` and `POMADE_USER_DATA` to their own Pomade's. Shims are rewritten whenever the hosted apps change and removed with their app;
  Pomade replaces or removes only files carrying its shim marker line. When two apps name the same
  command, the app whose id sorts first has it.
- **On `PATH`.** Pomade's own terminals get `<home>/bin` first on `PATH`, plus `POMADE_HOME` and
  `POMADE_WORKSPACE`, `POMADE_TAB_ID` — the id of the tab the terminal runs in (a plain terminal's
  or an agent's), so a command run there can find its own tab, and through `agentTabs.list` its
  session — and `POMADE_PROJECT_ID`, the stable id of the project the tab was opened in
  (`__workspace__` for the Workspace project), so an agent writing project-bound app data (a Runner
  job's `project:`) knows the id without asking Pomade. Both are set when the shell starts: a tab
  moved to another project keeps the old project id in its running shell until it is relaunched or
  revived. A command run there names its tab to Pomade — in its socket `hello` and in a notice it
  queues (§3 "Socket", §4 `notices`) — so its notice belongs to the project that holds the tab now.
  Outside Pomade's terminals, and with Pomade closed, `pomade projects` lists the ids — a process
  that is not in Pomade's terminals (an app's backend) runs it as `<home>/bin/pomade`. Other shells get it from one line in `${ZDOTDIR:-$HOME}/.zprofile` (login
  shells), marked `# Pomade: its commands on PATH — delete this line to remove them`; the line steps
  aside where `POMADE_HOME` is already set (Pomade's terminals). **Pomade never writes the file on
  its own:** the line is added or removed only by an explicit action — Settings ▸ Terminal ▸ Commands
  in other terminals (Add line / Remove line), or `pomade path install` / `remove` / `status` (`--stable` for
  `~/.pomade`; the default is the dev home, and `POMADE_HOME` — set in Pomade's terminals — wins
  unless it is the other Pomade's home).
  There is at most one Pomade line: adding from another Pomade repoints it.
- **With Pomade closed** a command still runs. `pomade-kit/node`'s `connectSocket()` then answers
  `not-running`, and `resolveWorkspace()` finds the workspace from `POMADE_WORKSPACE`, else the
  `workspace` pointer.

**Dev links** are stored in `<userData>/app-links.json`. A linked app is served from its build
folder through `pomade-app://<id>/` exactly like an installed one, or loaded from its dev-server
URL. A dev link wins over an installed copy with the same id.

**Testing hooks.** `POMADE_DEV_APPS=<path-or-url>[;<path-or-url>…]` adds dev links for one run
without touching `app-links.json` — an app's e2e launches Pomade against a fixture workspace
(`POMADE_MAIN_WORKSPACE`, `POMADE_MAIN_USER_DATA`, and `POMADE_MAIN_HOME` for commands) with the app
dev-linked. Pomade ignores `POMADE_WORKSPACE`, `POMADE_USER_DATA` and `POMADE_HOME` in its own
environment — they are its terminals' and commands' ([test-hooks](contracts/test-hooks.md) "Main
inputs"). `POMADE_BUNDLED_APPS=<folder>`
names a folder of bundled builds (§8) for a Pomade that is not packaged.

`globalThis.__pomadePick` answers the folder and file pickers (`files.pickFolder`, `files.pickFile`)
in a Pomade started with `NODE_ENV=test`; in any other run it does not exist and the native dialog
opens. A spec sets it in Pomade's main process, e.g. `electronApp.evaluate(() => { globalThis.__pomadePick = { answers: ['/Users/me/ws/notes', null], requests: [] } })`:

- `answers` is a queue of the user's choices, one taken per dialog: an **absolute path** (the same
  shape for a folder and a file picker — a folder for `pickFolder`, a file for `pickFile`), or `null`
  for cancel. An empty queue cancels.
- Pomade validates a path as it does a real choice: it must be a folder (file) inside the call's
  `root` (`under`), by real path, and for a file picker outside `.pomade` and of an allowed
  extension. A refused path re-opens the dialog, which takes the **next** answer, so queue a valid
  path (or `null`) after a deliberately wrong one.
- The call itself resolves with `{ path }`: the choice as a workspace-relative real path, or
  `null` after a cancel.
- `requests` logs every dialog Pomade opens, in order, as `{ defaultPath, message, extensions? }`:
  `defaultPath` is the absolute folder the dialog opens in, `message` its prompt (a re-open after a
  refusal carries the refusal), `extensions` only for a file picker given them (lowercase, no dot).
  Read it with `electronApp.evaluate(() => globalThis.__pomadePick?.requests ?? [])`.
- Setting `__pomadePick` replaces the queue and the log; unset, Pomade creates one on the first
  picker call — empty, or with the answers of `POMADE_TEST_PICK_ANSWERS` (a JSON array) when set.

## 3. Transport and handshake

An app's UI runs in an `<iframe>` whose origin is `pomade-app://<id>` (or the dev-server origin for
a URL dev link). It talks to its parent window with `postMessage`. Every protocol message is an
object with `channel: "pomade"`; anything else is ignored by both sides. Pomade accepts messages
only from the frame it created for that app, and identifies the app by that frame — never by a
field in the message.

```ts
// app → host, first message
{ channel: "pomade", type: "hello", hostApi: 0, drawn: true /* a page that will send `drawn` */ }

// host → app, success
{ channel: "pomade", type: "welcome", hostApi: 0, pomadeVersion: "0.3.0",
  appId: "pomade-planner", surface: "panel", icon: "board", route: "needs-you",
  project: ProjectRef, theme: "dark",
  themeInfo: { id: "neon-club", name: "Neon club", base: "dark",
               tokens: { "--bg": "#120b1f", "--text": "#f1e9ff", … } } }

// app → host, once the page has painted after the welcome (§5 "Theme and design tokens")
{ channel: "pomade", type: "drawn" }

// host → app, refusal (the app shows a "needs a newer Pomade" / "needs an update" state;
// `unauthorized` only over the socket, §3 "Socket")
{ channel: "pomade", type: "reject", reason: "needs-newer-pomade" | "app-too-old" | "unauthorized",
  hostApi: 0 /* what this Pomade speaks */ }
```

- A **keyed tab**'s frame (§4 "Own tab") also carries `key` and, when it was opened with one,
  `kind`; a **screen** frame (§4 `screen`) carries `screen` and, when it was opened with one, `key`;
  every other frame carries none of them:
  `{ …, surface: "tab", route: "output/r42", key: "output:r42", kind: "output", … }`,
  `{ …, surface: "screen", screen: "first-mate", key: "g1", route: "", … }`.
- `surface` is where the frame lives: `"tab"` (main area), `"panel"` (the side panel),
  `"overlay"` (the app's overlay, §5) or `"screen"` (the app's screen, §4 `screen`) — or, over the socket, `"backend"` / `"command"`. `icon` is
  the strip icon the frame was opened for — absent for a tab opened from the new-tab menu.
  `route` is what to render: the icon's `route` on a tab, its `panelRoute` (else `route`) on a
  panel, `""` without an icon — or the route a main tab was opened or navigated at
  (`tabs.openApp`, §4). One bundle serves every surface and picks its view from these; a tab
  navigated later gets `route.changed`.
- `project` is the project the frame belongs to. A **tab** frame's is the project its tab lives in
  (§5), at first open, after a restart that restores tabs of several projects, and on every
  reload — whichever project is in front; a tab moved to another project is welcomed with the
  new one at its next handshake. A **panel** or **overlay** frame belongs to no project: its
  `project` is the active one (the Workspace project when none), kept current by `project.changed`.
  A **screen** frame belongs to no project either; its `project` is the Workspace project, always.
  A backend or command's is the active one too (§3 "Socket").
- `theme` is Pomade's theme, `"light" | "dark"` — the one Pomade's own window shows, never the
  Mac's appearance. Pomade has several themes (Settings ▸ Appearance), each of them light or dark, and
  `theme` tells which of the two.
- `themeInfo` is that theme itself: its `id`, its `name` as Settings shows it, its `base` (always equal
  to `theme`) and its `tokens` — every colour token of `pomade-kit/tokens.css` by CSS variable name, each
  a plain CSS value (no `var()`), so an app needs no release for a theme it has never seen. Ids and the
  set of tokens may grow. A Pomade that sends no `themeInfo` has only the base to say; an app on a kit
  that does not know the field ignores it.
- Every frame, shown or hidden, gets `theme.changed` on each change of the theme (§4 `events`), also when
  the base stays as it was (one dark theme after another), and when only the background the user gave the
  theme changed, which its muted and faint text follow; a backend or command gets it when it subscribes.
  How an app follows it: §5 "Theme and design tokens".
- Version 0 requires an exact match: an app speaking a newer version than the host gets
  `needs-newer-pomade`, an older one `app-too-old`. A `hello` whose `hostApi` is not an integer
  is ignored.
- The host answers every `hello`; each one starts a new handshake for that frame and drops the
  frame's watches.
- The app may resend `hello` until it gets an answer. With no answer within **1500 ms** the app is
  standalone (opened in a browser) and shows its "no Pomade host" state.
- Calls before `welcome` are answered with error `not-ready`.
- A reload of the frame starts a new handshake; Pomade drops the old frame's watches. The user's **Reload**
  (an app tab's context menu, an app panel's ⋯ menu) is one: that frame's document loads again and gets a
  fresh `welcome` — at the tab's current route, in the tab's own project — while the app's other frames
  are untouched.

**Calls** — request/response, matched by `id` (unique per frame, chosen by the app). `params`
may be omitted for methods without parameters; unknown keys in `params` are ignored:

```ts
{ channel: "pomade", type: "call", id: "7", method: "files.readFolder", params: {...} }
{ channel: "pomade", type: "result", id: "7", ok: true, value: ... }
{ channel: "pomade", type: "result", id: "7", ok: false, error: { code: ErrorCode, message: string } }
```

**Events** — host → app, after `welcome`:

```ts
{ channel: "pomade", type: "event", name: "project.changed", payload: ProjectRef }
```

**Keys** — app → host. Pomade's own shortcuts must keep working while an app frame has focus.
The app forwards every `keydown` it did not handle (`defaultPrevented === false`) made with Cmd
or Ctrl held — the modifier keys pressed alone are not forwarded. An **overlay** frame also
forwards an unhandled plain Escape (no modifier), which closes it:

```ts
{ channel: "pomade", type: "key", key: "w", code: "KeyW",
  metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }
```

Pomade dispatches it to its shortcut handling as if pressed in Pomade — Pomade's own shortcuts
and every app's manifest shortcuts (§1) alike, from a tab, a panel or an overlay frame. A chord of
Pomade's menu reaches the menu straight from the frame, so its forwarded copy is ignored: every
chord runs once. The kit's
client installs this forwarder automatically.

**Error codes**

| Code | Meaning |
|---|---|
| `not-ready` | call before `welcome`, or a call the frame's new handshake overtook (§5) |
| `unknown-method` | no such method in this Host API version, or a method the pomade-kit knows that this Pomade does not serve |
| `capability-denied` | the manifest does not declare the method's capability, a path is in the workspace's `.pomade` folder, or an agent tab start names an agent the project does not offer (§4) |
| `invalid-params` | params missing or malformed |
| `outside-workspace` | a path resolves outside the workspace root |
| `not-found` | the path does not exist |
| `io-error` | the filesystem call failed (message carries the OS reason) |
| `already-exists` | the target path of a create or move is taken; `project.create`: the name or the folder is a project's |
| `unreadable-frontmatter` | a field or body write meets a frontmatter block that is not a valid YAML mapping, or a first `---` line that never closes; nothing is written |
| `unsupported-key` | a field write names a key whose lines cannot be rewritten safely (e.g. a key with a colon, or a value continued on lines the writer cannot follow — the written block would read differently); nothing is written |
| `changed-on-disk` | a conditional write (`ifMtime`) found the file changed since the app read it; nothing is written |
| `app-absent` | `apps.call`: the target app is not installed or is disabled, or nothing serves its API now; `apps.open`: the app is not installed, or Pomade cannot host it now (the message says why) |
| `app-not-responding` | `apps.call`: the target did not answer in time, or went away before answering |
| `app-error` | `apps.call`: the target's handler failed (not with a protocol error), or answered with a value that is not plain JSON |

### Socket

An app's backend and its commands talk to Pomade over a unix socket,
`<userData>/run/pomade.sock`, with the same messages: one JSON object per line (UTF-8, `\n`), at
most 16 MiB per line. The handshake, the calls, the results, the events and the error codes are the
ones above; what differs:

- **Identity in `hello`.** Pomade cannot see a frame here, so the client says who it is:

  ```ts
  { channel: "pomade", type: "hello", hostApi: 0,
    client: { appId: "pomade-agents", key: "<the app's key>", role: "backend" | "command",
              tabId?: string, projectId?: string } }
  ```

  A command run in one of Pomade's terminals adds `tabId` and `projectId` — its `POMADE_TAB_ID` and
  `POMADE_PROJECT_ID` (§2 "Commands"); both are optional, and a backend's are ignored.

  The key is the content of the file Pomade issued for the app — `<userData>/app-keys/<id>`, mode
  0600 in a 0700 folder — issued by `pomade apps install` / `link` (and by Pomade for every app it
  hosts) and deleted by `pomade apps remove`. A backend or command Pomade starts gets its path in
  `POMADE_APP_KEY_FILE` (§2 "Backends", "Commands"). An unknown app, a wrong key or a missing
  `client` is refused with `reject` reason `unauthorized`; a version mismatch as for a frame.
- **`welcome`** carries `surface: "backend" | "command"` (the role), `route: ""`, no `icon`, and the
  active project; `host.info` answers the same. Unlike a frame, a socket client gets no event it
  did not subscribe to: `project.changed` too comes through `events.subscribe`, declared in its
  manifest's `events.subscribe` (§4 `events`). Its subscriptions end with its connection.
- **Notices.** `notices.post` and `notices.withdraw` work as for a frame (the same checks; the source is the app). A
  command's notice belongs to its terminal tab's project when its `hello` named the tab (§4 `notices`).
  `pomade-kit/node`'s `postNotice()` and `withdrawNotice()` use the socket while Pomade runs and fall back to
  the closed-Pomade queue otherwise (§4 `notices`).
- **Frame-only methods** — `files.pickFolder`, `files.pickFile`, `git.watch` / `git.unwatch`, `overlay.open`, `overlay.resize`, `overlay.close`, `panel.show`, `screen.open`, `screen.close`, `popups.get`, `popups.open`, `popups.close`, `popups.arrange`, `popups.forget`, `pictures.show`, `apps.open`, `browsers.take`, `browsers.useSignIn`, `tabs.setRoute`, `tabs.setTitle` and `tabs.close` need
  an app frame: over the socket they are `capability-denied`. Everything else answers exactly as for
  the app's frames, under the same manifest capabilities.
- **Backend-only methods** — `work.report`, `power.hold` and `power.release` last as long as the backend's
  connection: from a frame or a command they are `capability-denied`. So are `browsers.run`, `request`, `turn`,
  `stop`, `close` and `heard`: the backend alone acts for the app's agents (§4 `browsers`).
- **No project of its own.** A backend or a command is in no project ([[PLATFORM]] rule 9): where
  a call's project is optional — `files.reveal`, `files.findByName`, `git.reveal`, `tabs.openFile` / `openTerminal` / `openAttached` / `openLink` / `openApp` / `update`,
  `agentTabs.launch` / `resume`, a notice and its action — the default is the Workspace project
  (`"__workspace__"`), not the project in front. The one exception: a notice from a command that
  named its terminal tab (above). `project.getActive` and `welcome.project` still
  report the project in front; to act there, pass its id.
- **Lifetime.** Every connection is its own session: its watches end when it closes. A client that
  says nothing within 5 s is disconnected. When Pomade quits, the socket file is removed and no new
  client is let in; the open connections close once the backends have exited (§2 "Stopping"). The client sees its channel end (`onClose`) and reconnects when Pomade is
  back (`pomade-kit/node` `stayConnected`). `host.info().startId` tells whether it reconnected to the
  same launch or to a new start (§4 `host`).
- **Pomade's own commands** (`pomade-git`) connect as the platform client: `appId: "pomade"`, role
  `command`, with the platform key `<userData>/app-keys/pomade`. No app may use the id `pomade`. The
  platform client may call `host.info`, `apps.call` (any app — rule 7 reads), `notices.post` and
  `notices.withdraw` (with a `source` field naming the command, e.g. `pomade-git`; any action allowed) and the platform-only
  method below; anything else is `capability-denied`.

  | Method | Params | Result |
  |---|---|---|
  | `agents.liveIn` | `{ folder: string }` — absolute | `{ live: boolean, agents: LiveAgentEntry[], noFolderPids?: number[] }` |

  The agents that can change `folder` now: those running in Pomade's terminals whose launch
  directory (physical path) is `folder`, below it, or holds it (a project holds the repos nested in
  it), joined with what `pomade-agents` answers to `sessions.liveIn` (§4 `apps`, Platform reads of
  app APIs) when it is installed and answering, cut to the same rule — what `pomade-git` asks before
  committing. The app answers for a folder and what is below it, so it is asked about the workspace's root
  when that holds `folder`. Its capability is `platform`, which no
  manifest can declare: for an app it is `capability-denied`.

  ```ts
  interface LiveAgentEntry {          // pomade-kit/protocol
    agentId: string;
    cwd: string;                      // its folder at launch (physical path)
    state?: "working" | "needs-you" | "idle";   // LiveAgentState; absent = not known, counts as working
    terminalPids?: number[];          // the shells of the Pomade terminals it runs in; absent for none
    pids?: number[];                  // root processes of a session outside Pomade's terminals, when known
  }
  ```

  One entry per agent and folder; a session an app runs itself (`source: "provider"`), and a run whose
  `pids` are known, is an entry of its own. `pids` is Pomade's own addition, not in the kit's type. A
  process belongs to the entry that names the nearest of its ancestors, itself included: sessions of
  one app all descend from that app's backend. So `pomade-git` finds the session that runs it and never waits for it. `state` is the app's for its sessions, Pomade's own reading of its
  terminal (the agent scanner: `idle` only at the agent's empty prompt; nothing before the first
  reading) for its terminals; where both describe the same agent and folder the busier wins —
  working, not known, needs-you, idle — and a tab the app gives no state for takes Pomade's reading.
  A Runner run is never `idle`. `pomade-git` skips a repo for an entry that is not `idle`, and for an
  agent process (`claude` / `codex`) in the repo unless it belongs to an `idle` entry. The Git panel
  counts every entry in a branch's worktree, idle or not, and only busy ones in the repository's own checkout.

  `noFolderPids`: the root processes of the sessions that change no folder (`sessions.liveIn`'s `cwd: null`),
  whatever `folder` is; absent when there are none. They are no live agents: not in `agents`, not counted in `live`.
  `pomade-git` finds agent processes by their working directory, so it is told which not to wait for: those whose
  nearest named ancestor, itself included, is one of these.
- **Notices posted while Pomade is closed** go into the notice queue, which Pomade
  drains at launch: `postNotice()` chooses the socket or the queue, so callers never choose.
- **Threat model.** The socket is for one user's own Mac. The folder's mode keeps other local users
  out; the key makes the caller's identity explicit, so each client gets its own manifest's
  capabilities. Any process running as the same user can read the key files and connect as any
  app: the socket is not a security boundary against the user's own processes, and does not
  pretend to be one (§1: manifests are for visibility, not a sandbox).
- `pomade-kit/node`'s `connectSocket()` is the client: the same typed client a frame gets from
  `connect()`.

## 4. Methods and events

Paths are **workspace-relative** POSIX strings (`Projects/Pomade/docs/roadmap`); `""` is the
workspace root. An app joins `ProjectRef.root` with its own relative path. `..` escapes and
absolute paths are rejected with `outside-workspace`.

**The workspace's `.pomade` folder is Pomade's own** (workspace config, per-project state;
[[PLATFORM]] rule 3). Every path a method takes — a read, a listing, a watch, a write, both ends of
a move, a symlink's location and its target, a folder to open a terminal in, a file to open, a
picker's starting folder — is refused with `capability-denied` when it is `.pomade` or lies inside
it (the name compared case-insensitively; only the folder at the workspace root). The check runs on
the path as given and on its real path, so a symlink into `.pomade` is refused too. Listings leave
`.pomade` and links into it out, watch events for paths inside it are never delivered, and the
folder picker refuses a choice inside it like one outside its root. `pomade-kit`'s
`isPomadeFolderPath` is the rule. One exception: the `cwd` of `agentTabs.launch` and `agentTabs.resume`
may be a git worktree under `.pomade/worktrees` (§4 `agentTabs`).

```ts
interface ProjectRef {
  id: string;              // stable: survives project renames and moves
  kind: "project" | "workspace";
  name: string;            // "Workspace" for the Workspace project
  root: string;            // workspace-relative; "" for the Workspace project
}
```

### `host` (no capability)

| Method | Params | Result |
|---|---|---|
| `host.info` | — | `{ pomadeVersion, hostApi, appId, startId, surface, icon?, route, key?, kind?, skills, visible? }` — the `welcome` values; `visible`, for a frame: whether the person can see it now (below); `startId`, this launch of Pomade's id; and `skills: { name, path: string \| null }[]`: each manifest skill's name and the absolute path of its folder in the installed (or folder-linked) build; `null` for a dev-server link |

- **`startId`** names this launch of Pomade: a new opaque string at every start, the same for every
  frame and socket connection, every reconnect and every workspace load within it. A backend that
  acts once per Pomade start (a "Pomade started" job) keys on it; `pomade.ready` carries it too.

| Event | Payload | When |
|---|---|---|
| `visibility.changed` | `{ visible: boolean }` | the person can see this frame now, or no longer; sent to that frame alone, without subscribing |

- **Visibility.** `visible` is true only while the frame can be seen: a tab frame while its tab is in front in
  the active project, a panel frame while its panel shows, an overlay while it is open, a screen frame while
  its screen is in front (a tab or panel behind a screen is not) — and Pomade's window is neither minimized
  nor wholly hidden: covered by other windows, on another Space, the display asleep or locked, as macOS
  tells. Listen first, then ask `host.info`, and no change is missed. It is for what only matters while
  someone looks: streaming, polling, marking read.
- What `visible` cannot see: a window covered in part, the frame's own part included, counts as seen; so
  does a frame under one of Pomade's dialogs, an overlay, a picture or a popup, one scrolled out of the
  frame's view, and one nobody is looking at. macOS tells of a covered window with a short delay. A backend
  and a command have no frame: no `visible`, no event.

### `strip` (no capability)

| Method | Params | Result |
|---|---|---|
| `strip.setBadge` | `{ icon: string, count: integer ≥ 0, urgent?: boolean, waiting?: boolean }` | `{}` |

- Sets the badge on one of the app's own strip icons; any frame of the app may set any of its
  icons. `count: 0` clears it; `urgent: true` paints it red; `waiting: true` amber and hollow — something
  waits for the user, nothing is held up by it. `urgent` wins when both are set. A Pomade that does not know
  `waiting` accepts the call and shows the plain badge. An icon the manifest does not declare is
  `invalid-params`.
- Badges live while the app runs: when its frames reload (update, relink) or it becomes
  unavailable, its badges clear, and the app sets them again.

### `project.read`

| Method | Params | Result |
|---|---|---|
| `project.getActive` | — | `ProjectRef` — the Workspace project when no project is active |
| `project.list` | — | `{ workspace: ProjectRef, groups: GroupInfo[], projects: ProjectInfo[] }` |
| `project.getSettings` | `{ projectId }` | `{ settings: Record<string, JsonValue> }` |
| `project.getAgents` | `{ projectId }` | `{ visibleAgents: string[] }` |
| `project.getScopeFolders` | `{ projectId }` | `{ paths: string[] }` — the calling app's scope folders, in the order added |

| Event | Payload | When |
|---|---|---|
| `project.changed` | `ProjectRef` | the user or an app (`project.activate`, §4) switches project (the Workspace project included), or the active project is renamed or moved; delivered to hidden frames too. It reports the *active* project to every frame, a tab frame included — a tab that shows its own project's data keeps the `welcome` project and ignores it |
| `project.updated` | `{ project: ProjectInfo, changes: ProjectChange[] }` | a project's group, visible agents, icon or the app's own settings for it changed (§4 `events`: subscribe to it) |

```ts
interface GroupInfo {
  id: string;                 // stable
  name: string;
  parentId: string | null;    // groups nest; null = top level
  path: string[];             // names from the top level down: ["Building tools", "Tools"]
  icon: ProjectIcon | null;   // as the Projects panel shows it; null = none chosen
}
interface ProjectInfo extends ProjectRef {
  kind: "project";
  groupId: string | null;     // null = ungrouped
  groupPath: string[];        // the group's path; [] when ungrouped
  icon: ProjectIcon | null;   // as the Projects panel shows it; null = none chosen
}
type ProjectIcon =
  | { kind: "emoji"; text: string }                  // a glyph, drawn as text
  | { kind: "picture"; url: string; tint: boolean }; // a data: URL; tint = a one-colour mark
```

- `project.list` is the Projects panel's tree in Projects panel order: each group, then its projects, then its
  sub-groups; ungrouped projects at Ungrouped's place among the top-level groups. `workspace` is
  the Workspace project (the Projects panel's Workspace row).
- **Icons.** `icon` is what the Projects panel draws for the project or group: the emoji the user
  chose → `emoji`; a mark from Pomade's icon library → `picture` with an SVG and `tint: true` — a
  one-colour mark the app draws in its own colour (CSS `mask-image` over `currentColor`), as Pomade
  draws it in its; a picture the user chose → `picture` with `tint: false`, a WebP square of
  `PROJECT_ICON_PICTURE_SIZE` (128) px cropped to its middle, as the panel crops it; none chosen, or a
  picture whose file does not load → `null`, where Pomade shows its default glyph and the app draws
  its own. An emoji wins over a picture set beneath it, as in the panel.
- **A picture is a `data:` URL**, so it loads in any frame whatever its origin, needs no key of
  Pomade's, means the same to a backend and stays good across Pomade restarts. A frame's own
  Content-Security-Policy must allow `data:` in `img-src` (no policy, or none for images, does). The
  square keeps it small whatever file the user picked; Pomade makes each one once per run.
- A project's new icon (chosen, changed, taken away) is a `project.updated` with `changes: ["icon"]`,
  always alone. A group's new icon sends no event: the next `project.list` has it.
- **Absent `icon`** (`pomade-kit` types it optional) = a Pomade that doesn't send icons (before
  0.5.0); an app draws its default as for `null`. This Pomade always sends it.
- `project.list` is complete when it answers: asked before the workspace's projects are loaded — a
  backend that connects at launch, before `pomade.ready` — it waits for them and never answers a
  partial list. With no workspace open it waits for one; over the socket that wait ends in
  `not-ready` after 10 s.
- **Stable ids.** A project's `id` never changes — a rename, a move to another folder, a regroup
  keep it — so an app stores project ids and resolves name and root through `project.list` or
  `project.getActive`.
- **Per-project app settings** (e.g. a Board's backlog folder) are the calling app's own: each app
  reads and writes only its entry, identified by its frame. They are plain JSON (`JsonValue`:
  strings, finite numbers, booleans, null, arrays, objects; at most 32 levels deep) and live
  with the project in the workspace config — git-synced, kept through renames and moves, removed
  with the project. A project without settings answers `{ settings: {} }`.
- **Visible agents** are the agents the project's "+" menu offers: roster ids, or `["*"]` for
  every agent. The Workspace project offers every agent (`["*"]`).
- An unknown `projectId` is `not-found`. The Workspace project (`"__workspace__"`) has no settings
  (`invalid-params`).

### `project.write`

| Method | Params | Result |
|---|---|---|
| `project.setSettings` | `{ projectId, settings: Record<string, JsonValue> }` | `{ settings }` — the app's settings after the merge |
| `project.setAgents` | `{ projectId, visibleAgents: string[] }` | `{}` |
| `project.addScopeFolder` | `{ projectId, path }` | `{ path }` — the path as stored |
| `project.removeScopeFolder` | `{ projectId, path }` | `{}` |

- `setSettings` merges `settings` into the app's settings for the project; a `null` value removes
  its key. Non-JSON values are `invalid-params`, and so is a result over **64 KiB** as UTF-8
  JSON (nothing is written).
- `setAgents` replaces the visible-agents list: non-empty ids without `/`, `\` or line breaks,
  trimmed and de-duplicated in order; `["*"]` alone means every agent, `[]` means none (mixing `"*"` with ids is
  `invalid-params`). The Workspace project's list cannot be set (`invalid-params`). The list is also
  the agents an app may start in the project (§4 `agentTabs`, "Only an agent the project offers").
- **App scope folders.** `addScopeFolder` puts a folder in
  the project's scope: its files count as the project's — no `Outside this project` mark, the
  editor header's short path. `path` is workspace-relative or absolute, inside or outside the
  workspace, existing or not (the app may create it later); it is stored workspace-relative when it
  lies inside the workspace, absolute otherwise (`pomade-kit/protocol`'s `scopeFolderPath`). Whether
  an absolute path lies inside the workspace is decided segment by segment, ignoring case and Unicode
  normalization (as the macOS volume does); the part below the workspace is stored as given. The
  workspace root, a folder that contains the workspace (`/` among them), a relative path climbing out
  of the workspace and a `~` path are `invalid-params`, the workspace's `.pomade` folder `capability-denied`. Adding a folder the app has
  is a no-op; removing one it does not have too. At most 64 per app per project
  (`SCOPE_FOLDERS_MAX`; one more is `invalid-params`). Each app sees and changes only its own. The
  Workspace project has none (`invalid-params`).
- Pomade keeps scope folders per project and machine (with the project's state, not in the
  workspace config: an absolute path means nothing on another machine), never shows them in the file
  tree, and applies them only while their app is hosted (installed or dev-linked) and available: an
  app that is missing or unavailable (a broken update, a dev server down) keeps its folders, unapplied,
  and they apply again when it is back. Removing the app (`pomade apps remove`, at once or at the next
  start) deletes them; unlinking a dev link does not. Removing the project removes them with it.

### `project.activate` (`tabs.open`)

| Method | Params | Result |
|---|---|---|
| `project.activate` | `{ projectId: string }` | `{}` |

- Brings a project to the front: it becomes the active project, exactly as a click on its row in the
  Projects panel does — its own active tab shows, and no tab is opened, focused or reordered (to
  focus a tab, `agentTabs.focus` or `tabs.openApp`). `"__workspace__"` is the Workspace project. The
  project already active answers `{}` and changes nothing. An unknown `projectId` is `not-found`; a
  missing or non-string one is `invalid-params`. `project.changed` reaches the app's frames as for any
  switch.
- The switch is one Pomade makes on its own: the Projects panel unfolds the groups around the project's
  row and scrolls it into view, as for `tabs.openFile` or `agentTabs.focus`.
- The capability is `tabs.open`, the one every other call that switches the project in front needs
  (`tabs.openFile`, `agentTabs.focus`); `project.write` is for what a project stores, not for
  where the person is. It answers a frame and the socket alike (`projectId` has no default there).

### `project.create`

| Method | Params | Result |
|---|---|---|
| `project.create` | `{ name: string, groupId?: string \| null, folder: { new: path, git?: boolean } \| { existing: path, git?: boolean } }` | `{ project: ProjectRef, gitProblem?: string }` |

- Adds a project to the workspace as Pomade's New project dialog does. `folder.new` is created, with
  its missing parents, and must not exist yet; `folder.existing` must be a folder already. `git` starts
  a repository with a first commit `Start <name>` — default `true` for a new folder, `false` for an
  existing one, as the dialog's "Track with git"; a folder that already is a repository is left as it
  is. The project joins the end of its group (`groupId`, any depth; absent or `null` = ungrouped) with
  every agent visible. It is **not** made active (`project.activate` does that); `project.created`
  reaches subscribers (§4 `events`).
- `gitProblem` is there only when `git` was asked and the repository or its first commit could not be
  made — git does not know the user's name and email, say: the message says what to run. The project
  is created all the same, as in the dialog.
- **Refused before anything is written**, in this order — the params, the folder on disk, the
  workspace's projects and groups:
  - `invalid-params`: `name` not a non-empty line (it is trimmed); `groupId` not a string or `null`;
    `folder` without exactly one of `new` and `existing`, a path not a non-empty string, `git` not a
    boolean; `git: true` on an existing folder that another repository tracks (the dialog does not
    offer it).
  - `outside-workspace`: an absolute path, one climbing out of the workspace, or one that reaches outside
    it by a symlink. `capability-denied`: the workspace's `.pomade` folder (§4).
  - `already-exists`: a new folder that exists; the workspace root (the Workspace project's folder); a
    folder that already is a project's; a name another project has, or `Workspace`. Names and folders
    are compared ignoring case and Unicode normalization, as the macOS volume does (`sameProjectKey`).
  - `not-found`: an existing folder that does not exist; a `groupId` that names no group.
  - `io-error`: an existing "folder" that is a file; a new folder below a file.
- A folder inside another project's folder, or holding one, is allowed, as in the dialog.
- The capability is `project.create`, its own: `project.write` is for what a project stores, and an app
  that only changes project settings cannot add projects. It answers a frame and the socket alike.
- `pomade-kit/protocol`'s `checkProjectCreateParams` and `projectCreateRefusal` are the rules.
- Out of scope: creating groups, moving a project to another group.

### `files.read`

| Method | Params | Result |
|---|---|---|
| `files.readFolder` | `{ path, recursive?: boolean, frontmatter?: boolean }` | `{ entries: FileEntry[] }` |
| `files.watch` | `{ path, recursive?: boolean }` | `{ watchId: string }` |
| `files.unwatch` | `{ watchId }` | `{}` |
| `files.reveal` | `{ path, projectId?: string }` | `{}` |

```ts
interface FileEntry {
  path: string;                 // workspace-relative
  name: string;
  kind: "file" | "dir";
  size: number;                 // bytes; 0 for dirs
  mtimeMs: number;
  // only when frontmatter: true, only for Markdown files:
  frontmatter?: Record<string, unknown> | null;   // null = the file has no frontmatter block
  frontmatterError?: string;    // the block is not valid YAML, not a mapping, or never closes — the entry is still returned
}
```

- `recursive` includes sub-folders (`done/`). The workspace's ignored items (`.git`,
  `node_modules`, …) apply to every listing and to watch events. Unreadable files are reported
  (`frontmatterError`), never dropped. `readFolder` on a file is an `io-error`.
- Frontmatter is the leading `---` YAML block (the same block detection as Pomade's editor),
  parsed with js-yaml's `JSON_SCHEMA`: values are plain JSON — `created: 2026-11-09` stays the
  string `"2026-11-09"`, never a `Date` — so the same values cross `postMessage` and, later, the
  socket unchanged. A top-level block that is not a mapping (including `null` / `~`) is a
  `frontmatterError`; a block with no keys (blank or comments only) is `{}`; `---` directly
  followed by `---` is not a block, as in the editor. A first `---` line with no closing `---`
  line (including `---` directly followed by `---`, and a closing `---` at the very end of the
  file without a newline after it) is a `frontmatterError` ("the leading --- block is not closed"),
  the same files a field or body write refuses. Non-finite numbers (`.inf`,
  `.nan`) arrive as their source text, e.g. `".inf"`. CRLF files parse like LF files.

| Event | Payload | When |
|---|---|---|
| `files.changed` | `{ watchId, changes: FileChange[] }` | something under a watched path changed |

```ts
interface FileChange {
  kind: "create" | "change" | "delete" | "rename";
  path: string;                 // workspace-relative; the new path for a rename
  oldPath?: string;             // rename only
}
```

- `files.watch` on a missing path is `not-found`; watching a single file is allowed;
  `files.unwatch` with an unknown id returns `{}`. A folder rename is one `rename` change.
- `files.reveal` shows a file or folder in Pomade's Files panel: the panel opens (an expanded side
  panel showing Files), the tree expands down to `path`, selects it and scrolls it into view —
  the same reveal as the file tree's "Reveal in tree". A folder is also expanded itself. `path` is
  workspace-relative and may be `""` (the workspace root, which only opens the panel). `projectId`
  names the project whose panel shows it — default the frame's own project (§4 "tabs.open"), the
  Workspace project for a backend or a command (§3 "Socket"); `"__workspace__"` is its id; an unknown id is
  `not-found`. A path outside that project's folder (but inside the workspace) is shown in the
  Workspace project's panel instead. Pomade switches to the project that shows it. A missing path is
  `not-found`, a path escaping the workspace `outside-workspace`, one at or inside `.pomade`
  `capability-denied`. A path inside an ignored folder (`node_modules`, …) is not listed by the tree,
  so nothing is selected; the call still succeeds.
- Served from Pomade's single platform watcher — apps never start their own. Changes reach the
  app within ~1 s; bursts arrive batched. A watcher that cannot tell a rename from a
  delete + create reports the pair.
- Every change after `files.watch` returns is reported, including one made milliseconds after it
  and the second of two quick writes to one file: Pomade re-reads the watched scope right after
  registering and after each batch until a re-read finds nothing new, and reports what the
  native watcher missed like any other change (it can arrive up to ~1.5 s after it happened). An
  app does not need to re-read the folder after registering, beyond its first read. In a scope of
  more than 5000 entries only the paths of the latest batch are re-read.

| Method | Params | Result |
|---|---|---|
| `files.readFile` | `{ path, frontmatter?: boolean }` | `{ content: string, size: number, mtimeMs: number, frontmatter?, frontmatterError? }` |
| `files.pickFolder` | `{ root?: string, initial?: string }` | `{ path: string \| null }` |
| `files.pickFile` | `{ under?: string, extensions?: string[] }` | `{ path: string \| null }` |

- `readFile`: the file's text decoded as UTF-8; `size` in bytes. `content`, `size` and `mtimeMs`
  come from one open file, so `mtimeMs` is the read text's — the value a conditional write takes
  as `ifMtime`. With `frontmatter: true` a Markdown file's result also carries its frontmatter
  record exactly as `readFolder` reports it (`frontmatter` or `frontmatterError`, same parsing),
  from the same text; another file gets neither. A folder is `io-error`; `path` must name an
  entry below the root (`""` is `invalid-params`).
- `pickFolder` asks the user for a folder with the native folder dialog (a new folder can be
  made in it) and answers its workspace-relative path, or `null` when the user cancels. `root` is
  a project id whose folder bounds the choice — absent or `"__workspace__"` for the whole
  workspace; an unknown id is `not-found`. The dialog opens at `initial` when it is a folder
  inside the root, else at the root. The dialog cannot be fenced in, so a folder outside the root
  (by its real path) is refused in the dialog's own message and the dialog opens again at the
  root, until the user picks a folder inside it or cancels. The answer is the folder's real path.
- `pickFile` asks the user for a file with the native file dialog and answers its workspace-relative
  path, or `null` when the user cancels. `under` is a workspace-relative folder that bounds the
  choice and where the dialog opens — absent or `""` for the whole workspace; a missing folder or a
  file is `not-found`, a path at or inside `.pomade` is `capability-denied`. `extensions` are the
  kinds of file the dialog offers, without the dot and case-insensitive (`["md", "txt"]`; a
  non-empty list of letters and digits, else `invalid-params`); absent = any file. The dialog cannot
  be fenced in, so a file outside `under`, of another extension (by its real path) or inside
  Pomade's own `.pomade` folder is refused in the dialog's own message and the dialog opens again at
  `under`, until the user picks a fitting file or cancels. The answer is the file's real path.

| Method | Params | Result |
|---|---|---|
| `files.findByName` | `{ words: string[], projectId?: string, within?: string[] }` | `{ results: WordMatches[] }` |

```ts
interface WordMatches {
  word: string;                 // as asked
  matches: NameMatch[];         // nearest first, at most FIND_BY_NAME_MAX (20)
  more: boolean;                // the word had more matches than `matches` holds
}
interface NameMatch {
  path: string;                 // workspace-relative
  kind: "file" | "dir";
  level: "project" | "group" | "workspace";
}
```

- Looks a list of words up in Pomade's name index, the one behind Cmd+hover in a terminal and the
  Editor, and answers each word on its own, in the order asked. A word is a file or folder name
  (`VISION.md`), a name without its extension (`VISION` finds `VISION.md`; `LICENSE` finds `LICENSE`),
  or a path — whole from the workspace root or its last segments (`docs/VISION.md`); a trailing `/`
  asks for folders only. Matching ignores case and goes by whole segments (`docs-reviewed/x.md` does
  not match `session-docs-reviewed/x.md`). The index skips the workspace's ignored items, `.pomade`
  and the build and vendor folders (`node_modules`, `dist`, `build`, …); a symlink is listed by its
  name as a file. An empty word, or one of only `.` and `/`, answers no matches.
- **Levels, nearest first.** `projectId` is the project the search starts from — default the frame's
  own project (§4 "tabs.open"), the Workspace project for a backend or a command. A match inside its
  folder is at the `project` level; inside the folder of a project in its group — the top-level group
  with all its sub-groups — at the `group` level; anywhere else at the `workspace` level. The
  Workspace project has only the `workspace` level, an ungrouped project no `group` level. Matches
  come by level, then a name in the word's exact case, then the index's walk order. The cut at
  `FIND_BY_NAME_MAX` fills the nearest level first, so it never hides a nearer match: a caller that
  stops at the first level with matches sees that level whole whenever it holds 20 or fewer.
- `within` (project ids, `"__workspace__"` = the whole workspace) keeps only matches inside those
  projects' folders. At most `FIND_BY_NAME_WORDS_MAX` (200) words per call; more, a non-string word,
  or an empty `within` is `invalid-params`. An unknown `projectId` or `within` id is `not-found`.
- The groups are read when the call is served: a project moved to another group changes the levels of
  the next call. `pomade-kit/protocol` holds the rules both hosts apply (`nameScope`, `parseNameWord`,
  `nameWordMatches`, `rankNameMatches`, `checkFindByNameParams`).

### `files.write`

| Method | Params | Result |
|---|---|---|
| `files.create` | `{ path, content?: string }` | `{}` |
| `files.write` | `{ path, content: string, ifMtime?: number }` | `{}` |
| `files.setField` | `{ path, key: string, value: FrontmatterValue, ifMtime?: number }` | `{ changed: boolean }` |
| `files.removeField` | `{ path, key: string, ifMtime?: number }` | `{ changed: boolean }` |
| `files.setKeyLines` | `{ path, key: string, text: string, ifMtime?: number }` | `{ changed: boolean }` |
| `files.setBody` | `{ path, body: string, ifMtime?: number }` | `{ changed: boolean }` |
| `files.move` | `{ from, to }` | `{}` |
| `files.delete` | `{ paths: string[] }` | `{ results: { path, ok, error? }[] }` |

```ts
type FrontmatterValue = string | number | boolean | null | string[];   // null writes `key:`
```

- **Field-only frontmatter writes.** `setField` and `removeField` run `pomade-kit`'s
  `setField` / `removeField` — the code Pomade's editor runs: only the key's own lines change;
  every other byte of the file (other keys, their quoting, comments, blank lines, key order, the
  body, CRLF line endings) stays identical. A missing key is appended at the end of the block (a
  file without frontmatter gets a block). A string is written plain when it reads back as the
  same string, else double-quoted; a list keeps its flow or block style. A refusal is
  `unreadable-frontmatter`, `unsupported-key`, or `invalid-params` (empty key, a key with a line
  break, a non-finite number).
- **A key as its own YAML lines.** `setKeyLines` writes one frontmatter key whose value
  `setField` does not take — a mapping (a Planner item's `repeat:` rule), a list of mappings, a
  block scalar. `text` is the key's lines verbatim: `key:` at column 0, then indented lines (for
  example `pomade-kit/schedule`'s `formatSchedule("repeat", schedule)`); CRLF or one trailing line
  break is fine, and the lines are written with the file's own line endings. It runs
  `pomade-kit`'s `setKeyLines`: the key's existing lines are replaced in place, or the lines are
  appended at the end of the block (a file without frontmatter gets a block); every other byte of
  the file stays, as with `setField`. `text` that does not start with `key:`, holds a blank or
  column-0 line after it, holds another key, or is not valid YAML is `invalid-params`;
  `unreadable-frontmatter` and `unsupported-key` as for `setField`.
- **Body writes.** `setBody` replaces everything after the frontmatter block and the blank lines
  that follow it, keeping the block's bytes; `body` is written as given. Without a block it
  replaces the whole text; a first `---` line that never closes is `unreadable-frontmatter`.
- `changed: false` means the bytes were already identical: nothing is written, the mtime stays,
  no watch event fires.
- **Conditional writes.** `write`, `setBody`, `setField`, `removeField` and `setKeyLines` take
  `ifMtime`, the `mtimeMs` the app read (`readFile`, a `readFolder` entry). The write happens only
  while the file's mtime is exactly that value; otherwise the call fails with `changed-on-disk`
  and the file is untouched — a stale `ifMtime` is refused even when the write would change
  nothing. `ifMtime` that is not a finite number is `invalid-params`. The guarantee: Pomade
  runs app writes to one file one at a time, does the slow work first (read, edit, write the new
  text to a temporary file beside it), then checks the mtime with a `stat` issued synchronously
  right before the synchronous `rename` that puts the new text in place. No other write of
  Pomade's — another app's, the editor's save — can run between the check and the rename.
  Another process (an agent, git, an editor) can still land a write between those two
  consecutive system calls, microseconds apart; POSIX has no compare-and-rename, so that is the
  smallest gap the filesystem allows. APFS keeps mtimes to the nanosecond and `mtimeMs` carries
  them to a fraction of a microsecond, so two writes in a row never share an mtime. A writer that
  restores a file's old mtime (`touch -r`) is not seen.
- App writes to one file run one at a time, in the order they arrive, so concurrent field writes
  to one file — from one app or several — never lose each other's change.
- `create` makes a new file and any missing parent folders; `content` defaults to `""`; a taken
  path is `already-exists`. `write` replaces an existing file's whole text (`not-found` when it
  does not exist, `io-error` for a folder). `move` moves or renames a file or folder, creating
  missing parent folders; a symlink moves as the link itself. A taken `to` is `already-exists`; a
  folder moved into itself is `invalid-params`; `from` equal to `to` is a no-op.
- `delete` moves files to the macOS Trash (Finder can put them back). Each path is checked and
  deleted on its own, in the order given, and reported as `{ path, ok, error? }` with `path` as
  passed: the path rule above (`.pomade` → `capability-denied`, an escape → `outside-workspace`), a
  missing file → `not-found`, a folder or the root → `invalid-params`, a failed move to the Trash →
  `io-error` — for that entry only; the other paths still go. A symlink goes as the link itself,
  never its target (a link to a folder counts as a folder; a link into `.pomade` is refused). The
  call itself fails only when `paths` is not a list of strings or holds more than 1000
  (`FILES_DELETE_MAX_PATHS`) — `invalid-params`. `[]` answers `{ results: [] }`.
- Every write is atomic: a reader sees the old file or the new one, never a partial write. A
  replaced file keeps its permission bits; a symlinked file is written at its target, and the link
  stays a link. Paths follow the rule above and must name an entry below the root; a write that
  would land outside the workspace through a symlinked file or folder is `outside-workspace`.
- **Disk is truth** ([[PLATFORM]] rule 8). An app's write is an external write for Pomade's
  editor: a doc open with unsaved edits shows *"File changed since your edits"* and neither the
  buffer nor the file changes on its own; a doc without unsaved edits shows the changed-on-disk
  notice; a deleted doc shows *"This file no longer exists on disk"* and keeps its buffer — saving
recreates the file. Watches (`files.watch`) report the app's own writes and deletes like any
other.

### `files.symlink`

| Method | Params | Result |
|---|---|---|
| `files.symlink` | `{ path, target }` | `{}` |
| `files.removeSymlink` | `{ path }` | `{}` |

- For example `files.symlink({ path: "Projects/alpha/links/spec", target: "Knowledge/specs/alpha" })`
  with `"symlinks": ["Projects/*/links"]`.
- `path` must sit directly in a folder one of the manifest's `symlinks` patterns matches, reached
  without passing through a symlinked folder; otherwise `capability-denied` — so a link lands
  exactly where the manifest says. Missing folders on the way are created.
- `symlink` writes a **relative** link to `target`, an existing workspace path (`not-found`
  otherwise); a taken `path` — a file, a folder or another link — is `already-exists`.
- `removeSymlink` removes the link itself and never what it points to; anything at `path` that
  is not a symlink is `invalid-params` and stays.
- Listings report a link as what it points to (`files.readFolder`).

### `tabs.open`

| Method | Params | Result |
|---|---|---|
| `tabs.openFile` | `{ path, projectId?: string }` | `{}` |
| `tabs.openTerminal` | `{ cwd, command?: string, title?: string, projectId?: string }` | `{}` |
| `tabs.openAttached` | `{ session: { app, session }, title?: string, projectId?: string }` | `{}` |
| `tabs.openLink` | `{ url: string, projectId?: string }` | `{}` |

- The tab opens in `projectId`'s tab strip — default the frame's own project, the Workspace project
  for a backend or a command (§3 "Socket"); `"__workspace__"` is its id; an unknown id is `not-found` —
  right of that project's active tab, becomes its active tab, and Pomade switches to that project.
- **A frame's own project.** A call that names no project acts in the project of the frame that made
  it ([[PLATFORM]] rule 9): a **tab** frame's is the project whose tab strip holds its tab (the
  `welcome` project), even while another project is in front; a **panel** or **overlay** frame's is the
  active project. The same default holds for every call whose `projectId` is optional (`files.reveal`, `files.findByName`,
  `git.reveal`, `tabs.openApp`, `agentTabs.launch` / `resume`). A tab frame's call that names no
  project is a background act of a tab the user may not be looking at: when its project is not the one
  in front, the tab opens there and the project in front **stays in front** (Pomade does not switch).
  Naming the project, even the tab's own, switches as above; `files.reveal` and `git.reveal` always
  switch — showing the result is their whole effect. `project.getActive` and `host.info` still report
  the project in front.
- `openFile` opens the file in an editor tab, or focuses the tab already showing it. `path` must
  be a file (`not-found` / `io-error` for a folder). A tab whose file lies outside the project it
  is in carries Pomade's orange ⚠ mark, tooltip "Outside this project" (red, "Outside the
  workspace", for an absolute path; "2+ copies open across projects" when the same file is open in
  another project too). To open a file without the mark, name the project that holds it as
  `projectId`, or `"__workspace__"` for a file outside every project.
- **The opened editor takes the keyboard focus** when its tab is in front (not a tab frame's
  background call, above): a fresh tab with its caret at the start of the document's first line —
  for a file with a frontmatter block, the first line after it, in the raw, live and rendered views
  alike — and a tab already open with its caret where it was. Called while an overlay is open (from
  the overlay itself, or anywhere else), the overlay keeps the keyboard until it closes; its close
  then hands the focus to the opened tab instead of returning it where it was. The last such tab
  opened wins.
- `openTerminal` opens a terminal (Pomade's interactive login shell) in the folder `cwd` (`""` =
  the workspace root; a file is `io-error`). `command`, one non-empty line, is typed and run once
  the shell is ready; the tab's Relaunch runs it again. `title` (trimmed, non-empty) names the
  tab; default the command, else the shell's own numbered title.
- `openAttached` opens — or focuses, one per session per project — a terminal tab attached
  to a session an app's keeper holds (§2 "Backends", the keeper socket). `session.app` is the owning
  app's id, `session.session` the session's id in its keeper (`^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`). Any
  app may open any app's session by reference; the owner is not asked. The tab shows the session's
  earlier and live output, takes input, and closing it only detaches. `title` (trimmed, non-empty)
  replaces the session's own title; the tab always shows the owner's name after it ("Coda web ·
  Runner"). The session need not exist yet, nor the keeper run: the tab says so and attaches when it
  appears. A malformed reference is `invalid-params`. A notice whose action is `openAttached` (§4
  `notices`) opens this tab in one click; the posting app's own tab stays as it is.
- **The tab's header** shows the session's state: "Running", how it ended, or where the connection
  stands. While the session runs, the **status** its owning app sets in its keeper (`spawn` /
  `update` `status`, one line of at most 40 characters, `null` clears it; `pomade-kit`'s README
  "Attached terminals") shows there in place of "Running" — "Waiting for you". The keeper clears it
  when the session ends.
- `openLink` opens a web link exactly as a link clicked in Pomade's own views opens (a plain click, or
  Cmd+click): the person's **Web links open in** setting sends it to a new browser tab — placed, and
  switched to, as every tab above — or to the Mac's default browser, where nothing in Pomade moves and
  `projectId` is still checked. `url` is an absolute `http:` or `https:` address, opened as the URL
  standard writes it (`https://example.com/a%20b`); any other scheme — `file:`, `javascript:`,
  `mailto:`, `data:` — or text that is no URL is `invalid-params`. `pomade-kit`'s `checkWebLink` is the
  rule. The app is not told where the link went.
### `agentTabs`

The agent tabs Pomade runs: which session each one is bound to, its title, what the agent is doing
— and the calls that focus one, launch an agent, resume a session in a tab, send a text to an
agent that runs, interrupt the turn of an agent the app started, or close a tab the app opened.

| Method | Capability | Params | Result |
|---|---|---|---|
| `agentTabs.list` | `agentTabs.read` | `{ projectId?: string }` | `{ tabs: AgentTabInfo[] }` |
| `agentTabs.setTitle` | `agentTabs.write` | `{ tabId, title: string \| null }` | `{}` |
| `agentTabs.focus` | `tabs.open` | `{ tabId }` | `{}` |
| `agentTabs.launch` | `tabs.open` | `{ agentId, projectId?, groupId?, cwd?, mode?, model?, effort?, prompt?, background?: boolean, crewmate?: boolean }` | `{ tabId }` |
| `agentTabs.resume` | `tabs.open` | `{ agentId, sessionId, projectId?, groupId?, cwd?, mode?, model?, effort?, background?: boolean, crewmate?: boolean }` | `{ tabId }` |
| `agentTabs.sendText` | `agentTabs.write` | `{ tabId, text, sessionId? }` | `{ sent: true }` or `{ sent: false, reason }` |
| `agentTabs.close` | `agentTabs.write` | `{ tabId, endBackgroundWork?: boolean }` | `{ closed: true }` or `{ closed: false, reason }` |
| `agentTabs.interrupt` | `agentTabs.write` | `{ tabId }` | `{ interrupted: true }` or `{ interrupted: false, reason }` |

```ts
interface AgentTabInfo {
  tabId: string;
  projectId: string;           // "__workspace__" for the Workspace project, and for a group's session
  groupId?: string;            // a group's session only (`groupId` below): the top-level group it belongs to
  agentId: string;             // the roster id
  cwd: string | null;          // the folder the agent was launched in: absolute, symlinks resolved — the key of
                               // the agent's own session store; null until the launch has been seen
  launchedAt: string | null;   // ISO 8601; null until the launch has been seen
  sessionId: string | null;    // the bound session; null when none is bound (not prompted yet, or unsure)
  title: string;
  titleSource: "default" | "user" | "app";
  unnamed: boolean;            // an app marked the session unnamed
  state: "working" | "needs-you" | "idle" | "exited";
  seen?: boolean;              // false: a turn ended and the user has not looked at the tab since (`seen` below);
                               // absent = not known
}
```

- **`list`** — every agent tab, also the ones with no session yet (launched, not prompted), in
  Projects panel order (the Workspace project first), each project's in tab order, the groups' sessions
  last; with `projectId`, that
  project's only (`not-found` for an unknown id). A tab is an agent tab while an agent runs in it,
  or ran in it and the tab was not handed back: when the agent quits and its shell takes over, the
  tab is a terminal again and leaves the list.
- **Bindings over time.** `sessionId` follows the tab: the session a fresh agent starts, the one a
  resume names, a new one after a clear (claude `/clear`, `/reset`, `/new`; codex `/clear`, `/new`)
  or a fork (claude `/branch`, codex `/fork`) — at the first message after it, however late — the one an in-session `/resume` adopts. Claude's
  `/fork` starts a copy in the background and keeps the tab on its own session, so the binding stays.
  Pomade binds a session only when it knows which tab started it; when it cannot tell (two tabs
  prompted at once in one folder), `sessionId` is `null` rather than a guess. Each change of
  `sessionId` is an `agentTab.changed` that says why (`AgentTabSessionChange`, §4 `events`): the
  cause comes from what Pomade saw — the agent's launch, the command typed in the tab, the new
  transcript's own record of its parent — never from a guess.
- **State** is read from the agent's own output: `working` on a turn; `needs-you` at a permission,
  folder-trust or question prompt, and on a screen Pomade does not recognise; `idle` waiting for the next
  prompt, and until the output says otherwise;
  `exited` when no agent process runs in the tab — it ended under a dead tab, or the tab was
  restored from an earlier run and has not been revived yet.
  A turn that ends while the user's unsent text stands in the input box is over all the same: `idle`.
  `idle` therefore does not promise an empty box; `sendText` and `close` look at the box themselves and
  answer `draft`.
- **Seen.** `seen: false` — a turn of the agent ended while the user was not looking at the tab, and they have
  not looked since. Looking at a tab means that it is the active tab of the active project, no app's screen
  lies over it, and Pomade's window has the focus; typing into the agent counts too (an app's popup can show
  the tab's terminal elsewhere). It stays `false` while the agent works on a next turn, and across a restart of
  Pomade. `true` — no turn ended unseen. A permission prompt is not the end of a turn: `state` says it. Absent
  for a group's session, which is never a tab in front, and in a Pomade that does not know the field: take
  absent as seen. `seen` is not the tab's red dot, which also stands for a prompt, a bell or "Mark unread", does
  not ask for the window's focus, and stays on a tab that came in front with its project.
- **`setTitle`** names the tab (`titleSource: "app"`). `title` is trimmed, one line, 1–200
  characters. `null` marks the session **unnamed**: the tab shows its default title (the agent's
  name) in italics with an "unnamed" dot. Any later title — the app's, or the user renaming the tab
  (`titleSource: "user"`) — ends the mark, and so does the agent quitting. An unknown tab is
  `not-found`.
- **`focus`** — the tab's project becomes active and the tab its active tab. A group's session is in no
  tab strip: `invalid-params`. A tab of an earlier run still waiting to come back (its project not
  opened since the restart, state `exited`) comes back as a click on it would: with its project, its
  agent resumed on its session in the tab.
- **`launch`** starts a roster agent (§4 "Platform reads of app APIs") in a new tab, right of the
  project's active tab, and switches to it (unless `background`, below). The project of `launch` and `resume` is `projectId`,
  default as for `tabs.open` (the frame's own project, the Workspace project for a backend or a command). `cwd` (workspace-relative, path rule; default the
  project's folder) must be a folder: a missing one is `not-found`, a file `io-error`, one in the
  workspace's `.pomade` folder `capability-denied` — except a worktree (below). `mode` (default `"normal"`) is one of the agent's modes: its
  `args` follow the command. `model` runs the agent on a model as its CLI names it (`"opus"`,
  `"gpt-5.5"`): `--model <model>` follows the mode's args, for Claude and Codex agents alike (every
  roster agent is one of the two CLIs). Pomade does not check that the model exists: an unknown one is
  the CLI's own error in the tab. It is trimmed and must be one word — empty, a blank, a line break, a
  control character or a leading `-` is `invalid-params`. Absent, the agent runs on its own model (its
  settings, or what its command or mode names). The named model wins: a model flag in the mode's `args`
  (`--model`, and Codex's `-m`) is left out, and a Claude command's own `--model` comes first, so the
  later one counts. Codex refuses the flag twice, so a Codex agent whose command itself names a model is
  `invalid-params` with a `model`; a shell alias that hides one is not seen, and its tab shows Codex's
  error. `effort` is the effort level, in the same form as `model` and not checked beyond it: Claude
  gets `--effort <effort>` (it takes `low`, `medium`, `high`, `xhigh`, `max`, and warns and uses its
  default on any other), Codex `-c model_reasoning_effort=<effort>` (it has no flag of its own). It
  follows the model, so it wins over the same setting in the mode's `args`. The tab keeps the model, the
  effort and its mode, and Pomade passes them again when it revives the tab. `prompt` (non-empty, at most 16384 characters) is submitted as the
  first prompt once the agent's input box is on screen, however long the agent takes to start — as
  one paste, the way `sendText` submits text — and starts the tab's
  session like a prompt the user types. An agent not in the roster, or whose command is not found,
  is `not-found`; an unknown mode is `invalid-params`.
- **`crewmate: true`** (`launch`, `resume`; default `false`, anything but a boolean is `invalid-params`) marks the
  tab a crewmate: an agent the app runs on the person's behalf, as a Group Leader runs its crew. Its tab
  keeps its own unread dot, but the dot does not add to its project's unread count in the Projects panel,
  nor to a folded group's. When the person quits Pomade, the confirmation names the crewmates working
  (`state: "working"`) on a bound session at that moment, per project — `2 crewmates are in the middle of
  work: 2 in QuizLab. They are cut off, and you can continue them after the next start.` — and asks with a
  plain `Quit`; only sessions the quit would lose (terminals, agents with no bound session) bring the red
  `Quit anyway`. A group's session (`groupId`) on a turn is named apart from the crewmates, as `the Group Leader of
  <group>` — `So is the Group Leader of Tools.` after the crewmates' sentence, or on its own `The Group Leader of
  Tools is in the middle of work.`. The tab keeps the mark
  while its agent runs, through a restart and the revive that follows it; when the agent hands the shell
  back the tab is a terminal again and the mark goes. A `resume` marks the tab it opens, so a crewmate whose
  session is resumed in a new tab stays one; a live tab it returns, or a tab of an earlier run it brings
  back, keeps the mark it has.
- **`groupId`** (`launch`, `resume`) starts a **group's session**: an agent session that belongs to a
  top-level group (`project.list` `groups`, `parentId: null`), not to a project — Crew's Group Leader. A
  sub-group is `invalid-params`, an unknown group `not-found`; `groupId` with `projectId`, or with
  `crewmate: true`, is `invalid-params`. `pomade-kit`'s `groupSessionProblem` is the group check.
  - **No tab strip.** The session's tab is in no project's strip and never comes to the front, whatever
    `background` says: no project or tab is switched, and nothing is focused. The app shows it in its
    screen's popups (§4 `popups`, `{ kind: "terminal", tabId }`), which offer no "Open in project" for it.
    `focus` is `invalid-params`; `setTitle`, `sendText`, `interrupt` and `close` work as for any tab, and
    `resume` of a session a group's session holds returns that tab as it runs.
  - **Folder and agent.** `cwd` is the app's choice, by the same rules; default the workspace root. Every
    roster agent may run there: the session has no project, so no project's agents list applies (as for
    the Workspace project). The agent's terminal gets `POMADE_PROJECT_ID=__workspace__`.
  - **In the list** it is the Workspace project's (`projectId: "__workspace__"`), with its `groupId`; a
    `list` with `projectId: "__workspace__"` includes it. `agentTab.promptDropped` and `agentTab.exited`
    name the Workspace project too, and a notice a command queues from its terminal is a Workspace notice.
    Its dot adds to no unread count, and none is set; the person's comments are never sent to it.
  - **Quit and restart.** A quit counts it among the agents still running. It is kept across a restart:
    Pomade revives it as soon as the workspace's tabs are restored — no project to wait for — in its mode,
    on its model and at its effort.
  - **Its end.** When its agent hands the shell back, or its shell ends, the tab closes
    (`agentTab.changed` `closed`); `resume` with `groupId` brings the session back. Deleting the group ends
    its sessions without asking beyond the group's own confirmation, which says so. A group that becomes a
    sub-group keeps its sessions.
- **Only an agent the project offers** (`launch`, `resume`). An app starts only an agent the project's
  visible agents list (`project.getAgents`; `["*"]` offers every agent, and so does the Workspace
  project). Another is `capability-denied`, with a message that names the project and the agent: `The
  project "QuizLab" does not offer the agent "claude-pm": …`. That holds for a `resume` that a live tab
  already holds too, so an agent taken out of a project is not started there again. An agent not in
  the roster is `not-found` first. The person changes a project's agents in its settings, an app with
  `project.setAgents`. Pomade checks its own list and asks no app. The roster app (`pomade-agents`) is not checked: its Roster and
  Sessions view start the agent and the project the person picks there, like the person's own starts in
  Pomade. `pomade-kit`'s `agentStartRefusal` is the rule.
- **`resume`** opens the session in a new tab (the agent's own resume command). `mode`, as for `launch`,
  adds that mode's `args` to the resume command (`claude --dangerously-skip-permissions --resume <id>`,
  `codex --dangerously-bypass-approvals-and-sandbox resume <id>`); absent, none of them. `model` and
  `effort`, in the same form and with the same flags as for `launch`, follow the resume args
  (`claude --resume <id> --model opus --effort high`, `codex resume <id> --model gpt-5.5 -c
  model_reasoning_effort=high`): an app that resumes a session whose tab is closed has no tab to keep
  them, and both CLIs resume on their configured model and effort otherwise. The named model wins over a
  model flag in the mode's `args`, and a Codex agent whose command names a model is `invalid-params` with
  a `model`, as for `launch`. Absent, the session resumes on what the agent's settings say. The new tab
  keeps the mode, the model and the effort the call names. A tab of an earlier run that this call brings
  back runs in the mode, on the model and at the effort it kept, each unless the call names another, which
  it then keeps. An unknown mode is `invalid-params`, even when a live tab holds the
  session. The call switches to the new tab. When a live tab is already bound to that session, that tab
  is focused and its id returned instead, as it runs (its mode, model and effort do not change) — two agents on one
  transcript would interleave it. A tab restored from an earlier run that holds the session and has not come
  back yet (its project not opened, or opening right then) is brought back on the session, focused and
  returned the same way: a resume never opens a second tab on a session a tab holds. One its project's
  opening is already bringing back comes back as that brings it, without the call's mode, model and
  effort. The session must exist in
  the agent's store for `cwd` (default the project's folder): else `not-found`.
- **`background: true`** (`launch`, `resume`; default `false`, anything but a boolean is
  `invalid-params`) opens the tab without bringing it to the front, whoever calls and whichever project
  is named: the active project, the active tab, the scroll position and the keyboard focus stay as they
  are.
  - The tab goes right of the project's active tab, after the ones opened there in the background just
    before it. In a project that is not in front and has no active tab, it becomes the active one: that
    is what opening the project shows. In the project in front, with no tab open, it joins the strip and
    no tab is active until the user picks one.
  - The agent runs at once, in a terminal of 80 × 24 until the tab is first shown. Its state, session and
    title are reported like any tab's.
  - The answer comes when the tab is open, before the prompt is submitted. The prompt goes in once the
    agent itself takes input; a folder-trust or permission dialog holds it back (`state: "needs-you"`)
    until the user answers it. When the agent ends or the tab closes first, the prompt is dropped and
    the tab leaves the list (`agentTab.changed` `closed`). When the agent shows neither its input box
    nor a dialog for 30 s, the prompt is dropped too: the launching app hears `agentTab.promptDropped`
    (§4 `events`) and the user gets a toast that can show the tab. The tab stays, and its agent may
    still start: `sendText` hands the text over once it takes one.
  - `resume` returns a live tab already bound to the session as it is, without focusing it. A tab
    restored from an earlier run that holds the session and waits for its project to be opened is brought
    back in place and returned.
  - **Several at once.** Each tab gets its own prompt. In one folder the prompts go in one after another,
    each once the tab before has its session (10 s at most), so each tab is bound to its own. Pomade still
    cannot tell two sessions apart when something else starts one in the same folder at the same moment
    (the user prompts another agent there, or a launch without `background`), or when the agent writes
    no transcript within 30 s of its prompt: `sessionId` then stays `null`, with no `session` change,
    while the agent works on. It is bound at the next prompt the user types in the tab, or by hand.
- **A worktree as `cwd`** (`launch`, `resume`). A git worktree Pomade made (**Check out to a worktree**)
  lies in its project's `.pomade/worktrees/<repo>/<branch>`. For the Workspace project that is inside the
  workspace's own `.pomade` folder, and `cwd` may name it, or a folder inside it. The folder must really
  be there and in a worktree (a `.git` file at its root), by its real path; everything else under
  `.pomade` stays `capability-denied`. `pomade-kit`'s `isPomadeWorktreePath` is the path's rule.
- **`sendText`** submits `text` to the agent that runs in the tab, as one message: several lines are
  one paste, the Enter goes with it. The tab may be in any project, in front or not; no project or tab
  is switched and nothing is focused. For frames, backends and commands alike. `text` is not blank and
  has at most 16384 characters (else `invalid-params`); the blanks around it and its control
  characters are dropped, and it can neither end the paste nor press a key. It is the session's prompt
  like one the user submits, so the first one binds the tab's session.
  - **A working agent** takes the text as its next message: Claude Code queues it and starts on it when
    the turn ends. `sent` means typed and submitted, not answered.
  - **`sent: false`** — the text was not typed. `reason` says why; the caller keeps the text and tries
    again on `agentTab.changed` of the tab:

    | `reason` | Why | What tells that it may work now |
    |---|---|---|
    | `needs-you` | the agent waits for the user — a permission, folder-trust or question prompt, where the Enter would answer it — or its input box is not on screen (a menu is open; it has not drawn it within 3 s of the call) | `state` (`needs-you` → `idle` or `working`) |
    | `exited` | no agent runs in the tab: it quit and the tab is a plain terminal, or the tab was restored and not revived yet (it waits for its project to be opened) | `opened` or `state`, when an agent runs in it again |
    | `other-session` | the tab is not known to be on the session `sessionId` names | `session` |
    | `draft` | the user has unsent text in the agent's input box and it cannot be set aside | `state`, when they submit it; none when they delete it |

    While Pomade is still restoring the tabs of its last run, the call waits for them, and answers the
    error `not-ready` when that takes longer than the call may (7 s); try again.
    A tab that is closed or unknown is the error `not-found`. The checks run in the order `not-found`,
    `exited`, `other-session`, then the screen. A text never brings back a tab that waits to come back
    and never starts an agent; `focus`, or a `resume` of its session, brings it back,
    and the text sent again then goes to the resumed session.
  - **`sessionId`** makes the call for that session only. It is refused as `other-session` also when
    Pomade is not sure: the tab's `sessionId` is `null`, or the user cleared, forked or resumed in the
    tab and the new session is not bound yet — meanwhile the list still shows the session before it.
    A late text is better than one in the wrong session. Without `sessionId` the text goes to whatever
    session the agent is on.
  - **The user's unsent text** is not sent and not lost: Claude Code sets it aside (its Ctrl+S) and puts
    it back by itself after the message. It has room for one: with a text set aside already, and with
    Codex, which has no such key, the call is refused as `draft`. What the user types while a text is
    being submitted waits until it is.
  - **What a text can start.** A text that starts with `/` and names one of the agent's commands runs
    it, as if typed (`/compact`); one that starts with a path (`/Users/me/notes.md is wrong`) is a
    message. A text that starts with `!` stays a message and never turns on shell mode: a space goes
    before it. One that ends with `\` gets a space after it, or the Enter would be a line break.
  - **A long text is marked as pasted.** Claude Code gives a long paste to the model inside
    `<pasted_content>` tags, and tells it that such text may come from elsewhere; the words are all
    there. Seen on 700 characters in 2 lines: plain; 900 characters in 2 lines, and 300 characters in 9
    lines: marked.
  - **Texts sent at once** to one tab go in one after another, each a message of its own.
  - **What cannot be ruled out:** the state is read right before the text is written, but what the agent
    draws in the few milliseconds between is not seen. In Claude Code 2.1.354 a text and Enter that
    land in a permission prompt that way are queued as a message and approve nothing; in a question
    form they are taken as the answer; in the folder-trust prompt the Enter picks the highlighted
    "No, exit".
  - Tested with Claude Code 2.1.354: idle, working, several lines, 16376 characters, a draft, the
    three prompts. Codex goes by the same rules and is not tested.
- **`close`** ends the agent in a tab the calling app opened and closes the tab, as the user's own close
  does once confirmed: the agent's process and its shell end, the tab leaves its strip (the user can
  reopen it like any closed tab), `agentTab.changed` says `closed`. No dialog asks the user. Nothing
  comes to the front; closing the tab in front shows the tab the user had before it. For frames,
  backends and commands alike.
  - **The app's own tabs.** A tab is the app's when its `launch` opened it, or its `resume` opened it as a
    new tab; a tab that `resume` only returned or focused (already bound to the session) is not. A
    terminal the app opened (`tabs.openTerminal`, a notice's terminal action) counts too once an agent
    starts in it. Pomade keeps who opened a tab with the tab, across restarts and revives; the record goes
    when the agent quits and the tab becomes a plain terminal.
  - **`closed: false`** — the tab is as it was. There is no way to force a close.

    | `reason` | Why | What tells that it may work now |
    |---|---|---|
    | `unknown-tab` | no agent tab has the id: it is closed already, it is a plain terminal now, or it never was one | — |
    | `not-yours` | the user opened the tab, or another app did | — |
    | `working` | the agent is busy: on a turn, with work its turn started still running (unless `endBackgroundWork`, below), or not settled within 2 s of the call (starting, redrawing, a menu) | `state` → `idle`; for work its turn started, none — the state is `idle` all along |
    | `needs-you` | the agent waits for the user: a permission, folder-trust or question prompt | `state` → `idle` |
    | `draft` | the user has unsent text in the agent's input box | none; try again later |

    An agent that does not run any more (it quit, or the tab was restored and not revived) closes at
    once, whatever it showed last. While Pomade is still restoring the tabs of its last run, the call
    waits for them, and answers the error `not-ready` when that takes longer than 7 s. The checks run in
    the order `unknown-tab`, `not-yours`, then the agent.
  - **`endBackgroundWork: true`** (default `false`, anything but a boolean is `invalid-params`) closes an
    agent whose turn is over but whose background work still goes — a shell its turn left running, which
    Claude Code counts in its footer ("· 1 shell") — and that work ends with it. Without it such an agent is
    refused `working`. A turn that still runs is refused `working` all the same, and a wait, a draft, a tab
    not settled and another's tab are refused as without it. A stop of an agent that may have left a shell
    running is `interrupt` (which answers `idle` when the turn is over already), then `close` with
    `endBackgroundWork`. Claude Code 2.1.356 ends its background shells when its tab closes, a `nohup` one
    too (pomade-kit's capture `claude-background-close`); a command that detaches itself from it (a daemon)
    is not tested. Pomade does not read Codex's background terminals: a Codex agent closes, or is refused,
    by its state alone, with or without the option.
  - **What cannot be ruled out:** the agent is read right before the tab closes; a key the user presses
    in the few milliseconds between is lost with the tab.
- **`interrupt`** ends the current turn of the agent in a tab the calling app opened; the agent, its
  session and its tab stay. Pomade presses the key the agent's CLI takes for it — Esc, for Claude Code and
  Codex alike, the key their footers name ("esc to interrupt") — and answers once the turn has ended and
  the tab's `state` shows it: the agent rests at its prompt, ready for `sendText` or `close`. A stop is
  `interrupt`, then `close`. For frames, backends and commands alike; nothing comes to the front. The app's
  own tabs are those it may `close`.
  - **What the agent does with the Esc** (Claude Code 2.1.356, codex-cli 0.153.2): working, the turn ends
    at the empty prompt — Claude "Interrupted · What should Claude do instead?", Codex "■ Conversation
    interrupted"; a running tool call ends with it (Codex leaves its command running as a background
    terminal). At a permission or question prompt — part of a turn — the Esc answers it No and the turn
    ends. Text the user typed into the input box stays.
  - **A message the agent had not begun to answer.** Claude Code takes such a message back: it leaves the
    transcript and comes back into the input box (Codex does not). A message queued meanwhile becomes the
    next turn at once; Pomade presses again, no sooner than 1.6 s after the last press (so the CLI never
    reads two presses as its double press), at most three presses in all. The message back in the box is
    cleared, with Claude's own double Esc ("esc again to clear"), when Pomade handed it over (`launch`'s
    `prompt`, `sendText`, a comment) and the user has typed nothing into the tab since; otherwise it is the
    user's and stays — the tab's `state` is `idle` all the same, and `close` answers `draft`.
  - **`interrupted: false`** — nothing was pressed, except for `working`.

    | `reason` | Why |
    |---|---|
    | `unknown-tab` | no agent tab has the id: it is closed already, it is a plain terminal now, or it never was one |
    | `not-yours` | the user opened the tab, or another app did |
    | `idle` | the agent is on no turn: nothing to interrupt. Work its turn started (a shell left running) may still go; `close` then answers `working`, and closes it with `endBackgroundWork` |
    | `needs-you` | the agent waits for the user at a prompt outside a turn — folder trust, consent, or a screen no rule names (a menu) — where the Esc would answer it (at Claude Code's trust or consent screen, quit it) |
    | `exited` | no agent runs in the tab (the tab was restored and not revived) |
    | `working` | the Esc went in, and the turn had not ended within 5 s; `state` → `idle` tells when it does |

    The tabs are waited for as for `close` (`not-ready` after 7 s). The checks run in the order
    `unknown-tab`, `not-yours`, `exited`, then the agent. A message handed over in the last 1.5 s is let
    show first.
  - **What cannot be ruled out:** an agent that ends its turn by itself in the few milliseconds before the
    Esc gets it at its empty prompt, which one press leaves as it was.
- A `tabId` is a tab's lasting id: it survives restarts, revives and moves between projects, and
  is the `POMADE_TAB_ID` of its terminal (§2 "Commands").

| Event | Payload | When |
|---|---|---|
| `agentTab.changed` | `{ tab: AgentTabInfo, changes: AgentTabChange[], session?: AgentTabSessionChange }` | §4 `events` |

### `state` (no capability)

The app's machine-local state: one key → value store per app at `<userData>/app-state/<id>/`
([[PLATFORM]] "Locations"), shared by all of the app's frames — tab, panel, overlay.

| Method | Params | Result |
|---|---|---|
| `state.get` | `{ key: string }` | `{ value: JsonValue \| null }` — `null` when the key is not set |
| `state.set` | `{ key: string, value: JsonValue }` | `{}` — `value: null` removes the key |

| Event | Payload | When |
|---|---|---|
| `state.changed` | `{ key, value: JsonValue \| null }` | another frame of the same app set `key`; the setting frame gets no event |

- A key is a non-empty string of at most 200 characters. A value is plain JSON — null, booleans,
  finite numbers, strings, arrays and plain objects, nested at most 64 deep — of at most 1 MiB as
  JSON (UTF-8). Anything else is `invalid-params`.
- `state.set` resolves once the value is written atomically; a frame that reads after that sees
  it. A change is observable in the app's other frames both ways: by `state.changed` (pushed to
  hidden frames too) and by re-reading.
- Values are stored as JSON; an app reads back an equal value, never the same object.
- The store outlives app updates and Pomade restarts; removing the app leaves it in place.

### Own tab: `tabs.openApp` (no capability)

| Method | Params | Result |
|---|---|---|
| `tabs.openApp` | `{ route?: string, projectId?: string, key?: string, title?: string, kind?: string, background?: boolean }` | `{}` |
| `tabs.update` | `{ key: string, projectId?: string, title?: string, state?: "working" \| "needs-you" \| "idle" \| null, unread?: boolean, quiet?: boolean }` | `{}` — the app's keyed tab says so in the tab strip |
| `tabs.setRoute` | `{ route: string }` | `{}` — the calling tab frame's own tab records the route the app navigated to |
| `tabs.setTitle` | `{ title: string }` | `{}` — the calling tab frame's own tab is retitled (unless the user renamed it) |
| `tabs.close` | — | `{}` — then the calling tab frame's own tab closes |

| Event | Payload | When |
|---|---|---|
| `route.changed` | `{ route }` | Pomade navigated this frame's tab to a new route |

- Opens or focuses **a tab of the calling app** at `route` (default `""`) in `projectId` (a
  `ProjectRef.id`, the Workspace project included; default the frame's own project, the
  Workspace project for a backend or a command) and brings the user
  there — like `tabs.openFile`, but needing no capability: an app may always open itself — that project becomes active and the tab is focused
  (a tab frame's call with no `projectId` opens or focuses the tab in its own project without making that project active: §4 "tabs.open", "A frame's own project"). An unknown project id is
  `not-found`.
- **Main tabs.** A tab with neither a strip icon nor a `key` is a **main tab**, and a project holds any
  number of them: the new-tab menu opens a new one every time, at the default view, and the user can
  duplicate any tab of an app ("Duplicate this tab": a main tab at the same recorded route, with the same title
  and colour; it never takes the `key`, `kind` or icon). So an app's page may be on show in several tabs
  at once, each a frame of its own: what a page needs, it reads from its `route`.
- **Which tab a route goes to** (a call without `key`), among the app's tabs in the target project:
  1. a tab whose recorded route is `route` — a main, an icon's or a keyed one — comes in front as it is;
     of several, the one the user had in front last;
  2. the route of a view with a tab of its own (`tabViews[].tab`, §1) is that keyed tab, opened or navigated back
     exactly as `tabs.openApp({ key, kind, route })` does; of several such views at the route, the first;
  3. a route that a strip icon's own tab renders (an icon with action `tab` or `both` whose `route` equals it,
     while the user has not set the app's icon to open a tab) is that icon's tab, one per icon per project:
     navigated back to it, or opened;
  4. else a main tab is navigated to `route`: the calling frame's own tab when it is one, else the main
     tab the user had in front last;
  5. with no main tab open, a new one opens at `route`, right of the active tab.
- Navigating an open tab to a route that differs from the one Pomade records for it sends its
  frame `route.changed`; the frame stays loaded. The recorded route is the one Pomade last sent,
  or the one the app last reported (`tabs.setRoute`). `host.info` answers the current route, a reload opens at it, and the tab
  keeps it across Pomade restarts. `welcome.route` is always the route the frame was opened at.
- The same target — app, route, optional project — is what a notice's click action names
  and an app shortcut with action `tab` opens: Pomade
  opens it the same way. Neither carries `key`, `title` or `kind`: they reach a keyed tab only when it is at that route or is
  the own tab of the view there (a notice's `openPage` names any). A quick action that opens a page of the app goes the same way.
- **Keyed tabs.** With `key` (`^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`), the call opens a **keyed tab**:
  one per (app, key, project), whatever its route — an app opens as many as it needs ("Scraper ·
  output" and "Deploy · output" beside its main tabs). Not open → a new tab at `route`, right of the
  active tab, focused, its project made active. Open → focused; navigated to `route` when it differs
  (`route.changed` to its frame, as for a main tab); retitled when `title` is given. A route
  never makes a keyed tab an icon's tab, and a call without `key` navigates a keyed tab only when it is the own tab of the view at `route`.
- `title` (trimmed, non-empty) is the tab's title exactly as given — Pomade adds nothing. Default:
  the kind's `title`, else the app's `name`. A title the app gave — even one equal to what the tab shows — stays until the app gives
  another; a tab the user renamed keeps the user's name. `kind` names one of the manifest's `tabKinds` (§1):
  the tab shows its icon, else the app's icon. `title` or `kind` without `key`, a malformed key, a
  blank title and a kind the manifest does not declare are `invalid-params`.
- A keyed tab's frame is welcomed with its `key` and `kind` (§3); `host.info` answers them.
- Keyed tabs persist: key, kind, route and title (and whether the app gave it) come back after a
  restart. A manifest update that removes the kind keeps the tab, with the app's icon (and, unless
  the app or the user titled it, the app's name).
- **In the background.** `background: true` opens or updates the tab, keyed or not, and brings nothing in
  front: the active tab and the active project (or the screen) stay. A new tab stands right of the active
  one, after those opened there the same way, and its frame loads. In a project that is not in front and has
  no active tab it becomes the active one there.
- **What a keyed tab says** — `tabs.update` (no capability; frames, a backend and commands). An app's tab looks
  as an agent's does: icon, title, and the red dot while it is unread. A field left out stays as it is.
  - `title`: as in `tabs.openApp`; a name the user gave the tab stays.
  - `unread`: the dot, and one more in the project's count in the Projects panel. The tab in front is never
    unread; a tab that comes in front is read — picked, its project opened, a screen over it left, a notice
    clicked. The user can set and clear it too ("Mark unread").
  - `quiet: true`: the tab keeps its dot but is not in its project's count, as a crewmate's (§4 `agentTabs`).
  - `state`: what runs in the tab, in the words of an agent's live state; `null` takes it back. Pomade shows
    no mark for it, as an agent's tab shows none. An app whose agents a quit would cut off says so itself, never by this.
  - `unread`, `quiet` and the title come back after a restart; `state` does not: the app tells it again.
  - No open tab with that `key` in the project → `not-found` (it never opens one); an unknown project →
    `not-found`; a bad key, title, state or flag → `invalid-params`.
- **The project** of `tabs.openApp` and `tabs.update` without a `projectId`: a tab frame's own, whichever is in
  front (an unread tab opened that way behind another project stays unread); the active one for a panel or an
  overlay; the Workspace project for a screen frame, a backend and a command.
- `tabs.setRoute` (no capability): a tab frame tells Pomade the route it navigated to by itself (a
  card closed). Pomade records it for its own tab — a main tab, a keyed tab or an icon's tab
  alike — and sends no `route.changed` back; from then on `host.info`, a reload and a restart use
  it, and a later `tabs.openApp`, notice click or app shortcut finds the tab at that route, no longer at
  the one Pomade last sent. An app that navigates without telling is looked for where it no longer is. An icon's tab clicked from its strip icon is only focused:
  it stays where the app is. `route` must be a string (`""` = the default view).
- `tabs.setTitle` (no capability): a tab frame retitles its own tab — any of the app's tabs, keyed
  or not — unless the user renamed it (then it answers `{}` and changes nothing); `title` trimmed,
  non-empty. Such a title no longer follows the manifest, whether or not it differs from the
  tab's current one.
- `tabs.close` (no capability): a tab frame closes its own tab — any of the app's tabs — as the
  user's close does; the answer arrives first. For a restored keyed tab whose subject is gone (a run
  Runner pruned).
- `tabs.setRoute`, `tabs.setTitle` and `tabs.close` are for a tab frame (`surface: "tab"`): from a panel or an overlay frame they are
  `invalid-params`; from a backend or a command `capability-denied` (frame-only, §3 "Socket").

### `overlay` (no capability)

| Method | Params | Result |
|---|---|---|
| `overlay.open` | `{ route?: string, height?: number, anchor?: "center" \| "panel" }` | `{}` — the app's overlay opens at `route` (default `""`), `height` px tall (default 220), at `anchor` (default `"center"`) |
| `overlay.resize` | `{ height: number }` | `{}` — the overlay frame's new height |
| `overlay.close` | — | `{}` — then the overlay closes and focus returns where it was (to the editor `tabs.openFile` opened meanwhile, §4 `tabs.open`) |

- `overlay.open` opens the calling app's overlay frame exactly as its overlay shortcut does (§5):
  same card, scrim, focus and closing rules, at `route` — the app needs no overlay shortcut. A quick action
  with `action: "overlay"` (§1) opens it too, at its `route` and `height`, with the chosen detail as the
  route's query parameter `detail`. The call works only
  from the app's tab or panel frame while it is shown (the active tab of the active project, the
  panel shown in an expanded column): a hidden frame's call, and an overlay frame's, are
  `invalid-params`; over the socket it is `capability-denied` (frame-only). One overlay at a time:
  every call opens a fresh frame at its route, replacing whatever overlay is open (this app's or
  another's). When it closes, focus returns to **the frame that called `overlay.open`** (a replaced
  overlay keeps the first call's frame); for a shortcut it returns to what had focus before — unless
  `tabs.openFile` opened an editor tab meanwhile, which takes the focus instead. Focus
  moving into the overlay clears the calling frame's own focused element; `pomade-kit`'s
  `host.overlay.open` puts it back on the element that had it (the button) when the frame gets focus
  again.
- `height` and `overlay.resize` size the frame (width is always 420). A height is a positive number;
  Pomade rounds it to whole pixels and clamps it between 120 and 60% of the height of the window
  below its title bar (never so tall that the card loses its 16 px margins) — the frame's
  `window.innerHeight` is what the app got. `overlay.resize` is only for an overlay frame
  (`surface: "overlay"`), else `invalid-params`; the card grows downward from where it is, shifting
  up only to stay whole inside the window. A bad `height` (not a positive finite number) or `anchor`
  is `invalid-params`.
- `anchor` says whether the open names a place. `"panel"` does: the card opens beside the side
  panel — in the pane area's top corner next to it — while the side panel is expanded, and in the
  middle of the pane area while it is collapsed, every time, whatever place the user left that
  app's overlay at (§5); such an open leaves that remembered place as it is. `"center"` (the
  default) names none: the card opens at the remembered place, else in the middle of the pane area.
- `overlay.close`: only an overlay frame (`surface: "overlay"`) may call it; from a tab or a panel it is
  `invalid-params`. The result arrives before the frame goes away.

### `panel` (no capability)

| Method | Params | Result |
|---|---|---|
| `panel.show` | `{ icon?: string, route?: string }` | `{}` — the app's own side panel is in front, at `route` when given |

- Brings **the calling app's own** side panel forward, as a click on that strip icon does: the side
  panel expands when collapsed and shows the panel of `icon` in the active project — but never opens
  a tab, even for an icon with action `both`. `icon` names one of the app's strip icons with action
  `panel` or `both`; default the app's first such icon (§1). The app has none, or `icon` names none
  of them (an unknown id, a `tab` icon) → `not-found`; so is a call when the user set the app's icon to
  open a tab only. An icon the user hid in the project still shows its panel. A non-string `icon` or `route` →
  `invalid-params`. A refused call changes nothing.
- `route`: the panel frame is at that route afterwards. A mounted panel frame gets `route.changed`
  (`host.info` answers the new route); a frame this call creates is welcomed at it. The route stays
  the panel's for the rest of the run — a reload of the frame opens at it; after a restart the panel
  opens at its icon's `panelRoute` (else `route`) again. Absent: the panel's route is left as it is.
  Pomade compares with the route it last gave the frame: the same route sends no `route.changed`.
- From any of the app's frames — its tab, its overlay, its panel frames — shown or hidden (a hidden
  launch panel included); over the socket it is `capability-denied` (frame-only, §3 "Socket"). An app
  acts only on its own panel: it needs no capability.
- **Keyboard focus stays where it is.** An open overlay keeps the keyboard and stays open; a call
  from a tab leaves focus in the tab. The panel only comes into view.
- Already shown at the same route (or with no route) → `{}`, nothing changes.

### `screen` (no capability)

| Method | Params | Result |
|---|---|---|
| `screen.open` | `{ screen?: string, key?: string, route?: string }` | `{}` — the app's screen is in front of the project's columns |
| `screen.close` | — | `{}` — then the calling screen frame goes away |

- A **screen** is a view of the app's own that takes **the whole area beside the Projects panel**:
  the icon strip, the side panel and the tabs give way; the Projects panel stays, drawing no project
  row active. Nothing moves: the screen fills exactly the box the project's columns had, and they come
  back exactly as they were — tabs, panel, frames, scroll positions, focus inside them.
- `screen` names one of the app's `screens` (§1); default the first declared. The app declares
  none, or `screen` names none → `not-found`. `key` (a keyed tab's rule,
  `^[a-zA-Z0-9_-][a-zA-Z0-9._:-]{0,127}$`, so every group id Pomade makes is a key) picks a keyed
  frame: one frame per (app, screen, key) — a screen per group; without `key`, the screen's one unkeyed frame. A non-string or malformed
  `screen`, `key` or `route` → `invalid-params`. A refused call changes nothing.
- A frame the call creates is welcomed at `route` (default `""`) on `surface: "screen"` with its
  `screen` and `key` (§3). A frame opened before is **kept for the run**, hidden while a project is in
  front, and comes back as the user left it; it is navigated (`route.changed`, `host.info` answers the
  new route) only when `route` is given and differs from the route Pomade last gave it. The screen
  frame takes the keyboard.
- Only from a **visible** frame of the app: its active tab in the active project, its shown panel,
  its overlay, its screen in front. A hidden frame's call (a tab or panel behind the screen
  included) is `invalid-params`; over the socket it is `capability-denied` (frame-only, §3
  "Socket"). It opens only the app's own screens, so it needs no capability; another app's screen is
  `apps.open` (§4 `apps`).
- The screen stays in front until a project comes forward: a click on a project row (the active
  project's too), Cmd+T or Cmd+Shift+T, or any call that shows a project — `tabs.openFile`,
  `project.activate`, `panel.show`, a notice's action, `agentTabs.show`. Cmd+W closes nothing
  behind a screen. An app's overlay opens over the screen, dimming the screen's area, and closes
  when a project comes forward.
- A screen frame belongs to no project: its `welcome.project` is the Workspace project and it gets
  no `project.changed`; a call from it that names no project acts in the Workspace project and,
  when it shows one, brings the Workspace project forward.
- `screen.close`: only a screen frame may call it; from any other frame it is `invalid-params`. The
  result arrives before the frame goes away; when it was in front, the project comes back. Opened
  again, it is a fresh frame at its route.
- Pomade keeps no screen across a restart: a project is in front after launch and the app opens its
  screen again. Pomade opens an app's screen only on the user's click on the app's group row (§4
  `groupRow`) or its row under Workspace (§4 `workspaceRow`); otherwise the app's own frames do, or another
  app's (`apps.open`).
- **A group's screen takes the user to the group.** When `screen.open` names the screen of the app's
  `groupRow` and `key` is the id of a top-level group that shows the row, that group unfolds in the
  Projects panel, saved as the user's own unfolding is, and the row comes into view. In a collapsed panel
  the row stands under the group's icon while its screen is in front. A group in which the user hid the
  row, any other key, and `apps.open` move nothing in the panel.

### `groupRow` (no capability)

| Method | Params | Result |
|---|---|---|
| `groupRow.setCount` | `{ groupId: string, count: integer ≥ 0 }` | `{}` — the number on the app's row in that top-level group |

- An app that declares a `groupRow` (§1) gets a row **first in every top-level group** of the Projects
  panel, above the group's projects and sub-groups: its icon and title in bold accent text, a line under
  it, its number in the red counter. Sub-groups, Ungrouped and the Workspace row get none (§4 `workspaceRow`). Groups added,
  removed, renamed or moved show it, or stop showing it, at once. Several apps' rows stand in the apps'
  order, the line under the last.
- **A click** opens the app's `screen` keyed by the group's id (`welcome.key` = `GroupInfo.id`), exactly as
  that app's `screen.open { screen, key: groupId }` would (§4 `screen`): a frame opened before comes back
  as it was left. While that screen is in front the row has an accent border; no project row is active.
- **The group's menu** (`⋮`) shows or hides each app's row in that group (`Hide group leader` / `Show
  group leader`: the title's words lowered, but for acronyms), kept with the group in the workspace config. Hiding changes nothing else: the projects move up
  by the space the row takes, and the row's number still counts when the group is folded.
- **Folding a group** hides its rows with its projects. With the user's setting **Group Leader line
  always visible** on (Settings ▸ General; it holds for every app's row) they stay under the folded header, unless
  hidden for the group.
- **A folded group** shows the numbers of the rows it does not show — hidden rows' among them — in its
  red bubble, and the rest of its unread count (§"Unread counters" of the Projects panel: its projects',
  sub-groups' included) as a small `+N` at the bubble's upper right corner; with no row number, the rest
  is a grey pill. A group without a row (an app with no `groupRow` installed, a sub-group) shows its
  unread count as before.
- `groupRow.setCount` sets the number on the calling app's row in `groupId`, a top-level group's id
  (`project.list` `groups`, `parentId: null`); `count: 0` clears it. From any of the app's frames, shown
  or hidden, and from its backend or a command over the socket. An app without a `groupRow` → `not-found`;
  a `groupId` that names no group → `not-found`; a sub-group → `invalid-params`; a malformed `groupId` or
  `count` → `invalid-params`. A refused call changes nothing.
- Numbers live while the app runs, as strip badges do: when its frames reload (update, relink) or it
  becomes unavailable, they clear, and the app sets them again. A group that stops being top-level, or is
  removed, loses its number. Asked before the workspace's groups are loaded, the call waits for them.

### `workspaceRow` (no capability)

| Method | Params | Result |
|---|---|---|
| `workspaceRow.setCount` | `{ count: integer ≥ 0 }` | `{}` — the number on the app's line under Workspace |
| `workspaceRow.get` | — | `{ hidden: boolean }` — whether the user hid the line |

- An app that declares a `workspaceRow` (§1) gets **a line in the Workspace row** of the Projects panel, under
  the name and the git numbers: its icon and title in accent text, its number in the red counter right
  after the title. Several apps' lines stand in the apps' order.
- **A click** opens the app's `screen` without a key, exactly as that app's `screen.open { screen }` would
  (§4 `screen`): a frame opened before comes back as it was left. While that screen is in front the line has
  an accent border and no project row is active.
- **The Workspace icon** folds the lines under the name away and brings them back, for this workspace on this
  Mac. Folded, a dot on the icon says that an app's line there has a number, and while the app's screen is in
  front the whole Workspace row looks active.
- **The Workspace row's menu** (right click) hides the app's line (`Hide First Mate completely`) and shows it
  again (`Show First Mate`), the title as the app wrote it. It is kept in the workspace's settings. A hidden
  line's number shows nowhere, folded or not: an app that needs the user says so another way (a notice).
- In a collapsed Projects panel the app's icon stands under the Workspace icon with its number, unless hidden,
  folded or not.
- `workspaceRow.setCount` sets the number, `count: 0` clears it; it is taken while the line is hidden too.
  From any of the app's frames, shown or hidden, and from its backend or a command over the socket. A
  malformed `count` → `invalid-params`.
- `workspaceRow.get` tells whether the line is hidden, and the platform event `workspaceRow.changed`
  (§4 `events`) each change. Subscribe first, then ask: nothing falls between. From the same places.
- An app without a `workspaceRow` → `not-found` for both.
- The number lives while the app runs, as strip badges do: when the app's frames reload (update, relink) or
  it becomes unavailable, it clears, and the app sets it again.

### `work` (no capability; an app's backend only)

| Method | Params | Result |
|---|---|---|
| `work.report` | `{ agents: WorkingAgent[] }` — who is in the middle of work now | `{}` |

```ts
interface WorkingAgent {
  place: { project: string } | { group: string }   // where it is, by id
  label: string                                    // one of them: "crewmate"
  labelMany: string                                // several: "crewmates"
}
```

- For agents the backend runs itself, with no Pomade tab. Pomade's quit question counts them with the
  agents in its tabs: "3 crewmates are in the middle of work: 2 in QuizLab, 1 in Notes. So is the Group
  Leader of Tools." Same `label` and `labelMany`, same kind, whoever counted them; other words get a sentence
  of the same shape. Those in projects are counted, those of a group are named by it.
- **Each report replaces the app's one before** (`[]` = nobody is at work), and it ends with the connection
  that made it. A backend that connects again reports again. Several apps may report at once.
- Do not report an agent that runs in a Pomade tab: it would be counted twice.
- A project or group that does not exist is no error: the agent is counted, with no place. A label that
  is empty, of several lines or over 200 characters is `invalid-params`, and the report before stays.

### `power` (no capability; an app's backend only)

| Method | Params | Result |
|---|---|---|
| `power.hold` | `{ reason: string }` — one line, for people | `{}` — the Mac stays awake |
| `power.release` | — | `{}` |

- While an app holds, the Mac does not sleep for want of a user, **on battery too**. The screen may go
  dark. A closed lid, the Apple menu's Sleep and an empty battery still put it to sleep.
- **One hold per app;** a second call only gives the reason anew. Several apps may hold at once: the Mac
  may sleep when the last of them let go.
- A hold ends with `power.release`, with the connection that made it (the backend exits, crashes or is
  stopped) and with Pomade. A backend that connects again holds again itself.
- When macOS refuses, `power.hold` is `io-error`: nothing is held, and calling again is fine. An empty
  reason, one of several lines or one over 200 characters is `invalid-params`.
- `power.release` with nothing held is no error. From a frame or a command both are `capability-denied`.
- `power.sleep` and `power.wake` (§4 `events`) tell when the Mac goes to sleep and when it is awake again.

### `browsers` (the manifest's `browsers`)

Web pages for an app's agents. A **browser** belongs to one **key** of the app's (`^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`, such as a
task's id) and holds at most two pages. The app passes its agent's commands on and gets words for the agent back; Pomade runs the
page, keeps the rules about addresses, limits and sign-ins, shows the page and lets the user take it. No call reaches another app's
browser.

| Method | Who | Params | Result |
|---|---|---|---|
| `browsers.run` | backend | `{ key, op, input, title, projectId?, saveTo, uploadFrom? }` | `BrowserAnswer` — one operation of the agent |
| `browsers.request` | backend | `{ key, site, reason, after, signIn?, signInFailed? }` | `{ paused: true, handle, marked? }` or `{ paused: false, reason: "no-browser" \| "held" \| "site", text }` |
| `browsers.turn` | backend | `{ key, running: boolean }` | `{}` — the agent's turn began or ended |
| `browsers.stop` | backend | `{ key }` | `{}` — the browser stops, its address stays |
| `browsers.close` | backend | `{ key }` | `{}` — the key is over: its browser, fact, wakes, tabs and popups go |
| `browsers.heard` | backend | `{ ids: string[] }` | `{}` — these wakes arrived |
| `browsers.list` | any | — | `{ browsers: BrowserFact[], wakes: BrowserWake[] }` |
| `browsers.get` | any | `{ key }` | `{ browser: BrowserFact \| null }` |
| `browsers.take` | a visible frame | `{ key, handle }` | `{ taken: true }` or `{ taken: false, reason: "stopped" \| "quit" }` |
| `browsers.useSignIn` | a visible frame | `{ key, handle, site }` | `{ used: true }` or `{ used: false, reason, text }` |
| `tabs.openBrowser` | any, with `tabs.open` | `{ key, background?: boolean }` | `{}` — the page's tab in its project; a key with no browser is `not-found` |

`pomade-kit/protocol` (`browsers`) has every type, the limits as constants and the checks; its README has the table of
subcommands the answers assume.

- **Detection.** `browsers.list` on every connect: `unknown-method` is a Pomade without browsers, `capability-denied` a manifest without the key.
- **`run`.** `op` is `navigate`, `inspect`, `act`, `capture`, `close` or `pages`; the first `navigate` with a `url` opens the browser. The answer's
  `text` is the whole answer for the agent, with the same facts typed beside it. A page that did not load is an ordinary answer.
- **Refusals.** A mistake of the app rejects the call: `invalid-params` (a wrong type), `not-found` (a project or folder that is not there),
  `capability-denied` and `outside-workspace` (a folder it may not name). What the agent must hear is an answer with `refused`: `"invalid"` when its fields do not go together, else
  `"refused"` with a `reason`:

  | `reason` | |
  |---|---|
  | `full` | no place for another browser; the key hears `browsers.slotFree` |
  | `held` | the agent waits for the user (`held: "waiting"`; `close` still works, also with `withdraw`), or the user has the page (`"user"`) |
  | `no-browser` | none is open for the key; the words say why it stopped |
  | `stale-ref` | the ref is of the page as it was |
  | `address` | an address this browser does not open: a private one, plain http, a server on this Mac the agent did not open |
  | `busy` | an earlier step of this browser did not end within 25 s, or the app stopped it; nothing was done |
  | `timeout` | the step took 30 s and may still take effect |
  | `other` | the words say |

- **Time.** One step at a time per browser, in the order of the calls, so `run` answers within 55 s. A step that began runs to its end;
  one still waiting when the backend's connection ends is dropped. Never send a lost call again: read the fact.
- **Folders** are absolute and checked on their real path. `saveTo` (pictures; downloads go into `downloads/` below) is in the app's own folder, `Apps/<app id>/` of the workspace or
  its state folder, and made when missing. `uploadFrom` is there too or, with `files.read`, anywhere in the workspace. Of the folders named `.pomade` only the
  workspace's own is closed, but for its worktrees.
- **The fact.** `BrowserFact` is `open` or `stopped`, with a `handle` that names this very browser, its `site` and `url`. `control` says who has it instead of the agent: `waiting`, `taking`, `user`. While the user
  has it the fact stands still, and what they type or open reaches no fact, event or answer. From then on, and with a kept sign-in, `url` has no query and no fragment.
- **Asking for help.** `request` pauses the browser and answers when its running step has ended. `take` is the user's press on the app's card: the page shows
  beside the main popup when a screen calls, as the main popup when none is open, else as a tab, and is theirs. They give it back in Pomade.
- **Kept sign-ins.** `offer` in the fact names a site whose sign-in the user keeps and this browser may not use yet. It is for the user's card; never tell the agent. `useSignIn` uses it for the site the card showed.
- **`take` and `useSignIn` are for the user's press alone.** Pomade checks that a frame on screen calls; that a person pressed is the app's to ensure.

| Event | Payload | When |
|---|---|---|
| `browsers.changed` | `{ key, browser: BrowserFact \| null }` | the fact changed; `null`: the key is closed. At most four a second per browser; the last one always comes before the answer of the call that caused it |
| `browsers.returned` | `{ id, key, handle, site, after?, saved?, kept?, cancelled? }` | the user gave the page back, or let a kept sign-in be used (`saved`). `cancelled`: the browser ended while the agent waited or the user had it |
| `browsers.slotFree` | `{ id, key }` | a browser stopped, and this key had been refused as `full` |
| `browsers.unanswered` | `{ id, key, handle, site, url }` | nothing answers any more at a local address the agent opened |

- **The last three are wakes.** Pomade keeps each until `browsers.heard` names its `id`, a `returned` also over its own quit. On every connect: subscribe, `list`, act on each `id` once, then `heard`. An unheard wake comes again in `list` only.
- **Life.** Browsers stay 60 s after the backend's connection ends, then stop as `app`; one the user has stops when they give it back. They stop at once
  when the app is removed or unlinked, the workspace changes or Pomade quits (`stopped: "gone", quit: true` at the next start, with the old handle), and after 30 minutes unused.
  An app's last 200 stopped browsers are kept. The number of open ones is shared by all apps.

### `popups` (`popups.open` needs `tabs.open`; the rest no capability)

| Method | Params | Result |
|---|---|---|
| `popups.get` | — | `PopupsState` |
| `popups.open` | `{ main?: PopupMain, beside?: PopupItem, area?: PopupArea }` | `PopupsState` |
| `popups.close` | `{ item?: PopupItem }` | `PopupsState` |
| `popups.arrange` | `{ swapped?: boolean, expanded?: "main" \| "beside" \| null, area?: PopupArea }` | `PopupsState` |
| `popups.forget` | `{ main: PopupMain }` | `PopupsState` |

| Event | Payload | When |
|---|---|---|
| `popups.changed` | `PopupsState` | the screen's popups changed — by a call, or by the user (a ×, a rolled line, the divider, a dragged header, ⤢, a closed tab). A call's own change comes as an event too; its result already carries it |

```ts
type PopupItem = { kind: "terminal"; tabId: string } | { kind: "file"; path: string } | PopupView | PopupBrowser
interface PopupBrowser { kind: "browser"; key: string }   // the page an agent of the app works on (§4 `browsers`)
interface PopupView {
  kind: "view"
  key: string                     // the view's identity: ^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$
  title: string                   // trimmed, non-empty
  label?: string                  // the word in front of the title, 1–24 characters; without it, none
  page?: AppPage                  // the page of this app "Open in project" opens (§4 `apps.open`); without it, no button
}
type PopupMain = PopupItem | { kind: "card"; key: string }
interface PopupArea { top: number; right: number; bottom: number; left: number }   // px in from the frame's edges
interface PopupRect { left: number; top: number; width: number; height: number }  // px in the frame
interface PopupsState {
  main: PopupMain | null          // what is in the middle; null — no popups
  beside: PopupItem[]             // the stack beside it, the terminal first (one), then the views and files in the order opened
  open: number                    // the index in `beside` that is open; -1 when `beside` is empty
  swapped: boolean                // the stack on the left, the main popup on the right
  expanded: "main" | "beside" | null  // one side takes the whole area
  card: PopupRect | null          // where the app draws its card (main is a card, not hidden by `expanded`)
  views: { key: string; rect: PopupRect }[]  // where the app draws the inside of each view that shows
}
```

- **Popups** lie over an app's **screen** (§4 `screen`) only; a call from any other frame is
  `invalid-params`. A popup holds a **live terminal** — a terminal or agent tab, the very tab of its
  project, kept running, moved into the popup and back, never a copy — a **file** in Pomade's own
  viewer, so every file type Pomade shows works — or a **view** of the app's own ("A view" below). The screen's popups are its own: each screen frame
  has one set.
- The **main popup** sits in the middle of the area: a terminal, a file, a view, or the app's own **card**
  (`{ kind: "card", key }`), which Pomade does not draw — it reports where (`card`), and the app draws
  it there, under nothing. Alone, a terminal, file or view is 820 px wide at most and a card 560, centred;
  with a stack beside, the two sides share the area with a 14 px divider between them, each at least
  320 px.
- **Beside** is a stack in a fixed order: the terminal first — one; another terminal replaces it — then the views and files in the order opened. One is open; the others are
  **rolled up** to one 34 px line each, with its own ×, in their places above and below the open one.
  A click on a line opens it in place. `popups.open` with `beside` adds the item (or finds it) and
  opens it.
- `popups.open`: `main` replaces what is in the middle; its stack, open item, divider position and
  side come back as they were left — they are **kept per main popup** (a card by its `key`, a terminal
  by its tab, a file by its path, a view by its key) for the run, the last 200. `beside` alone opens beside the current
  main popup; with no main popup, or the same item as the main popup → `invalid-params`. A terminal
  `tabId` no tab has → `not-found`; a tab that is no terminal or agent → `invalid-params`. A `path`
  outside the workspace → `outside-workspace`; under `.pomade` → `capability-denied`; missing →
  `not-found`; a folder → `io-error`. `area` sets the area at once.
- `popups.close`: without `item`, every popup goes (the main popup's stack is kept for next time);
  `item` closes one beside, or the main popup and its stack. Closing nothing changes nothing.
- `popups.arrange`: `swapped` puts the stack on the other side; `expanded` lets one side take the
  whole area, `null` brings both back; swapping or expanding what is not open → `invalid-params`.
  `area` — the box the popups lie in, as px in from the frame's edges (default 0, the whole frame) — is
  the app's: it keeps the popups clear of its own header, list and message box.
- `popups.forget` drops what is kept for a main popup (a card that is done).
- The user's own moves — the popup's ×, ⤢ and "Open in project", a rolled line and its ×, the
  divider, a header dragged sideways past a quarter of the area (swaps the sides), Esc in a file's
  popup (in a terminal Esc is the agent's, inside a view the app's) — reach the app as `popups.changed`; the app reacts there
  (Crew hides its "Waiting on you" when something opens beside a card). The card's own controls are
  the app's: its header dragged, its ⤢, its "put aside" call `popups.arrange` / `popups.close`.
- **A view** (`{ kind: "view", key, title, label?, page? }`) is content of the app's own in a popup like
  the others: Pomade draws the frame — the edge, the header with the label, the title, "Open in project",
  ⤢ and ×, the rolled-up line — and the **app draws the inside**, on its own screen, in the rectangle
  `views` gives for its `key`. That is the inside of Pomade's frame to the pixel, in the frame's px, and
  comes anew with every change (`popups.changed`): the divider, the window's size, a line rolled up, ⤢.
  A view that is not in `views` does not show (rolled up, hidden by `expanded`, closed): hide it.
  - The popup layer has a hole there: what the app draws shows through, live, and pointer, wheel, text
    selection and focus are the app's as anywhere on its screen. The header, the edge, the lines and the
    gaps between them stay Pomade's: a click there reaches nothing of the app's. Draw the view above
    the scrim, on an opaque background, with `border-radius: 0 0 9px 9px` (the inside of the frame's
    round corners).
  - `key` is its identity: `popups.open` with the same key and another `title`, `label` or `page` is the
    same popup with new ones — the three are replaced as a whole, wherever the view is kept — and nothing
    else of it changes.
  - **The keyboard.** A view that comes to show — opened, its line clicked, the screen back in front —
    gives the keyboard to the app's frame, as a terminal's popup takes it; which field has it is the
    app's to say. Esc in the frame is the app's, and Pomade does not see it; with the focus on the popup's
    header it closes the view, as a file's.
  - `page` is checked for its shape when the popup opens and against the manifest at the click: a page
    that cannot open then says why in a toast. A tab without a `projectId` opens in the Workspace project,
    where the screen's own `tabs.openApp` would go.
  - While the user drags the view's header to the other side, the popup's frame follows the pointer,
    empty, and the inside stays where it is until the drop.
- **An agent's page** (`{ kind: "browser", key }`, needs the manifest's `browsers`) is one of the calling app's
  own browsers, named by its key alone. Pomade draws all of it, labelled "Agent's page". A key with no browser is
  allowed and shows "No page yet". Closing the popup stops nothing; `browsers.close` takes the popup away.
- **"Open in project"** of a terminal or a file (not for a group's session, which has no project, §4 `agentTabs` `groupId`)
  goes to the very tab, in its project: the screen gives way to the project's
  columns with the tab active; back on the screen, the popup holds it again. A file's popup is a tab
  of the project that owns it — the deepest project whose folder holds it, else the Workspace
  project. While only a popup shows it, it is a **popup's own tab**: in no tab strip, never restored,
  closed with the popup (a file with unsaved changes stays, as a tab of the strip). "Open in project"
  puts it in the strip, active. A file already open in its project is that very tab.
- A tab closed under a popup leaves it (`popups.changed`); a file's popup stays while the file is
  there. A screen frame closed (`screen.close`) takes its popups with it. Nothing is kept across a
  restart.

### `pictures` (`tabs.open`)

| Method | Params | Result |
|---|---|---|
| `pictures.show` | `{ paths: string[], start?: integer }` | `{}` — the picture popup is open over the window, `paths[start]` first (default `0`) |

- Shows pictures in Pomade's **picture popup**, over the whole window: for a picture that belongs to what
  the frame shows. Left, Right and the popup's buttons step through `paths`, round the ends; one picture
  has no arrows. The popup has the picture tab's zoom, Copy image and "Open in a new tab".
- `paths`: 1–1000 workspace-relative paths by the path rule above, the app's own data under `Apps/`
  included; they need not lie in the frame's project. `start` is an index in `paths`.
- **A picture** is a file whose name ends in `png`, `jpg`, `jpeg`, `gif`, `webp`, `svg`, `avif`, `bmp` or
  `ico`, in any case (`pomade-kit`'s `isPicturePath`). One path that is not refuses the call.
- **A missing file is no error:** the popup says "No file at …" in that picture's place, and says so of a
  damaged one, and the others still show.
- **The keyboard** is the popup's while it is open. Esc (or Close, or a click beside the picture's window)
  closes it and gives the keyboard back to **the frame that called**. As for `overlay.open`, the frame's
  own focused element is cleared meanwhile; `pomade-kit`'s `host.pictures.show` focuses it again.
- Only from the app's tab or panel frame while it is shown (the active tab of the active project, the
  panel shown in an expanded column), so nothing pops over the user from the background. A new call
  replaces what the popup shows.
- **Refused**, and nothing opens: params that are not as above, a file that is no picture, a hidden
  frame's call, an overlay frame's → `invalid-params`; a path that escapes the workspace →
  `outside-workspace`; one at or inside `.pomade`, by a symlink too → `capability-denied`; a folder →
  `io-error`; an app without `tabs.open`, or a backend or a command (frame-only, §3 "Socket") →
  `capability-denied`.

### `git.read`

| Method | Params | Result |
|---|---|---|
| `git.getState` | `{ projectId?: string }` | `{ repos: GitRepoState[] }` |
| `git.watch` | `{ projectId?: string }` | `{ watchId: string }` |
| `git.unwatch` | `{ watchId }` | `{}` |
| `git.reveal` | `{ path, projectId?: string }` | `{}` |

```ts
interface GitRepoState {
  name: string;               // the folder name the Git panel shows and pomade-git accepts; the workspace-root repo: the workspace folder's name
  root: string;               // workspace-relative; "" = the workspace root
  absPath: string;            // the working-tree root, absolute
  remoteUrl: string | null;   // the upstream's remote, else "origin", else the first remote; null = local only (no remote)
  branch: string | null;      // null when detached
  upstream: string | null;    // "origin/main"; null when the branch tracks nothing
  ahead: number;              // commits not on the upstream; 0 without one
  behind: number;             // upstream commits not on the branch, as of the last fetch; 0 without one
  hasCommits: boolean;        // false until the first commit
  changes: GitFileChange[];   // uncommitted entries
  error?: string;             // the repo's status could not be read; the other fields are empty
}
interface GitFileChange {
  path: string;               // workspace-relative
  status: "modified" | "new" | "conflict" | "renamed" | "deleted";
  from?: string;              // renamed only: the old path
  dir?: true;                 // an untracked folder as one entry: everything inside is new
}
```

- The repos are the ones Pomade's file tree shows: discovered up to 3 folder levels below the
  workspace root, nested repos included, sorted by `root`. A file belongs to its nearest repo
  only. `new` covers untracked and newly added files; staged and unstaged edits are both
  `modified`.
- Pomade serves its own git snapshot: a call runs no git command, and the answer matches what the
  tree and the Projects panel show.
- **Scope.** Without `projectId` (or with `"__workspace__"`): every repo. With a project id: the
  repos at or below the project's folder plus the nearest repo that holds the folder. An unknown
  id is `not-found`.

| Event | Payload | When |
|---|---|---|
| `git.changed` | `{ watchId, repos: GitRepoState[] }` | the watched scope's repos changed |

- A watch delivers its scope's full repo list each time it differs from what the watch last
  delivered (the first baseline is the state when `git.watch` answered). A project-scoped watch
  follows the project when it is moved; a deleted project's watch delivers `[]`.
- `git.unwatch` with an unknown id returns `{}`. Watches end with the frame's handshake, like
  `files.watch`.
- `git.reveal` takes the person to a repo in Pomade's Git panel: Pomade switches to the project,
  expands a collapsed side panel, brings Git forward and shows the repo's view — the one a click on
  its row opens, with the back arrow to the list when the project holds several repos. `path` is the repo's working-tree root, absolute — `GitRepoState.absPath` or a
  `pomade-git` run's `GitRunResult.path`; symlinks are resolved, so either spelling of the same
  folder works. No repo with that root among Pomade's repos — a missing path, a folder that is not a
  repo root, a path outside the workspace — is `not-found`; a relative path is `invalid-params`.
  `projectId` names the project whose Git panel shows it, as for `files.reveal`: default the frame's
  own project, the Workspace project for a backend or a command (§3 "Socket");
  `"__workspace__"` is its id; an unknown id is `not-found`. A repo outside that project's scope
  (the **Scope** rule above) is shown in the Workspace project's panel instead. It answers a frame
  and the socket alike.

### `events` (no capability — the manifest's `events` lists are the gate)

The event bus: Pomade and apps publish, apps subscribe, and a publisher can ask whether
anyone listens. A publisher never knows its subscribers, so events are not dependencies
([[PLATFORM]] rule 4).

| Method | Params | Result |
|---|---|---|
| `events.subscribe` | `{ name }` | `{}` |
| `events.unsubscribe` | `{ name }` | `{}` |
| `events.publish` | `{ name, payload?: JsonValue }` | `{}` |
| `events.hasSubscribers` | `{ name }` | `{ subscribed: boolean }` |

- `subscribe` takes a platform event or `<appId>:<event>`, declared in the manifest's
  `events.subscribe` — another app's event or the app's own (its backend publishes, its frames
  hear it; one frame publishes, its other frames hear it); subscribing twice is one subscription. `unsubscribe` takes any name (one not
  subscribed is a no-op).
- `publish` and `hasSubscribers` take one of the app's own event names, declared in
  `events.publish`, unqualified. `payload` is plain JSON of at most **64 KiB** (default `null`).
  The event reaches every frame subscribed to `<appId>:<name>` — of any app, hidden frames
  included — except the frame that published it.
- `hasSubscribers` is true while any frame, of any app, subscribes to the event.
- An undeclared name is `capability-denied`; a malformed name or payload is `invalid-params`. A
  platform event this Pomade doesn't have, declared in the manifest (§1 "Events"), is accepted —
  `{}`, and nothing ever arrives; undeclared, it is `invalid-params`.
- Subscriptions belong to the frame's handshake: a reload or a closed frame ends them (§3).
- Events are not replayed, except `pomade.ready`: a subscription made after Pomade was ready gets
  it at once, right after the `subscribe` result.

| Event | Payload | When |
|---|---|---|
| `pomade.ready` | `{ startId: string }` — this launch's id, as `host.info` answers it | Pomade restored the workspace's tabs (at launch, and after a workspace switch) |
| `project.created` | `ProjectRef` | a project was added to the workspace — by the user, or by an app (`project.create`) |
| `project.renamed` | `{ project: ProjectRef, previous: ProjectRef }` | a project's name or folder changed; its id stays |
| `project.removed` | `ProjectRef` — the project as it was | a project left the workspace (the user removed it); its id is never used again. When it was the active project, `project.changed` to the Workspace project follows |
| `project.opened` | `ProjectRef` | a project — or the Workspace project — became active for the first time since the workspace loaded; the one active at launch counts as opened right after `pomade.ready` |
| `project.changed` | `ProjectRef` | (§4 `project.read`) every frame gets it without subscribing |
| `theme.changed` | `{ theme: "light" \| "dark", themeInfo: ThemeInfo }` | Pomade's theme changed (§3 `welcome.theme`, `welcome.themeInfo`), `theme` perhaps the same as before; every frame gets it without subscribing |
| `project.updated` | `{ project: ProjectInfo, changes: ProjectChange[] }` | a project's group or group path, its visible agents, its icon, or the app's own settings for it changed; a `settings` change is delivered **only to the app whose settings changed** |
| `agentTab.exited` | `AgentTabExited` | an agent process in a Pomade tab ended, whatever ended it |
| `agentTab.changed` | `{ tab: AgentTabInfo, changes: AgentTabChange[], session?: AgentTabSessionChange }` | an agent tab joined or left the list, or its session, title, state, project or `seen` changed (§4 `agentTabs`) |
| `agentTab.promptDropped` | `{ tabId, projectId, agentId }` | the prompt of the app's background `agentTabs.launch` was not handed over: the agent showed neither its input box nor a dialog for 30 s. The tab stays. Delivered **only to the app whose launch opened the tab** |
| `attachedTab.action` | `{ session: { app, session }, action, projectId }` | a person clicked a header action the app contributed on an attached tab; delivered **only to the app that owns the session** |
| `browsers.changed` · `browsers.returned` · `browsers.slotFree` · `browsers.unanswered` | §4 `browsers` | a page of one of the app's agents changed · needs its agent; delivered **only to the app that owns the page** |
| `workspaceRow.changed` | `{ hidden: boolean }` | the user hid the app's line under Workspace, or shows it again (§4 `workspaceRow`); delivered **only to that app** |
| `power.sleep` · `power.wake` | `{}` | the Mac is about to sleep · is awake again |
| `app.backend` | `{ app: string, state: "started" \| "stopped" }` | the process of an app's backend began, or has exited, for whatever reason (an update, a crash, a removal, a quit). Not replayed: a backend already running at the subscription is not told. An `always-on` backend's crash is told when its connection ends; one that is not connected, at its next connection |
| `<appId>:<event>` | the publisher's `payload` | an app published it (another app, or this app's backend or another of its frames) |
| `events.subscribersChanged` | `{ name, subscribed: boolean }` | one of the app's own events gained its first subscriber or lost its last; to every frame of the publishing app, unsubscribed |

```ts
type ProjectChange =
  | "group"      // moved to another group (or out of one), or its group's path changed (a group renamed or moved)
  | "agents"     // its visible agents changed
  | "settings"   // the receiving app's own settings for it changed
  | "icon";      // its icon was chosen, changed or taken away (ProjectInfo.icon); always alone

interface ProjectUpdated {
  project: ProjectInfo;        // the project as it is now (§4 `project.read`)
  changes: ProjectChange[];    // at least one, each once, in this order: group, agents, settings, icon
}
```

- `project.updated` follows a change from anywhere — Pomade's Projects panel and project dialog, another
  app's `project.setAgents`, a synced workspace config — and an app's own writes too, so its frames
  stay in step. A group or agents change is one event to every subscriber; an icon change is an
  event of its own, `changes: ["icon"]`, never combined with another (an app on an older kit, whose
  check drops an unknown change, then loses only the icon news); each app whose settings
  changed gets its own `settings` event. A write that changes nothing sends nothing. A new project
  is `project.created`, a rename or folder move `project.renamed`, a removal `project.removed`;
  none of them is `project.updated`.

```ts
interface AgentTabExited {
  tabId: string;
  projectId: string;            // the tab's project; "__workspace__" for the Workspace project
  agentId: string;              // the agent's roster id
  sessionId: string | null;     // the session bound to the tab at that moment; null when none yet
  reason: "exit" | "crash" | "tab-closed" | "quit";
}
```

- `agentTab.exited` fires once for every end of an agent process in a tab: `exit` — the agent quit
  on its own with status 0 or was interrupted (Ctrl+C, 130); `crash` — it ended with any other
  status, or the tab's shell died under it; `tab-closed` — the tab was closed (by the user, or by a
  bulk action that closes it); `quit` — Pomade quit or closed the workspace, and revives the tab and
  resumes the session at its next launch (so `quit` is a pause, while `exit` ends the session for
  good). A bulk "exit all
  agents" sends each agent `/exit`, so each reports `exit` (or `tab-closed` if it had to be killed).
  The tab stays an ordinary terminal after the agent hands its shell back; a later agent in it
  fires again when it ends.
- `agentTab.changed` names what changed: `opened` (the tab joined the list — a launch, a resume,
  a shell that started an agent), `closed` (it left the list — closed, or its agent handed the shell
  back; `tab.state` is then `exited`), `session`, `title` (the title, its source or the unnamed
  mark), `state`, `project` (moved to another project), `seen` (a turn ended unseen, or the user looked).
  Several at once are one event, but for `seen`: it always comes in an event of its own, because an app on a
  `pomade-kit` that does not know the name gets no event that holds it, and must lose nothing else. Whichever
  of the two events comes first, the one that says a turn ended (`state`) already has `tab.seen: false`. Events start
  once the workspace's tabs are restored: the tabs present at `pomade.ready` are not `opened` — an
  app lists them then (`agentTabs.list`).
- An `agentTab.changed` whose `changes` include `session` also carries `session` — why the tab's
  session changed and what it held before; the field is absent otherwise. A fork names its parent
  in `previousSessionId`, so an app can name it after it ("G4 grill (fork)").

```ts
interface AgentTabSessionChange {
  cause:
    | "first"    // the first session of an agent launched in the tab (no resume)
    | "clear"    // a new, empty session: claude /clear (/reset, /new), codex /clear, /new
    | "fork"     // a copy of the session: claude /branch, codex /fork, or any new transcript
                 // that records its parent (claude forkedFrom, codex forked_from_id)
    | "resume"   // an existing session taken up: a resume launch, an in-session /resume
    | "unknown"; // Pomade cannot tell: the binding went to null, a session bound by hand, a
                 // retry bind after the tab already had a session
  previousSessionId: string | null; // the session the tab was bound to just before; null when none
}
```
- `attachedTab.action`: an app declares header actions per session in its keeper (`spawn` /
  `update` `actions: [{ id, title }]`, at most four); Pomade shows them on attached tabs and, on a
  click, publishes this event to the owning app's subscribed frames and backend only — whichever app
  opened the tab. The owner acts on its own (Restart = stop, then start the same session id; the
  attached tab follows the new session).

### `notices` (no capability; an action that opens a file, a terminal or an attached terminal needs `tabs.open`)

| Method | Params | Result |
|---|---|---|
| `notices.post` | `NoticeParams` | `{}` |
| `notices.withdraw` | `{ key: string }` | `{}` — the app's notice with that key is gone |

```ts
interface NoticeParams {
  title: string;                // one line, trimmed, 1–200 characters; the notice toast and the panel row show up to two lines of it
  body?: string;                // plain text, at most 2000 characters
  action?: NoticeAction;        // what a click does; none = the notice is only read
  key?: string;                 // the app's own name for the notice, 1–200 characters, compared as given
}
type NoticeAction =
  | { kind: "openApp"; route?: string; projectId?: string }        // the posting app's own tab — exactly tabs.openApp
  | { kind: "openFile"; path: string; projectId?: string }         // exactly tabs.openFile
  | { kind: "openTerminal"; cwd: string; command?: string; title?: string; projectId?: string }  // exactly tabs.openTerminal
  | { kind: "openAttached"; session: { app: string; session: string }; title?: string; projectId?: string }  // exactly tabs.openAttached
  | { kind: "openPage"; page: AppPage };                           // a page of the posting app (§4 `apps.open`): a tab, keyed too, or a screen
```

- Pomade shows the notice as a notice toast (source, title, body) and keeps it in its Notices panel for the
  rest of the run. A burst from one app is one notice toast showing the newest ("4 more from Runner"); the
  user can mute an app — its notices then show no notice toast, only reach the panel and count in grey on its icon. Neither is visible to the app. Clicking either runs the action the way the named call does — the target
  project becomes active; an unknown project or an app that is gone is reported to the user, not to
  the app.
- **A notice with a `key` can be replaced and withdrawn.** Posting a key again replaces the app's notice
  with that key; there is never a second one. With the same `title`, `body` and `action` the post changes
  nothing: the notice keeps its place and stays read or unread, and no notice toast shows. (An action
  without a `projectId` is compared as opening in the notice's own project.) With other content it is
  news: unread, on top, with a notice toast. A notice the user deleted counts as new when its key is posted again.
- **`notices.withdraw`** takes the app's notice with that `key` back: its Notices panel row, its place in
  the notice toast ("4 more" becomes "3 more"; a toast that showed it shows the newest one left of its
  burst, or goes) and its unread count, muted or not. A key the app has no notice for is no error. A bad
  `key` — not a string of 1–200 characters — is `invalid-params`, here and in `notices.post`.
- **A key belongs to its app.** All of an app's frames, its backend and its commands share its keys; no
  call names another app, so an app never replaces or withdraws another's notice, whatever its key.
- **Over a restart.** Notices last for one run of Pomade. An app that has notices still open posts them
  all again, with their keys, on `pomade.ready` (§4 `events`): after a restart each shows once, also when
  one of them waited in the queue. `pomade.ready` is sticky, so a backend that reconnects to the same run
  hears it again; its repeated posts then change nothing, except that a notice the user deleted comes
  back (`startId` tells the same run).
- **An action's project defaults to where the notice was posted, not to where the user is when
  clicking.** An action without `projectId` belongs to the posting frame's project: a tab frame's
  tab's project (even while another project is in front), a panel or overlay frame's active
  project at post time. A backend has no project of its own: its notice belongs to the Workspace
  project ([[PLATFORM]] rule 9), over the socket and from the queue alike. So does a command's,
  unless it runs in one of Pomade's terminal tabs and names it (`tabId`, `projectId` — in its `hello`,
  or in the queued notice): its notice then belongs to the project that holds that tab now (a tab
  can be dragged to another project), else to `projectId` while that project exists, else to the
  Workspace project; a tab id that names a tab other than a terminal or an agent tab counts as none.
  Pomade records that project with the notice; a click on its Notices panel row switches to it. An
  app whose notice is about a specific project names it (`projectId`). Pomade shows that project's
  name on the notice toast and on the Notices panel row.
- **`openPage`** opens the posting app's own page, in front: that very keyed tab — whose unread dot goes —
  or that screen. The shape is checked when the notice is posted, the tab kind or the screen against the
  manifest at the click. A tab without a `projectId` opens in the project the notice was posted from; a
  notice with a screen belongs to that project too.
- **A click on a notice toast never leaves the project in front.** It runs the action when the
  notice belongs to that project and has one; otherwise — no action, another project's notice, the
  Workspace project's — it opens the Notices panel there. "N more from <app>" always opens the
  Notices panel in the project in front.
- Paths follow the path rule (`outside-workspace`; `.pomade` is `capability-denied`); an
  `openFile` / `openTerminal` / `openAttached` action without the `tabs.open` capability is `capability-denied`; a
  malformed notice is `invalid-params`.
- **From a backend or a command**, with Pomade open or closed: `pomade-kit/node`'s
  `postNotice(notice, { source })` writes the notice into Pomade's queue,
  `<userData>/notices/queue/<epoch-ms>-<nonce>.json` (`QueuedNotice`: the notice plus `source` — the
  app's id or the command's name — and `postedAt`; a command in a Pomade terminal adds `tabId` and
  `projectId`), as a dot-file renamed into place. Pomade drains
  the folder at launch, in name order, and watches it while running; it removes each file once shown
  and renames an invalid one `.invalid`. A queued `openApp` action opens the `source` app's tab. The
  dev and the stable Pomade have separate queues (§2 "Which Pomade"; `POMADE_USER_DATA` overrides).
  `withdrawNotice({ key }, { source })` withdraws the same way; queued, it is a file of the same folder,
  `{ withdraw: <key>, source, postedAt }` (`QueuedWithdrawal`). The order of the files decides: posted
  then withdrawn before Pomade opens is never shown, withdrawn then posted is. A call about a key over
  the socket or from a frame takes effect after everything already in the queue.

### `apps` — the broker (`apps.open` needs `tabs.open`; the rest no capability)

| Method | Params | Result |
|---|---|---|
| `apps.call` | `{ app: string, method: string, params?: JsonValue, timeoutMs?: integer }` | the method's value (`JsonValue`) |
| `api.serve` | — | `{ methods: string[] }` — the manifest's `api` |
| `apps.open` | `{ app: string, page: AppPage }` | `{}` — that app's page is in front |

Pomade is the broker ([[PLATFORM]] "Transport and broker"): an app offers the methods in its
manifest's `api`; any of its clients — its backend over the socket, or a frame — becomes a
**server** by calling `api.serve`. `apps.call` carries a call to the target app's server and its
answer back. Pomade's own surfaces read app APIs the same way ([[PLATFORM]] rule 7), as the caller
`pomade`.

- **Checks, in order:** the caller's `calls` names the target (or the target is the caller's own
  app), else `capability-denied`; the target is hosted, else `app-absent`; the method is in its
  `api`, else `unknown-method`; something serves it now, else `app-absent`. `params` defaults to
  `{}` and must be plain JSON; `timeoutMs` is 100–60000, default 5000 (else `invalid-params`).
- **Which server:** the app's backend when it serves, else the frame that called `api.serve`
  last. `api.serve` from an app whose manifest declares no `api` is `capability-denied`. A server's
  session ending (frame reload, backend exit) withdraws it.
- **Request and response** — Pomade → server, then server → Pomade, on the server's own channel
  (postMessage or socket):

  ```ts
  { channel: "pomade", type: "request", id: "q7", from: "pomade-runner", client: "backend", method: "sessions.last", params: {...} }
  { channel: "pomade", type: "response", id: "q7", ok: true, value: ... }
  { channel: "pomade", type: "response", id: "q7", ok: false, error: { code: ErrorCode, message: string } }
  ```

  `from` is the calling app's id, `"pomade"` for Pomade itself. Only the server a request went to
  may answer it.
- **Who calls** — `client` is the kind of client: `"frame"`, `"command"`, `"backend"`, or `"pomade"` for
  Pomade's own surfaces. One of Pomade's commands (`pomade-git`) is a `"command"` from `"pomade"`. Pomade
  takes it from the connection the call came on; a `client` or `from` in the call's params is dropped.
  What it proves:
  - **`frame` is sure.** Only a page Pomade itself opened is one; whatever a program says on the socket,
    it is never a frame. So an app can keep a method for its own screens.
  - **`command` and `backend` are what the client said** in its `hello` (`role`), with the app's key. Both
    use the same key, and any program of this user can read its file: an agent that does can pass for the
    app's backend. The two tell an app's honest parts apart; they do not stop a program that lies.
- **The caller's answer:** the server's value; its error as given; `app-not-responding` when no
  response arrives within `timeoutMs` or the server goes away first; `app-error` for a value that
  is not plain JSON. `app-absent` and `app-not-responding` are the caller's cue to fall back.
- **Cycles** are not detected at runtime: `calls` declares them and install reports them (rule 4).

**Opening another app's page — `apps.open`** (`tabs.open`). A page is a tab of the app or one of its
screens: exactly one of two keys, holding the params of the app's own call unchanged.

```ts
type AppPage =
  | { tab: { route?: string, projectId?: string, key?: string, title?: string, kind?: string } }  // tabs.openApp's
  | { screen: { screen?: string, key?: string, route?: string } }                                 // screen.open's
```

- **What opens** is exactly what `app`'s own `tabs.openApp` or `screen.open` would open (§4 "Own tab",
  `screen`): the same tab, keyed tab or kept screen frame, navigated in the same way, with the same
  effect on the project in front, the screen in front and the keyboard. A tab without `projectId` goes
  where the caller's own `tabs.openApp` without one would go (§4 `tabs.open`, "A frame's own project").
  `app` may be the caller's own id.
- **Capability:** `tabs.open`, the one every other call that brings another thing in front of the user
  needs. The manifest's `calls` plays no part: it declares whose data an app depends on and must form no
  cycle ([[PLATFORM]] rule 4), while opening a page is navigation and reads nothing.
- **Only from a visible frame** of the caller, for a tab and a screen alike — its active tab in the active
  project, its shown panel, its overlay, its screen in front: a hidden frame's call is `invalid-params`;
  over the socket it is `capability-denied` (frame-only, §3 "Socket").
- **Refused**, the message naming the app where the fault is the app's: not installed → `app-absent`;
  installed, but Pomade cannot host it now → `app-absent` with the reason; a screen it does not declare
  (or none at all) → `not-found`; a tab kind it does not declare → `invalid-params`; an unknown
  `projectId` → `not-found`; a malformed `app` or `page` (neither key, or both) → `invalid-params`. A
  refused call opens nothing and moves nothing: every check comes first.
- A Pomade that does not serve the call answers `unknown-method`: the caller hides the link or says so.

**Platform reads of app APIs** ([[PLATFORM]] rule 7). Pomade asks these as the caller `pomade`;
an absent app, or one that does not answer in time or answers badly, leaves Pomade with its own
behavior.

- **The roster — `pomade-agents`' `roster.list`**, asked each time the "+" menu opens
  (1500 ms) and for every `agentTabs.launch` / `resume`. Params `{}`; the answer:

  ```ts
  { agents: RosterAgent[] }
  interface RosterAgent {
    id: string;                    // the roster id: no "/", "\" or line breaks; unique
    name: string;                  // what the "+" menu and the tab show
    command: string;               // one line: what the shell runs (an alias or a command on PATH)
    provider: "claude" | "codex";  // which CLI: its session store, resume command and output
    configDir?: string;            // absolute; default the provider's ($CLAUDE_CONFIG_DIR or ~/.claude,
                                   // $CODEX_HOME or ~/.codex)
    modes?: { id: string; name: string; args: string[] }[];  // "normal" first; default Normal and
                                   // Full autonomy (--dangerously-skip-permissions /
                                   // --dangerously-bypass-approvals-and-sandbox)
  }
  ```

  A malformed answer is refused whole. Pomade's own roster is the fallback: the built-ins claude
  and codex, plus one agent per `Agents/<name>/` folder with a `CLAUDE.md`, but for one with a file `.app-folder`, which an app
  keeps for its own sessions. While the app answers,
  its answer is the whole roster: each agent's `command` is the one launched, and an agent it leaves
  out is hidden. The workspace's `.pomade/agents.json` command overrides and hidden agents apply to
  Pomade's own roster only. The project's visible agents (§4 `project.read`) filter the menu as
  before.
- **Jobs that target a repo — `pomade-runner`'s `jobs.forRepo`**, asked by each repo row of the Git
  panel when it shows, when the window regains focus, and when Runner starts or stops serving or publishes its
  `jobs.changed` or `runs.changed` event (1500 ms). Runner declares the method in its manifest's
  `api`. Params and answer:

  ```ts
  { repo: { name: string; path: string } }   // the Git panel's name (what pomade-git accepts) and the real path
  { jobs: RepoJob[] }                        // [] when no job targets the repo
  interface RepoJob {
    id: string;
    name: string;                            // "Knowledge twice daily"
    operation: "commit-push" | "pull" | "push" | "fetch";
    schedule: string;                        // when it runs, in words: "13:00, 20:00", "manual"
    nextRun: string | null;                  // ISO 8601; null when no run is planned (a manual job)
    lastResult: { status: "done" | "skipped" | "failed"; at: string } | null;
    route: string;                           // Runner's tab route that opens the job
  }
  ```

  The row shows *Scheduled: Commit & push · 13:00, 20:00 — edit in Runner* per job — *Job: Pull · manual — edit in
  Runner* for one with no `nextRun` — and its hover gives the job's name, its next run (or "No run planned") and its
  last run (or "Not run yet"); the link opens Runner's tab
  at `route` (`tabs.openApp` semantics, in the active project). A malformed job is dropped; a malformed answer, an
  absent Runner or one not answering in time → no line. The contract (`REPO_JOBS_APP_ID`, `REPO_JOBS_METHOD`,
  `RepoJob`, `checkRepoJobs`, and `GitRunOutput` — what `pomade-git --json` prints) is in `pomade-kit/protocol`.
- **Agent sessions — `pomade-agents`' `sessions.forRepo` and `sessions.liveIn`** (the app's ARCHITECTURE §5).
  The app declares both in its manifest's `api`; the contract is in `pomade-kit/protocol` (`SESSIONS_APP_ID`,
  `SESSIONS_FOR_REPO_METHOD`, `SESSIONS_LIVE_IN_METHOD`, `checkRepoSessions`, `checkLiveIn`). Folders are absolute
  with symlinks resolved. 1500 ms each; an app that let a call time out is not asked again for 10 s — until it
  starts serving again. The Git panel reads these again when the app starts or stops serving and on its
  `sessions.changed` and `liveNow.changed` events (the app declares both in `events.publish`).

  ```ts
  // sessions.forRepo — asked for each local In progress row whenever the list is read: a worktree by its
  // folder; a branch (not in a worktree) by the repository's folder and its name.
  { folder: string; branch?: string }
  { sessions: RepoSession[] }                // start folder at or below `folder` (and on `branch`), newest first
  interface RepoSession {
    id: string;                              // the provider's session id
    agent: string;                           // roster id
    name: string | null;                     // null = unnamed
    status: "active" | "on-hold" | "finished" | "done" | "done-skip";
    live: "working" | "needs-you" | "idle" | "closed";
    cwd: string;                             // the start folder
    branch: string | null;                   // recorded at start; null when the provider records none
    project: string | null;                  // stable project id; null = the Workspace project
    startedAt: string; lastActiveAt: string; // ISO 8601
  }
  // sessions.liveIn — "is an agent live here?", asked by merge / pull / switch (the repository's own
  // checkout), rebase / remove (the branch's worktree), the In progress rows and `pomade-git` (through
  // `agents.liveIn`).
  { folder: string }
  { live: boolean; sessions: LiveSession[] } // live: true exactly when a session here has a folder
  interface LiveSession {
    sessionId: string | null;                // null: an agent tab not prompted yet
    agent: string;
    cwd: string | null;                      // null, only with `pids`: it changes no folder (below)
    source: "tab" | "run" | "provider";      // a Pomade agent tab, an unattended Runner run, or a session an app runs itself, without a terminal
    job: string | null;                      // the Runner job of a run; null for the others
    state?: "working" | "needs-you" | "idle"; // what it is doing, when the app knows; a run is never idle
    pids?: number[];                         // the session's root processes: what descends from one is this session's
  }
  ```

  The row links the live session, else the latest (`pickBranchSession`): *agent name · session name* (*unnamed
  session* in italics); the link goes to the live agent tab on it, else opens the page of the app that runs it (`reported` of
  `sessions.list`, below), else resumes it in a new agent tab, in the session's project; in the Workspace project when it names none or that project is gone ([[PLATFORM]] rule 9). A malformed session is dropped; a malformed `forRepo` answer, an absent app or
  one not answering → no link. "Agent live here?" joins the app's answer with Pomade's own terminals, both cut to
  the caller's rule (at or below the folder for the Git panel; also a session whose folder holds it for `agents.liveIn`); a malformed
  `liveIn` answer, an absent app or one not answering leaves Pomade's terminals alone. A session's `state`
  is optional; any other value refuses the answer whole. **`cwd: null`** is a session that changes no folder: the app
  sends it whatever folder was asked, with at least one of its `pids` (without, the answer is malformed). It is no live
  agent — no row, no block, no count — and all it says is that its processes are not to be waited for, wherever they
  stand (`noFolderPids` of `agents.liveIn`, for `pomade-git`). A `source` Pomade's kit does not know is read as
  a session at work. Pomade asks afresh each time and keeps no answer: once `provider.reportSessions` has answered a
  report without `live`, a merge started right after does not meet that session. While an app that timed out is left
  alone, its sessions are not known: the Git panel sees Pomade's terminals only, `pomade-git` also the `claude` and `codex` processes. Pomade takes no `idle` from a run, and a tab with no
  `state` takes Pomade's own reading of its terminal (`agents.liveIn` above).
- **A finished review's session — `pomade-agents`' `sessions.setStatus`**, `{ ids: [sessionId], status: "done" }`, asked
  once when "Finish and close session" (the comments on a document) has closed the session's tab. The app
  declares the method in its manifest's `api`; any answer but an error counts, and an absent app, an error or no answer
  within 1500 ms changes nothing: the tab is closed all the same.
- **A project's sessions — `pomade-agents`' `sessions.list`**, asked when a document's Comments panel or its session
  picker opens, with the sessions behind the In progress rows, and before Pomade resumes a session for the user (1500 ms; a timeout
  leaves only this call alone for 10 s; `{ since: { epoch, revision } }` once Pomade has a copy). The app declares it in its manifest's `api`;
  the shapes are the app's (its CONTRACTS "Sessions"). Pomade reads `epoch`, `revision`, `full`, `removed`, and of each session `id`,
  `summary.agent · cwd · startedAt · lastActiveAt · firstMessage.text`, `record.name · status · cwd · startedByRunner`,
  `attribution.projects`, `hidden` and `reported`. A session with `startedByRunner` or without a `record` is never offered.
  **`reported: { app, page } | null`** is what the app that runs the session said of it: `app` its id, `page` an `AppPage` of it or
  null (§4 `apps.open`). Pomade never resumes such a session for the user: outside a live agent tab the In progress link
  opens the page, or says why not, and comments are not sent to it. Absent = null. The app's own `agentTabs.resume` is not
  held back. Nor does Pomade resume a session that `sessions.liveIn` of `/` lists then with a `source` other than `tab`. No usable
  answer → Pomade's own session history.
- **Sessions — `pomade-agents`' tab at route `sessions`.** The Session history button in the tab strip opens
  it (`tabs.openApp` semantics, in the active project) when the app is installed and available;
  otherwise Pomade's own Session history.

## 5. Hosting behavior (what an app can rely on)

- An app tab is an `<iframe>` on `pomade-app://<id>/<entry>`, served with
  `cache-control: no-store`. Like every Pomade pane it is **hidden, never unmounted**: switching
  tabs or projects keeps the app's JS state; events still arrive while hidden.
- An app tab belongs to the project it was opened in, like any tab, and its `welcome.project` is
  that project (§3). Each frame gets its own handshake; two frames of one app share nothing except what Pomade stores for them.
- **Keyboard.** A frame out of sight in Pomade's window (a tab not in front, a panel not shown, a screen not in
  front) never keeps the keyboard. A page that asks for it there (`window.focus()`, `element.focus()`) loses it
  within about 100 ms, back to what had it before: do not ask while `visible` is false. A frame that had the
  keyboard when it went out of view gets it again when it is back, unless something else has it. Its window gets
  the keyboard; the element focused inside it is the app's to focus again.
- A missing, removed, or invalid app shows an in-tab "App unavailable" page with the reason.
  A disabled app's says "<App> is disabled" (§2). Pomade itself is never affected by an app's failure.
- A side panel is the same `<iframe>` on the `panel` surface, under a header with the icon's
  title. It is created the first time its icon is shown and then hidden, never unmounted —
  across panel switches, project switches and a collapsed column. Panels follow the active
  project (`project.changed`); there is one panel frame per icon, not one per project. A click on
  the icon, or the app's own `panel.show` (§4 `panel`), brings it forward; `panel.show` may also
  move it to a route.
- **Overlay** (a shortcut or a quick action with action `overlay`, §1, or the app's own `overlay.open`, §4): a small frame of the app, 420 wide and as high as the
  shortcut's or the quick action's `height` (§1) or `overlay.open`'s asks — 220 when neither names one — until the app asks for another height (§4 `overlay`),
  clamped alike, under a drag handle, centred over
  the active tab's area (or placed by `anchor`) under a dimming scrim, on `surface: "overlay"` at the shortcut's `route`
  (no icon; the quick action's or `overlay.open`'s route) — whatever the active tab is, and whether or not the app was ever opened. It takes
  keyboard focus. It closes on a plain Escape (the app forwards an unhandled one, §3 "Keys"; Pomade
  closes on it, and on Escape pressed in Pomade's own UI), a click on the scrim, or `overlay.close`;
  focus then returns exactly where it was — a terminal, an editor caret, another app's frame — or,
  when `tabs.openFile` opened an editor tab meanwhile, goes to that editor (§4 `tabs.open`). One
  overlay at a time: the same shortcut or quick action again refocuses it, another one replaces it. Each open is
  a fresh frame (a new handshake); what it must remember goes to `state` (§4). The scrim dims the pane
  area only; the card stacks above everything else in the window. The user drags the card by its handle
  anywhere in the window below the title bar — over the pane area, the tab strip, the side panel, the
  strip and the Projects panel — and Pomade keeps it whole inside the window with a 16 px margin. Pomade
  remembers where it was left, per app and machine, and that app's next overlay that names no place — its
  shortcut, or `overlay.open` without an anchor or with `"center"` — opens there, clamped into the window
  as it is then (a smaller window, another display); `overlay.open` with `anchor: "panel"` opens beside
  the side panel instead (§4 `overlay`).
- An app's **screen** (§4 `screen`) is the same `<iframe>` on the `screen` surface, laid exactly
  over the project's columns (icon strip, side panel, tabs and panes). Like a pane it is **hidden,
  never unmounted**, one frame per (app, screen, key), for the run; the columns under it are hidden
  the same way, so going between a project and a screen keeps both sides' state and moves nothing.
- A screen's **popups** (§4 `popups`) are drawn by Pomade in a layer over the screen frame: the
  layer takes no pointer outside the popups, the divider and the rolled lines, so the app's own card,
  scrim and controls under it keep working, and none inside a view of the app's own. A popup's terminal or file is the project's very pane,
  moved into the popup while it shows there and moved back after — the same terminal and editor,
  never mounted twice. While the divider or a header is dragged, the screen frame gets no pointer.
- App frames may submit forms (`<form>` submits on Enter); their sandbox is `allow-scripts
  allow-same-origin allow-forms`.
- Every app frame — tab, side panel, overlay — may write text to the clipboard:
  `navigator.clipboard.writeText(text)` in a click (or any user gesture) handler puts it on the
  system clipboard. Reading is refused: `navigator.clipboard.readText()` rejects. Nothing else
  of the browser's powerful features (camera, microphone, location, notifications) is available.
- A `startOnLaunch` app's launch panel frame exists from launch on, hidden (§1); a frame cannot
  tell whether it was started at launch or opened by the user.
- **A call always settles.** Pomade answers every call a live frame makes, exactly once — a
  frame just shown again, hidden, or in the middle of a new handshake alike. A call still in flight
  when the frame sends `hello` again is answered before that handshake's `welcome`: with its result
  when it has one by then, else with `not-ready` (a call whose work Pomade had not begun is then
  not done). A frame that is closed — its tab or panel gone, its app updated — is answered nothing.
- An app frame runs in its own process. Once Pomade shows it (a panel's icon pressed, its tab
  brought back), it takes pointer input only after the window has drawn it — 2 of Pomade's
  animation frames for a tab, up to 5 for a panel, tens of milliseconds; a click sent earlier is
  dropped, not queued. A person never meets this. Automated tests that click right after showing a
  frame wait 5 animation frames first.
- Opening an app: its strip icons (§1), or the new-tab menu, which lists every installed and
  dev-linked app and opens its default view (no icon, route `""`).

**Theme and design tokens.** An app looks like Pomade by using Pomade's design tokens and
Pomade's theme — not the Mac's appearance (`prefers-color-scheme`), which can be dark while Pomade
is light.
- `pomade-kit/tokens.css` is Pomade's design tokens — colors, type, spacing, radii, elevation,
  sizes — as CSS custom properties (`--bg`, `--text`, `--accent`, `--border`, `--space-2`, …) on
  `:root`, with `color-scheme`. It is generated from Pomade's own tokens (`src/renderer/tokens.css`,
  by `scripts/kit-tokens.mjs`), never copied by hand; Pomade's unit tests fail while the pinned
  kit's copy differs. It holds two sets of colours, Diamond light (`:root`) and Diamond dark
  (`:root[data-theme="dark"]`, from `src/shared/themes.ts`): what an app shows outside Pomade, and in a
  Pomade that sends no `themeInfo`.
- `pomade-kit/sdk` `followTheme(host)` puts the theme on the frame's root and follows each
  `theme.changed`: the base as `data-theme` (`<html data-theme="dark">`), the theme's own colours and its
  `color-scheme` on the root's style, over the kit's. Nothing of the theme before is left there.
  `applyTheme("light")` does it once (an app outside Pomade). `host.theme.get()` is the base,
  `host.theme.info()` the theme with its colours (`null` when Pomade sent none), and
  `host.theme.onChange(cb)` gives both, for what an app draws itself, such as a canvas.
- What an app shows, then: the colours Pomade sent; without them its own dark or light, by the base;
  with no dark of its own, its light look in every theme — whole and readable, its page,
  native controls and scrollbars light, on a page Chromium paints white where the app paints none.
- **No flash while a frame loads.** Pomade shows a frame once its page has the theme; until then the
  surface under it shows. The kit's `connect()` says in `hello` that it will tell, and sends `drawn` in the
  second animation frame after the welcome: call `followTheme` as soon as `connect()` answers. A page whose
  `hello` promises nothing is shown at its `hello`, and any page two seconds after it has loaded or said
  `hello`, whichever came first.
- **A side panel shows through.** Behind a `panel` frame lies the side panel's own background. It shows where
  the app paints nothing: no background on `html`, on `body` or on an element that fills the page
  (`:root[data-surface="panel"] body { background: none }`, with `welcome.surface` put on the root by the app),
  and only while the root's `color-scheme` is Pomade's, which `followTheme` sees to: Chromium paints an opaque
  page behind a frame of the other scheme. A tab, an overlay and a screen are solid: there the app paints its page.

## 6. Standalone and the fake host

Opened outside Pomade (a browser, a test), an app finds no host and shows its "no Pomade host"
state; it never throws. For development and tests, `pomade-kit`'s fake host implements this whole
document in memory — files with frontmatter and every file write (the same field-only code),
symlinks within the manifest's folders, groups and projects with their settings, visible
agents and the app's scope folders, the active project, the web links the app opens (`tabs.openLink`, following a `webLinksOpenIn` option for the
setting), the app's own tabs (`tabs.openApp` opens, focuses or moves one to a new
route, as in Pomade; keyed tabs with their titles and kinds, `tabs.setRoute`, `tabs.setTitle`, `tabs.close`, and the
user renaming or closing a tab), scripted folder- and file-picker answers, scripted write failures (a
permission, I/O or already-exists failure on the next write to a path, answered with Pomade's error
codes), silent file changes (the bytes and mtime change with no watch event, so a changed-on-disk
check can be tested),
scripted git repos (`git.getState`, `git.changed`), the event bus (Pomade ready, platform and other apps'
events raised by the test, other apps subscribing to the app's own events), other apps with the APIs, tab
kinds and screens the test gives them (`apps.call`, `apps.open`, recorded in `fake.openedPages`), agent tabs (seeded,
launched, resumed, renamed by the user, updated by the test, each change heard as
`agentTab.changed`), frames opened as a tab or a panel for a strip icon (hidden or shown), the overlay the app
opens (mounted as a frame at its route, sized by `overlay.resize`, closed by Esc, `overlay.close` or a click
outside, focus back to the opener), the side panel the app brings forward (`panel.show`, recorded in
`fake.panelShows`: a mounted panel frame of that icon is shown and gets the route change, the app's
other panel frames are hidden, a panel frame attached later opens at the route), file deletes (heard by watches), badges, the app state, Pomade's theme (`theme`
option, `setTheme` → `theme.changed`: the base alone or a whole `ThemeInfo`) — speaking the same
messages, so the same app code runs against Pomade and against the fake host.

Its socket side (`pomade-kit/fake-host/node`) serves the same in-memory host on a Unix socket with
Pomade's layout (`<userData>/run/pomade.sock`, `<userData>/app-keys/<id>`), so an app's backend and
commands connect to it as to Pomade: the handshake (version, then identity and role), the broker
(`api.serve`), events, `project.*`, `agentTabs.*` and `tabs.openApp`. A test reads the env a backend
or command gets from it and drives the UI ↔ broker ↔ backend round trip without Pomade.

## 7. Using it from an app

Through `pomade-kit` (`github:dd-voronov/pomade-kit#vX.Y.Z`): `connect()` performs the
handshake and returns a typed client (`host.project.getActive()`, `host.files.readFolder(…)`,
`host.files.watch(…, onChange)`, `host.files.readFile(…)`, `host.files.setField(…)` and the other
`files.write` methods, `host.files.symlink(…)`, `host.files.pickFolder(…)` / `pickFile(…)`, `host.project.list()`,
`host.project.getSettings(…)` / `getAgents(…)` and their setters, `host.project.getScopeFolders(…)` / `addScopeFolder(…)` / `removeScopeFolder(…)`, `host.project.activate(projectId)`, `host.project.onChange(…)`,
`host.tabs.openFile(…)` / `openTerminal(…)` / `openAttached(…)` / `openLink(…)`, `host.strip.setBadge(…)`, `host.groupRow.setCount(…)`,
`host.workspaceRow.setCount(…)` / `.get()`,
`host.state.get(key)` / `.set(key, value)` / `.onChange(…)`, `host.tabs.openApp(…)` /
`.setRoute(route)` / `.setTitle(title)` / `.close()`,
`host.onRouteChange(…)`, `host.overlay.close()`, `host.pictures.show(…)`, `host.git.getState(…)`,
`host.git.watch(…, onChange)`, `host.events.subscribe(name, handler)` / `.publish(name, payload)` /
`.hasSubscribers(name)` / `.onSubscribersChange(…)`, `host.notices.post(…)` / `.withdraw(…)`,
`host.apps.call(app, method, …)` / `.open(app, page)`,
`host.agentTabs.list(…)` / `.setTitle(tabId, title)` / `.focus(tabId)` / `.launch(…)` / `.resume(…)` / `.sendText(…)` / `.close(tabId, { endBackgroundWork? })` / `.interrupt(tabId)`; the
`welcome` target as `host.welcome.surface` / `.icon` / `.route` / `.key` / `.kind`) or reports "no host". The kit's
README is the usage reference; this document is the protocol.

## 8. App release ritual

- Dev Pomade uses dev links and dev installs (`pomade apps …`, the default target).
- Installing an app build into the **stable** Pomade (`pomade apps install --stable`) happens only
  on the Owner's explicit word, like Pomade's own releases. The first such install freezes the Host
  API as v1.

### Bundled apps

A Pomade release carries chosen apps and the stable Pomade installs them at start.

- **The pin.** `bundled-apps.json` in the Pomade repo lists repos, each with a git URL, a tag and the
  app folders its build produces: `{ "repos": [{ "repo", "tag", "apps": { "<id>": "<folder>" } }] }`.
  One repo may build several apps (`pomade-planner` builds `pomade-planner` and `pomade-board`). An
  app repo's tag must build with `npm ci && npm run build`, and each named folder must hold an
  installable build whose manifest id is the key.
- **Packaging.** `npm run dist:mac` runs `scripts/bundle-apps.mjs`: it clones each repo at its tag,
  runs its build, checks each folder's manifest, and copies it to `bundled/<id>/`; electron-builder
  ships that as `Contents/Resources/bundled-apps/<id>/`, outside the asar. A missing tag, a failed
  build or a wrong manifest fails the packaging.
- **At start** (a packaged Pomade, before the app registry's first scan), per bundled app:
  absent → installed; installed at an older version, or with no valid manifest → updated; installed at
  the same or a newer version (an install by hand) → kept; removed by the user at this build's version
  or a newer one (`app-removals.json`, §2) → not put back — a later release with a newer build installs
  it again. An install is the same as `pomade apps install`: the app's key, then the registry links its
  commands, starts its backend and loads its launch panel. Apps not in the bundle are left alone.
- **One notice** (source `pomade`, shown as "Pomade") lists what was installed or updated, only when
  something was — e.g. "An app installed with Pomade" / "Installed: Planner 0.1.0".
- A dev Pomade installs no bundled apps.
