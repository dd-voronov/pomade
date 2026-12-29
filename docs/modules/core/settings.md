---
doc: docs/modules/core/settings.md
audience: engineers, product
holds: the unified Settings modal — its window and menu, every section and setting (Settings ▸ Apps included), where each is stored; settings without a row; how it is built
kind: reference
---

# Settings — the one unified settings surface

**Module:** `core` · **UI:** the sectioned Settings modal (`settings-modal`) · **Code:**
`src/renderer/modules/settings/` (`SettingsModal`, `sections.ts`; one component per section — `GeneralSection`,
`AppsSection`, `QuickActionsSection`, `EditorSection`, `TerminalSection`, `BrowserSection`, `FileTreeSection`, `LocalHistorySection`;
`MovingAroundRows`, `SidePanelRow`, `AfterClosingTabRow`; `AppRows`, `PlaceChips`, `PlacePicker`,
`placement-edits.ts`; `QuickActionLine`, `QuickActionDetails`, `QuickActionIconRow`, `TypedField`,
`quick-action-edits.ts`, `use-action-choices.ts`; `AssetsPlaceRows`, `LocalHistoryLimits`, `NameListEditor`, `CommandsPathRow`,
`StartupWorkspacePrompt`), `src/renderer/components/{Modal,Switch}.tsx`,
`src/renderer/modules/browser/ClearBrowserData.tsx`, `src/renderer/stores/app-settings-store.ts`,
`src/renderer/font-catalog.ts` · **unit:** `placement-edits.unit.test.ts`, `quick-action-edits.unit.test.ts`, `app-settings-store.unit.test.ts`,
`app-settings-files.unit.test.ts` · **e2e:** `settings.spec.ts`, `settings-apps.spec.ts`, `settings-quick-actions.spec.ts`, `app-quick-actions.spec.ts` (an app's actions), `app-placement.spec.ts`,
`close-tab-origin.spec.ts`, `web-links.spec.ts` (Web links open in), `agent-pages-view.spec.ts` (Agents’ pages),
`browser-visited-pages.spec.ts` (Clear browser data), `font-settings.spec.ts`, `local-history-streaming.spec.ts`
(the Local history lists), `settings-in-workspace.spec.ts`, `local-history-limits.spec.ts`,
`picture-local-versions.spec.ts` (the pictures' space), `projects-panel-reveal.spec.ts` (Settings has no Experimental section)

## What it does

All settings live in **one sectioned modal** titled "Settings": a menu on the left with one button per
section, the active section's controls on the right. `Esc` or × closes it. Entry points open the same
surface (`useSettingsStore.openSettings(sectionId?, itemId?)`):

- the Projects panel footer **Settings** button (gear + label; gear-only on the collapsed rail);
- **Cmd+,** — the File ▸ `Settings…` menu item;
- the file tree header's **File tree options** (⋯) menu ▸ `Ignored items…`, which deep-links to the
  *File tree* section;
- **Open Settings** in a tab of a disabled app, which deep-links to *Apps*.

The window is 1130 px wide and 794 px high on every section, and no larger than the app window leaves
room for. The header and the menu stay in place; only the section's content scrolls, and each section
opens at its top (`Modal` `fillBody`; the content element is keyed by section).

Sections come from a registry (`SETTINGS_SECTIONS` in `sections.ts`), in menu order: **General** (the
default), **Appearance**, **Apps**, **Quick actions**, **Editor**, **Terminal**, **Browser**, **File tree**, **Local history** and **Agents’
pages** ([the view](../browser/agent-pages-view.md) "Settings ▸ Agents' pages"). A new section is one registry
entry plus its component; the modal shell needs no change. Changes apply at once; there is no Save button.

General, Appearance, Editor, Terminal, Browser, Local history, the placement of apps and the quick actions are **app-level**: persisted in
the active workspace's `.pomade/settings.json` (preferences) and `.pomade/state/view.json` (view state), shared
by every Pomade opened on that workspace ([workspaces and persistence](./workspaces-and-persistence.md)).
The exceptions are named at their rows.

## General

Three groups under small headings.

**Moving around** (`MovingAroundRows`) — how opening, switching and closing take the user around Pomade.

- **Side panel when switching projects** (`setting-side-panel-across-projects`) — `Each project keeps its
  own` (default) / `Same panel in all projects`; `sidePanelAcrossProjects`: `per-project` / `same`. Turning
  `same` on starts with the panel shown at that moment ([side panels](./side-panels.md) "One panel for all
  projects").
- **After closing a tab, show** (`setting-after-closing-tab`) — `Previous tab in the project` (default) /
  `Where I was before it opened`; `afterClosingTab`: `previous` / `origin`. With `origin`, a tab that an app,
  a link or a notice opened or focused — moving the user from another project or from an app's screen —
  remembers that place, and closing it while it is in front returns there. Picking a project or a screen
  oneself forgets it, and closing several tabs at once never moves the user. The places are kept for the run
  only ([stores](../../contracts/stores.md), "Back to where a tab took the user from").
- **Single click opens a preview tab** — on by default. A single click on a file in the tree, or on a row
  in the Git panel / a commit tab / a branch tab, reuses one preview tab (title in italics), replaced
  by the next single click until the tab is used (clicked into, edited, another tab selected). Off:
  every click opens its own tab. (`previewTabMode`; [preview tabs](../tabs/preview-tabs.md))
- **Group Leader line always visible** (`setting-group-rows-always-visible`) — off by default. On: a folded
  top-level group keeps its apps' group rows under its header. (`groupRowsAlwaysVisible`;
  [groups and projects](../projects/groups-and-projects.md) "Apps' group rows")

**Startup**

- **Confirm workspace on startup** — off by default. On: a "Continue in this workspace?" modal at
  launch, showing the root path with `Change workspace…` and `Continue`. The decision to show is latched
  at the first launch-time hydration — flipping the setting mid-session never pops it.
  (`confirmWorkspaceOnStartup`; `StartupWorkspacePrompt`)

**Workspace**

- **Current workspace** — the active root path (`(none)` before one is chosen) with the
  `Change workspace…` button (`setting-change-workspace`).

## Appearance

One page with three screens (`AppearanceSection.tsx`): the picker, and **Adjust…** and **Rotate…** over it. All of it is view
state, this Mac's for this workspace ([persistence](./workspaces-and-persistence.md)).

- **The picker** (`theme-<id>`) — a card for each of the 14 themes in `THEMES`' order, with a drawing of Pomade in it
  (`ThemePreview.tsx`, the theme's own tokens and backdrop on the drawing's element). A click changes all of Pomade.
- **Adjust** (`AdjustPage.tsx`) — a large preview over a table with a row for each theme: Colours, Gradient, Texture and
  See-through, and the strength. The layers switch on their own; Colours switches all three off; the strength is locked while
  neither the gradient nor the texture is on. A change is saved for that theme only, light and dark apart, and is
  seen in Pomade when the theme is in use. Only the rows scroll.
- **Rotate** (`RotatePage.tsx`) — how often, in which order and which themes take turns. Nothing changes before Apply; Remove
  is there while a rotation is on. The clock is main's (`src/main/theme-rotation.ts`).

## Apps

One line per installed or linked app, by name (`AppsSection`); `No apps are installed.` when there are none.
A hint states where things are kept: an app's settings in this workspace, whether it is enabled on this Mac,
for every workspace.

**The line** — icon, name, version, the word `Enabled` / `Disabled` (`Enabling…` / `Disabling…` while it
changes) and a switch named `<App> enabled`. The line of an app that runs unfolds on a click to its settings;
every line starts folded. A disabled app is its line only, dimmed. An app that cannot run says why under its
name and does not unfold.

**The switch** is kept on this Mac (`apps.setDisabled`; [app hosting](./app-hosting.md) "Disabling an app").
Turning it off asks `Disable <App>?` (`Disable` / `Cancel`): the app stops now, also in the background; what
it runs itself ends — its jobs, its services and the agents in its own sessions; its data is kept; and, when
enabled apps name it in their manifest `calls`, "`<names>` use `<App>` and may work less well without it."
(`disableMessage`). Turning it on asks nothing. The switch takes no click until the app list says the change
is made, and a failure is a toast.

**Unfolded**, the rows edit the app's entry in `appPlacement` (`AppRows`; how the values act on the strip:
[side panels](./side-panels.md) "Where an icon shows and what it opens"):

- **Icon in the strip** (only for an app with strip icons; all its icons together) — `Shown` (default) /
  `Hidden`, then **Except in**: a chip per excepted group or project, each with a ×, and **Add exception…**.
  An exception is the opposite of the default. A chip's tooltip names the group or project with its path.
  Chips stand in the Projects panel's order, the Workspace project first.
- **Icon opens** — `Side panel` / `Tab` / `Side panel + tab`. An app none of whose icons has a panel shows
  the word `Tab` and no menu. While the app's icons differ and the user has chosen nothing, the menu reads
  `Set by the app`.
- **Tab** — shown while the icon opens a tab and the app declares a tab view with a route other than `""`:
  the app's `tabViews`, with `Main tab` for the default view unless the app names that view itself.
- **Show in the + menu** — a checkbox, for the whole workspace (`inPlusMenu`).
- **The group row** (only for an app with one), under the row's title (**Group Leader**): "Shown in every
  top-level group", then **Except in** — the top-level groups that hide it. It edits `Group.hiddenAppRows` in
  `workspace.json`, the field the group's own menu edits.

**Add exception…** opens a picker (`PlacePicker`) in two steps: first **Workspace**, the group tree as the
Projects panel orders it, and **No group** (only while some project is in none); then, inside a group or
**No group**, **Whole group** ("and the groups in it" when it has sub-groups; not for No group) or one
project. For the group row there is one step, the top-level groups. A group or project that is an exception
already, or lies inside an excepted group, is ticked and cannot be picked. Keys: arrows, Home and End move,
→ opens a group, ← goes back, Esc (or Tab) closes the picker alone.

**Editing rules** (`placement-edits.ts`, pure): every edit drops the exceptions of groups and projects that no
longer exist (they are not shown either); choosing the other default keeps only the exceptions that differ from
it, so exceptions made here are all dropped; an app left at its defaults has no entry. The entry of an app that
is no longer installed stays.

## Quick actions

The user's own buttons of the icon strip, `quickActions` in the order the strip shows them
(`QuickActionsSection`; the type: [types](../../contracts/types.md)). A hint says what they are, beside **Add quick
action…**; without an action that is the whole page.

**The menu** lists what can be added, in groups; the group **Pomade** (`POMADE_OFFERS`) has `New terminal`, `Run a
command`, `Start an agent`, `Open a file`, `Open a web page` and `Open an app page`. Then comes a group for each app that can run and offers actions, by its name, with
the titles and icons of its manifest (`offerGroups`). A pick adds the action at the end,
unfolded, with the focus on its first detail.

**The line** — a handle, chevron, icon, name, what it does ("Open an app page · Board"), in red what keeps it from
working, and where it shows (`Everywhere`, `Everywhere but 2 places`, `3 places`, `No place chosen`). What it does is
left out while the name says the same. A click unfolds the line; several can be unfolded. Opened with an `itemId`, the
page scrolls to that action and unfolds it.

**The order** changes by dragging a handle (a line shows where the drop goes; none when it would change nothing) or
with ↑ ↓ on a focused handle, which keeps the focus.

**Unfolded:**

- **Name** — follows the details until the user changes it: the command, the agent, the file's name, the site, the page
  or, for an app's unnamed default view, the app; for an app's own action the chosen detail, else the action's title. Whether it was changed is not stored: a name equal to the suggested
  one follows (`withDoes`). An emptied name goes back to the suggested one.
- **Icon** — **Change…** opens the icon picker of groups and projects without images, in a popover; a pick closes it.
  `Clear icon` gives back the icon of what the action does (`quick-action-glyphs`, shared with the strip), stored as no `icon`.
- **The details**, by kind: **Command**; **Agent** — the whole roster, as **+** offers it in the Workspace project;
  **File in the project**; **Address**; **App** and **Page** — the apps that can run, and the app's `tabViews` with its
  default view (stored as `main`; `Main tab` unless the app names it). An app with one page needs no choice. A view
  other than the default whose id is `main` cannot be told from it and is not offered. An app's own action has the one
  detail it asks for, if any, under the app's name for it.
- **Shown** — `Everywhere` with **Except in**, or `Only in chosen places` with **Shown in**: the chips and the picker of
  Settings ▸ Apps, with its editing rules.
- **Remove quick action** — at once, without a question; the focus goes to the next line.

**What an app offers to choose from** (`useActionChoices`) is asked while the line is unfolded: when it unfolds, when the app
is updated or its backend's state changes, and every 3 s while the app cannot say. Meanwhile the row says so ("The list cannot be shown now: Runner
is not running.") and keeps the choice, by its stored label. A pick stores value and label; a label the app has changed
since is stored anew when the list arrives. An empty list is told too. The row is hidden while the app does not run.

**Text fields** (`TypedField`) save when left or on Enter; Esc puts the saved text back and does not close Settings.
Refused text stays in the field with the reason under it, and nothing is saved. An address is read as the browser's
address field reads it, but never searched for: `example.com` gets `https://`, a local server (`localhost:3000`) or
any `host:port` gets `http://`; what is not `http` / `https` is refused. A path is relative to the project's folder: an absolute one, one from the
home folder, one that leaves the project and one that names a folder are refused (`typedPath`).

**What is missing or wrong** (`actionWords`): `Write a command`, `Choose an agent`, `Name a file`, `Write an address`,
`Choose an app`, `Choose a page` (also when the app no longer has the page), `<App> is disabled`, `<App> cannot run`,
`<app id> is not installed`, `<agent id> is not among the agents`; for an app's own action `<App> no longer offers this action`,
`<Detail> is not chosen` and, once the app has answered, `<choice> is no longer in the list` (its button stays: the strip does not ask). The line of a disabled app is dimmed. Such an action
stays editable and removable; the Page row is hidden while the app does not run, and the page chosen is kept.

## Editor

- **New markdown opens as** — `Rich` (default) / `Raw`; the stored value is `rendered` / `raw`. Whether a
  freshly opened `.md` file starts in a rich view — the one "Editing markdown" picks — or raw; a file the
  rich editor cannot parse still opens raw. The
  editor's ⋯ menu carries the same control. (`markdownDefaultMode`)
- **Editing markdown** — `Keep formatting` (default) / `Adjust formatting`. Picks which rich view
  markdown gets: Keep = **Live** (the file changes only where you type); Adjust = **Rendered** (saving
  an edited document rewrites its body in Pomade's canonical style). Read at open/toggle time only —
  already-open documents keep their view. (`markdownFormatting`; see [editing modes](../editor/editing-modes.md))
- **Editor font (raw)** — the raw source editor's *prose* font: a curated dropdown (no free text) of
  monospace faces — `SF Mono (default)`, `PT Mono`, `Monaco`, `JetBrains Mono (bundled)`,
  `IBM Plex Mono (bundled)` — plus proportional faces `System UI (sans-serif)`, `Serif (Georgia)`,
  `Sans (Helvetica Neue)`. Code-shaped regions (fenced and indented code, inline code, tables, YAML
  frontmatter) stay monospace whichever is picked. Changing it restyles open raw editors live.
  (`editorRawFont`; [fonts](../editor/fonts.md))
- **Replace -- with — while typing** — on by default. Typing `--` followed by a space, Tab or Enter
  becomes an em-dash in the three editable markdown views; never inside code blocks, inline code or
  frontmatter. (`emDashReplace`)
- **Save files added to documents** — where a picture or file pasted or dropped into a markdown document is saved: next to
  the document (default), in an `assets` folder there, or in one folder, picked with **Choose…**. A cancelled picker keeps
  the setting. (`assetsPlace`, `assetsFolder`; [assets](../editor/assets.md))

## Terminal

- **Terminal font** — the xterm font for terminals **and** agent panes: the same curated monospace list
  (monospace only — an xterm grid requires it). Bundled fonts render without being installed on the Mac.
  Changing it restyles live sessions. (`terminalFont`; [rendering](../terminal/rendering.md))
- **Copy on select** — on by default. Finishing a mouse selection in a terminal copies it and flashes a
  confirmation; Cmd+C and the terminal's right-click Copy work either way. (`terminalAutoCopy`)
- **Commands in other terminals** (`CommandsPathRow`; hidden when Pomade's commands are off, as in a test run
  without the hooks) — shows the state of Pomade's one marked PATH line in `~/.zprofile`
  and a button, `Add line` / `Remove line`. Status reads `On — ~/.zprofile puts <bin> on PATH.`,
  `Off — ~/.zprofile has no Pomade line.`, "has a Pomade line that was edited; adding repairs it", or
  "puts another Pomade's commands on PATH (…)". Pomade's own terminals always have the commands;
  nothing writes the rc file except this row (or `pomade path install` / `remove`). Removing takes only
  the marked line out. A failure shows an inline alert. (`commands.pathLine` / `commands.setPathLine`)

## Browser

The web browser itself: [browser tabs](../browser/browser-tabs.md).

- **Web links open in** (`setting-web-links-open-in`) — `Pomade` (default) / `Default browser`; the stored
  value is `pomade` / `default-browser`. Where a web link (`http` / `https`) opens: a new browser tab of
  the active project, or the Mac's default browser. It applies to Cmd+click in a terminal and in a
  document (and the link popover's `Open`), and to a plain click on an image chip with a web
  address, on a link in a commit message and on the Branches pane's pull-request link. Cmd+Shift+click always opens
  the link in the other place. Every opener calls `openWebLink` (`modules/browser/web-links.ts`);
  `webLinkPlace` (`src/shared/browser.ts`) picks the place; an address that is not `http` / `https` goes
  to the system's door. (`webLinksOpenIn`; [links in terminals](../terminal/file-and-url-links.md),
  [links in documents](../editor/editor-links.md))
- **Clear browser data…** (`setting-clear-browser-data`; row label `Browser data`) — opens the
  `Clear browser data?` confirmation (`ClearBrowserData.tsx`, the same one the browser bar's ⋯ menu
  opens): cookies, sign-ins, the data sites keep, visited pages and site permissions go, in every
  project; open tabs stay open; running downloads are not ended. Done toasts `Browser data cleared`;
  a failure toasts `Could not clear all browser data: …`. The data lives in the browser's one session
  (`persist:browser`) on this Mac and belongs to no workspace
  ([security and permissions](../browser/security-and-permissions.md)).

## File tree

Workspace-level, stored in `.pomade/workspace.json`, shared with the workspace. Two lists.

**Ignored items** — the list — names the file tree hides (`.git`, `node_modules`,
`.DS_Store` out of the box). Each entry has a × (`Stop ignoring <name>`); an input
(`folder or file name`, Enter or `Add`) appends one; `Reset to default` (the same `NameListEditor` as the Local history lists) restores the three defaults;
an empty list reads "Nothing is ignored — everything shows in the tree." The same ⋯ menu's `Show ignored items` / `Hide ignored items`
shows the ignored items dimmed without editing this list. The list controls only what the *tree displays*;
the watchers and the terminal name index keep their own broader hardcoded ignore sets
([scale and reliability](./scale-and-reliability.md)). Stored as `fileTree.ignore`.

**Unwatched folders** (`data-testid="unwatched-settings"`; a `NameListEditor` with a `Choose…` folder
picker) — workspace-relative folders the watcher and indexes skip, stored as `fileTree.unwatched`. For a
folder full of constantly changing files (logs, exports, caches). The tree still shows the folder and reads
it again when it is expanded; changes inside it are not followed, and no git state, app watch or local
history hears its writes. Each row has a × (`Watch <folder> again`); a typed or picked folder is
normalized by `normalizeUnwatchedFolder` (`src/shared/skipped-paths.ts`: workspace-relative, `/`-separated;
absolute paths, the workspace root and `..` are refused); an entry whose folder no longer exists is
dimmed ("Not in the workspace any more"). An empty list reads "No folders — Pomade watches the whole
workspace." The tree marks an unwatched folder with a "Not watched — changes inside show when you expand
the folder again" mark. The list is live: `config-store` hands it to `skipped-paths.ts`
(`setUnwatchedFolders`) on activation and every save; the watcher, the name index and the index walks
test each path against it (`isSkippedRel`, by workspace-relative path, never by name), and the name index
reconciles a folder entering or leaving the list. The stores of local history are skipped the same way.

## Local history

`LocalHistorySection` (`data-testid="settings-local-history"`): a hint, two `NameListEditor`s, then
`LocalHistoryLimits`.

A hint states the rule: a version for each change to a project text file or picture, for 7 days; open documents,
the user's saves in Pomade and files in the first list keep every change; any other file that changes
more than 12 times within an hour gets none until it has been quiet for an hour; files in the second
list never get versions. The 12-per-hour limit is not a setting
([local history](../git/local-history.md) "Which changes keep a version").

- **Always keep every change for** — extensions whose files get a version for every change. Default
  `.md`, `.txt`. (`localHistoryAlways`; `DEFAULT_LOCAL_HISTORY_ALWAYS`)
- **Never keep versions of** — extensions of streaming files, which get none. Default `.log`, `.jsonl`,
  `.ndjson`. (`localHistoryNever`; `DEFAULT_LOCAL_HISTORY_NEVER`)

Each list is the file tree's ignore editor: a row per entry with a × (`Stop keeping every change for
<ext>`, `Keep versions of <ext> again`), an input (`extension, e.g. .md`; Enter or `Add`) and `Reset to
default`. A typed entry is normalized by `normalizeExtension` (`src/shared/local-history.ts`): trimmed,
lower-cased, a leading dot added (`md` → `.md`); a name with a `/`, whitespace or nothing after the dot
stays in the input and is not added; a duplicate adds nothing. An empty list reads "No extensions — only
open documents and saves keep every change." / "No extensions — every text file can get versions." Main
hears every save of the app settings (`onAppSettingsChanged` in `config-store.ts`), so an edit applies
at once, without a restart.

Below the lists (`LocalHistoryLimits.tsx`):

- **Space for local versions** (`setting-lh-cap`) — a select of `64 MB`, `128 MB`, `256 MB` (default),
  `512 MB`, `1 GB`, `2 GB` (`LOCAL_HISTORY_CAP_CHOICES_MB`; `localHistoryCapMb`). The hint "When local
  versions take more, the oldest go first." shows the texts' current size (`Now: …`, `lh-usage`). An SVG
  counts here, with the texts.
  Lowering the cap below what is kept asks first — "Lower the space to …?" with the size that will be
  deleted, button `Lower and delete`; the oldest versions go until the rest fit.
- **Space for local versions of pictures** (`setting-lh-pictures-cap`; `localHistoryPicturesCapMb`, default `256 MB`, the same
  choices) — the same for the versions of pictures that are no text, which have a store of their own, so
  reaching one cap removes only that kind. The hint "Counted apart from the other versions. A picture over 32 MB
  gets no versions." shows their size (`Now: …`, `lh-pictures-usage`). Lowering asks first — "Lower the space for
  pictures to …?". `LocalHistoryLimits.tsx` holds both rows (`CAP_ROWS`) and reads each kind's size from
  `localHistory.used()`; the stores are described in [local history](../git/local-history.md#pictures).
- **Delete versions now** — **Group** (`lh-purge-group`: `Local versions`, texts and pictures together, or `Discarded`; Discarded is
  unsaved text closed and changes discarded in the Git panel, with the copies of pictures, other binary files and large
  files), **Older than** (`lh-purge-age`), a live
  preview (`lh-purge-preview`: count and size, or `Nothing to delete`) for this workspace, and `Delete…`
  (`lh-purge`, disabled when nothing matches), which confirms ("Delete local versions?" / "Delete discarded
  versions?") before deleting. Local versions are deleted by `purge` in both stores, discarded drafts and copies by
  `purgeDrafts` in `recovery-store.ts` (copies: `purgeCopies` in `discarded-copies.ts`). A failure toasts "Could not delete the versions: …".

## Settings stored without a Settings row

These live in the same settings files (view state in `state/view.json`) but are changed by direct manipulation:

| Field | Changed by |
|---|---|
| `editorHeaderShowPath` | clicking the editor header's name field (one global for every doc and pane) |
| `sharedSidePanel` | choosing a panel while every project shows the same one ([side panels](./side-panels.md)) |
| `layout` (`projectsPanelWidth`, `fileTreeWidth`, `projectsPanelCollapsed`, `fileTreeCollapsed`) | dragging the dividers, Cmd+B, Cmd+Shift+B |
| `showGitStatus` | the file tree's ⋯ menu (File tree options), `Show git status` / `Hide git status` |
| `mutedNoticeSources` | the bell-slash on a notice toast, `Unmute` in the Notices panel ([notices](./notices.md)) |
| `docHistoryFolded` | folding a group in Document history ([document history](../git/document-history.md)) |
| `compareChangesOnly` | the **Changes only** checkbox in a comparison tab's header — one choice for every comparison tab, off by default ([comparison tab](../git/comparison-tab.md) "Changes only") |

## How it is built

- **UI state vs data.** `settings-store.ts` holds only `open`, `sectionId` and `itemId`, which the shell passes to the
  section (`SettingsSectionProps`) and a click in the menu clears; `openSettings` with an
  unknown or omitted id falls back to the first registered section. Setting values live in
  `app-settings-store.ts`, hydrated once at launch from `app.getSettings`.
- **Persistence.** Every plain-value setter is `persistSetting(patch)`: optimistic `set`, then
  `app.setSettings(patch)` and a merge of the returned full settings. Main deep-merges the nested `layout`
  object over its defaults (`mergeAppSettings`), so a partial patch never drops sibling fields and an
  older settings file picks up new defaults. Layout width setters update state live (no IPC); the caller
  persists once at drag end (`persistLayout`); collapse toggles persist immediately.
- **Font catalog.** `font-catalog.ts` is the single id → CSS-stack mapping and the curated option lists;
  persisted values are font ids, so a catalog change never strands a stored value as a raw stack.

## Boundaries worth knowing

- **The storage split is the map:** app-level settings are in `.pomade/settings.json` and `.pomade/state/view.json`;
  File tree and the hidden group rows are workspace config (`workspace.json`, shared); whether an app is enabled
  (`<userData>/app-disabled.json`), browser data and Agents' pages are this Mac's. Per-project state (tabs,
  properties-panel state, the project's side panel, mounts) is not a setting and never appears here.
- Apps are installed, linked and removed with the `pomade` command, not in Settings; apps have no settings pages
  of their own inside Settings.
- The theme does not follow the Mac's appearance, and no language setting exists.
- The toast that names a project switch Pomade makes for you has no setting and no section of its own: it is
  always on ([groups and projects](../projects/groups-and-projects.md) "Following the active project").
  Settings has no "Experimental" section; a settings file that still carries a key for it loads, the key
  ignored and left out at the next write (`readAppSettings` in `app-settings-files.ts`; `app-settings-files.unit.test.ts`).
- Standalone settings modals do not exist; new settings register in `SETTINGS_SECTIONS`.

- `Esc` closes only the topmost modal or menu: a confirm or a menu opened over Settings closes alone, Settings stays
  (`components/escape-stack.ts`).

Tickets: E-055, E-066, T-267, T-274, T-313, T-315, T-234, T-311, T-380, T-428, T-429, T-430, T-432, T-433, T-437, T-438.
