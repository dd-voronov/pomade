---
doc: docs/user-guide/settings.md
audience: users
holds: every setting in Pomade's Settings window — what it does and where it is kept — settings changed outside it, and notices (notice toasts, which project a notice belongs to, the bell, muting)
kind: reference
---

# Settings and notices

## Opening Settings

Open **Settings** with **Cmd+,** (File ▸ `Settings…`) or the **Settings** button at the bottom of the
Projects panel. The menu on the left lists the sections — **General**, **Appearance**, **Apps**, **Quick actions**, **Editor**, **Terminal**,
**Browser**, **File tree**, **Local history** and **Agents’ pages**. The window keeps one size on all of them; the
menu stays in place while a long section scrolls. Esc or **×** closes it. Changes apply at once; there is no
Save button.

To jump straight to the File tree section, open the file tree's **File tree options** (⋯) menu and choose
`Ignored items…`.

## Where settings are kept

| Section | Kept | Meaning |
|---|---|---|
| General, Quick actions, Editor, Terminal, Browser, Local history | in the workspace, in `.pomade/` | applies to all projects of this workspace |
| Appearance | on this Mac, for this workspace | not shared through git |
| Apps | each app's settings in the workspace, in `.pomade/`; its **Enabled** switch on this Mac | the switch applies to every workspace on this Mac |
| File tree | in the workspace, in `.pomade/workspace.json` | shared with the workspace (and git, if you commit `.pomade/`) |
| Agents’ pages | on this Mac, outside the workspace | applies to every workspace on this Mac |

Three things are not workspace settings: browser data stays on this Mac, **Commands in other terminals**
edits your `~/.zprofile`, and which groups hide an app's **Group Leader** row is saved with your groups
(`.pomade/workspace.json`).

## General

### Moving around

**Side panel when switching projects** — `Each project keeps its own` (default) or `Same panel in all projects`.

- *Each project keeps its own*: a project shows the panel you last chose in it.
- *Same panel in all projects*: the panel stays as you move between projects, and choosing another one anywhere
  changes it everywhere. It starts with the panel you see when you turn it on. Each project's own choice is kept
  and comes back when you turn this off. The shared panel is remembered on this Mac only.

**After closing a tab, show** — `Previous tab in the project` (default) or `Where I was before it opened`.
The second is for a tab that an app, a link or a notice opened while you were in another project or on an app's
screen (such as Crew's Group Leader): closing it takes you back there. Once you pick a project or a screen
yourself, it closes like any other tab. Closing several tabs at once (`Close others`, `Close all docs` and the
like) and closing a tab that is not in front never move you. These places are forgotten when you quit.

**Single click opens a preview tab** — on by default. A single click on a file in the file tree, or on a row
in the Git panel, opens it in one shared **preview tab** (its title in *italics*). The next single click
replaces it. The tab becomes a normal tab as soon as you use it — click into it, edit it, or switch to
another tab. In the Git panel, right-click a row ▸ `Open in a new tab` to open one that stays. Off: every
click opens its own tab.

**Group Leader line always visible** — off by default. On, collapsing a group in the Projects panel hides its
projects and sub-groups but keeps its **Group Leader** row in place, unless you hid the row in that group.

### Startup

**Confirm workspace on startup** — off by default. On, every launch shows "Continue in this workspace?"
with the workspace path and the buttons `Continue` and `Change workspace…`. Off, Pomade opens the last
workspace silently.

### Workspace

**Current workspace** — the folder Pomade is working in, with the **Change workspace…** button. Changing
the workspace closes every terminal and agent session; see [getting-started.md](./getting-started.md).

## Appearance

**Theme** — a card for each of 14 themes, seven light and seven dark, with a small drawing of Pomade in it. Click a card and
all of Pomade changes at once: its windows, editor and terminals. Nothing restarts, and what you have open stays as it was.
The theme in use says `On`. Pomade starts in Diamond light.

Apps take the theme's colours too. An app that does not know them yet turns light or dark, or stays as it is. For Claude Code in
a terminal, see [terminals-and-agents.md](./terminals-and-agents.md#let-claude-code-follow-the-theme).

### Adjust

**Adjust…** sets the background of each theme: what is drawn behind the title bar, the Projects panel, the icon strip, the
side panel and the tab strip. Documents, tables and terminals always stay solid. Every theme has its own background, the light and
the dark one of a pair too.

The table has a row for each theme. Click a row, or change something in it, and the large drawing above shows that theme.
**Use this theme** switches Pomade to it; `On now` says that it is the theme in use, and then its changes show in all of Pomade at once.

| Setting | What it does |
|---|---|
| **Background** | `Gradient`, `Texture` and `See-through` switch on and off separately, in any combination. `See-through` lets the desktop show through, blurred. `Colours` switches all three off |
| **Strength** | `Subtle` or `Stronger`, for the gradient and the texture. Blocked while both are off |
| **Reset** | brings back the theme's own background; **Reset all** does it for every theme. Shown only when something was changed |

**‹ Theme** goes back to the cards.

### Rotate

**Rotate…** lets themes take turns by themselves. It is off until you press **Apply**.

- **How often** — `Every day`, `Every week`, `Every 2 weeks` (the default) or `Every month`.
- **Order** — `As listed` (default) or `Random`.
- **Which themes** — click a card to take a theme in or leave it out, or press **All**, **Light**, **Dark** or **None**. At least two
  must take part.

The line above the cards says which theme comes next and when. The next theme comes on its day, when you start Pomade or come back to its window. Picking a theme yourself starts a new turn with it. While themes take turns the button
names the period (`Rotate: every 2 weeks`); open it and press **Remove** to stop. The theme in use then stays.

## Apps

One line for every installed app: icon, name, version and an **Enabled** switch. Click a line to see the app's
settings; click again to fold it. An app that cannot run says why under its name and does not unfold; a
disabled one is dimmed. Changes apply at once.

| Setting | What it does |
|---|---|
| **Icon in the strip** | `Shown` (default) or `Hidden`, for all of the app's icons |
| **Except in** | groups and projects where the icon is the opposite of that |
| **Icon opens** | `Side panel`, `Tab` or `Side panel + tab` — only what the app can do is offered. `Set by the app` means its icons do different things and you have chosen nothing |
| **Tab** | for an icon that opens a tab: `Main tab` or another view the app offers. Shown only when the app offers any |
| **Show in the + menu** | whether the tab strip's **+** menu lists the app, in the whole workspace |
| **Group Leader** (or the app's own name for its row) | **Except in**: the top-level groups that hide the app's row ([projects.md](./projects.md) "Group Leader rows") |

**Exceptions.** **Add exception…** asks for a place in two steps: first **Workspace**, a group or **No group**;
then **Whole group** or one of its projects. Places that are already covered are ticked. Each exception shows as
a chip; **×** removes it. A group's exception covers every project in the group and in its sub-groups, including
projects you add or move there later; there is no exception inside an exception. A project's exception covers
that project alone. The Workspace project and projects in no group can only be named one by one. In any place
with no exception of its own or of a group around it, **Shown** / **Hidden** applies. Switching between `Shown`
and `Hidden` removes the exceptions. With the keyboard: arrows move, **→** opens a group, **←** goes back, **Esc**
closes the list.

Hiding an icon does not switch the app off, and the switch does: see [apps.md](./apps.md) "Choose where an app
shows" and "Turn an app off".

## Quick actions

Your own buttons below the line in the icon strip. Each does one thing in the project you are in.

**Add quick action…** lists what a button can do:

| Action | What you set |
|---|---|
| **New terminal** | nothing |
| **Run a command** | the command |
| **Start an agent** | the agent |
| **Open a file** | the file, from the project's folder: `docs/plan.md` |
| **Open a web page** | the address; `https://` is added when you leave it out (`http://` for a local server such as `localhost:3000`) |
| **Open an app page** | the app and one of its pages |
| an app's own action, under the app's name | nothing, or the one thing the action asks for, such as the job to run |

Click an action to see its settings; click again to fold it.

- **What an app's action asks for** is a list from the app itself. While the app cannot give it, a line under the menu says
  why, and your choice stays; the list appears as soon as the app answers.
- **Name** follows what you set until you type your own. Empty the field to get the suggested name back.
- **Icon** — **Change…** offers icons and emoji; **Clear icon** goes back to the action's own.
- **Shown** — `Everywhere`, with **Except in** for places to leave out, or `Only in chosen places`, with **Shown in**.
  Places are added and removed as the exceptions under [Apps](#apps). Switching between the two removes the places.
- **Remove quick action** removes it at once.

Drag an action by the dots at its left to change the order, or select the dots with the keyboard and press **↑** or
**↓**. Text is saved when you press Enter or leave the field; Esc brings back what was saved.

Red words in a line say why the action does not work: something is not set yet (`Choose a page`), or its app is
disabled or no longer installed, no longer offers the action, or no longer has what you chose. It stays in the list, and you can still change or remove it.

## Editor

**New markdown opens as** — `Rich` (default) or `Raw`. How a markdown file looks when you first open
it. In `Raw` you see and edit the markdown source; in `Rich` you edit the formatted text, in the view
"Editing markdown" picks (Live or Rendered). A file the formatted editor cannot parse still opens raw. You can also switch an open
document from the editor's ⋯ menu.

**Editing markdown** — `Keep formatting` (default) or `Adjust formatting`. Decides which formatted editor
you get.

- *Keep formatting* uses **Live** view: the file changes only where you type, so the rest of the file is
  never rewritten.
- *Adjust formatting* uses **Rendered** view: when you save an edited document, Pomade rewrites its body in
  its own standard style.

Documents you already have open keep their current view; the choice applies when a document is opened or
its view is toggled.

**Editor font (raw)** — the font of the raw markdown editor. Choose from `SF Mono (default)`, `PT Mono`,
`Monaco`, `JetBrains Mono (bundled)`, `IBM Plex Mono (bundled)`, `System UI (sans-serif)`,
`Serif (Georgia)` or `Sans (Helvetica Neue)`. Code blocks, inline code, tables and the frontmatter at the top
of a file always stay monospaced, so a proportional font reads like prose while code stays aligned. Open
raw editors change at once. The bundled fonts need no installation.

**Replace -- with — while typing** — on by default. Typing `--` followed by a space, Tab or Enter turns it
into an em-dash (—) in markdown documents. It never changes anything inside code blocks, inline code or
frontmatter. Turn it off to keep `--` as typed.

**Save files added to documents** — where Pomade saves a picture or file you paste or drop into a markdown document: next
to the document (default), in an `assets` folder next to it, or in one folder you choose. See
[Pictures and files in a document](./editor.md#pictures-and-files-in-a-document).

## Terminal

**Terminal font** — the font of terminals and agent panes, chosen from the monospaced fonts above
(a terminal needs a monospaced font). Running terminals change at once.

**Copy on select** — on by default. When you finish selecting text in a terminal with the mouse, it is
copied to the clipboard and a short confirmation flashes. Cmd+C and the terminal's right-click `Copy`
work either way.

**Commands in other terminals** — Pomade's own terminals can always run the commands your apps provide
(for example `pomade-git`). To use them in terminals Pomade did not start (Terminal.app, iTerm), Pomade
adds one marked line to your `~/.zprofile`. The row shows whether it is on —
`On — ~/.zprofile puts … on PATH.` or `Off — ~/.zprofile has no Pomade line.` — and the button reads
`Add line` or `Remove line`. Removing takes out only that line and leaves the rest of the file as it was.
Pomade never edits the file without you pressing this button. The row is not shown when commands are
unavailable.

## Browser

**Web links open in** — `Pomade` (default) or `Default browser`. Where a web link opens when you Cmd+click it in a
terminal or in a document, or click it in a commit message or on a branch's pull-request link: in a new
browser tab in the current project, or in your Mac's default browser. **Cmd+Shift+click** opens the link in
the other one. See the [browser guide](./browser.md).

**Clear browser data…** — signs you out of every website in Pomade's browser and deletes cookies, the data
sites keep, visited pages and site permissions, in all projects. It asks first (`Clear browser data?` ▸
`Clear data`), cannot be undone, leaves open tabs open and ends with the message `Browser data cleared`.
The browser bar's ⋯ menu has the same item.

## File tree

**Ignored items** — names the file tree hides. The list starts with `.git`, `node_modules`
and `.DS_Store`.

- **×** next to a name (`Stop ignoring <name>`) removes it from the list.
- Type a folder or file name in the box and press Enter or **Add** to ignore another.
- **Reset to default** restores the three defaults.

**Unwatched folders** — folders Pomade does not follow for changes: one full of files that keep changing
(logs, exports, caches). The file tree still shows the folder and reads it again when you expand it; changes
inside it do not appear until then, and they get no local versions. An unwatched folder carries a small
"Not watched" mark in the tree.

- **×** next to a folder (`Watch <folder> again`) puts it back.
- Type a folder path inside the workspace (for example `logs`) and press Enter or **Add**, or press
  **Choose…** and pick the folder. Absolute paths and the workspace folder itself are not accepted.
- A listed folder that no longer exists is dimmed.

To look at the ignored items without changing the list, open **File tree options** (⋯) ▸ `Show ignored items`;
they appear dimmed. This list only decides what the tree shows. Pomade's file watching and the search
behind terminal file links skip some extra folders (build output, caches) on their own, whatever this list
says.

## Local history

Pomade keeps a version of a project text file or picture each time it changes, for 7 days
([git.md](./git.md#local-versions)). A picture's versions are kept the same way, apart from the texts'. Open documents and your own saves always keep every change. Two lists of
file extensions adjust the rest:

- **Always keep every change for** — files with these extensions keep a version for every change, however often
  they change. Starts with `.md` and `.txt`.
- **Never keep versions of** — files with these extensions get no versions. Starts with `.log`, `.jsonl` and
  `.ndjson`.

Any other file keeps getting versions until it changes more than 12 times within an hour; it then gets none until
it has been quiet for an hour. That limit is not a setting.

Both lists work like **Ignored items**: **×** next to an extension (`Stop keeping every change for .md`, `Keep
versions of .log again`) removes it; type an extension (`.md` or `md`) and press Enter or **Add**; **Reset to
default** restores the list's defaults. Changes apply at once.

**Space for local versions** — how much room versions of texts may take: 64 MB, 128 MB, 256 MB (the default), 512 MB,
1 GB or 2 GB. Under the menu, `Now:` shows what they take. When they take more, the oldest go first. Picking
a smaller size than what is kept asks first, showing how much will be deleted; `Lower and delete` confirms. An SVG
counts here, because it is text.

**Space for local versions of pictures** — the same for pictures (PNG, JPEG and the others that are no text), counted
apart: pictures never push out texts, and texts never push out pictures. A picture over 32 MB gets no versions. 256 MB is
the default, and the choices and the asking are as above.

**Delete versions now** — frees space by hand. Pick a **Group** — `Local versions` (files as they changed, texts and pictures) or
`Discarded` (unsaved text you closed, changes you discarded in the Git panel, including the copies of pictures, other binary files and large files) — and **Older than** an age (`Any age`, or 1 to 6 days). The
line below says how many versions and how much space that frees, for this workspace, or `Nothing to delete`.
`Delete…` asks to confirm; deleted versions cannot be brought back.

## Agents’ pages

For the pages apps open for their agents ([apps.md](./apps.md) "Watch an agent's page").

**Private addresses** — an agent opens public websites and servers it started on this Mac. Add an address of your own
network to let agents open it too. A name that starts with a dot, such as `.home.example`, stands for every name that ends with it.

**Kept sign-ins** — websites whose sign-in you chose to keep, each with `Ask me each time` or `Use it without asking`.
**Remove** takes one away at once; **Remove all** asks first.

## Settings changed outside the Settings window

| What | How |
|---|---|
| Show the file name or the full path in a document's header | click the name in the editor header (applies to every document) |
| Which panel all projects show (**Same panel in all projects**) | click a panel's icon in the icon strip |
| Which groups hide an app's Group Leader row | the group's ⋮ menu (`Hide group leader` / `Show group leader`) |
| Whether an app's line shows under Workspace | right-click the Workspace row (`Hide First Mate completely` / `Show First Mate`) |
| Whether the lines under Workspace are folded | click the Workspace icon |
| Column widths, and hiding the Projects panel or side panel | drag the dividers; Cmd+B (Projects panel); Cmd+Shift+B (side panel) |
| Git marks in the file tree | File tree options (⋯) ▸ `Hide git status` / `Show git status` |
| Which notice sources are muted | the bell-slash on a notice; `Unmute` in the Notices panel |
| Which Document history groups are folded | click the group's header in Document history |
| Show only the changed lines in a comparison tab (**Changes only**) | the **Changes only** checkbox in the comparison tab's header (one choice for every comparison tab, kept across restarts; off by default) |

## Notices

A **notice** is a short message from Pomade or from one of your apps — "Backup finished", "A scheduled push
failed". It carries a title, an optional line or two of detail, and often a click action.

### Notice toasts

A notice pops up as a **notice toast** in the bottom-right corner. It shows the **source** (the app's name,
or "Pomade") and the **project** it belongs to ("Runner · Workspace"), the **title**, and up to two lines of
detail. It disappears after six seconds, but not while the pointer is on it. Two buttons sit on the notice toast:

- the bell-slash **mutes this source** (see below);
- **×** dismisses the notice toast. The notice is still kept in the Notices panel.

**Click the notice toast** to do what the notice offers — open an app's page, open a file, or open a terminal in a
folder. Clicking a toast never takes you out of the project you are in. If the notice belongs to that
project, its action runs there. For any other notice — one that belongs to another project, the Workspace
project's, or one that is just news with nothing to open — the toast closes and the **Notices** panel opens in
your project, where the notice is listed; click its row there to run the action, which switches to the notice's
project. If the project or app is gone, an error message says so.

When one source sends several notices in a row, you still get a single notice toast: it shows the newest and adds
**"N more from <source>"**. Click that line to open the Notices panel in your project, where every notice is listed on its
own.

An app can take back a notice it no longer needs — an answered question, a finished job. The notice leaves the
Notices panel, its notice toast and the bell's count by itself; when a notice toast shows a notice that is taken back, it
goes back to the newest of the others it stands for, or closes when none is left. An app can also update a notice
it posted: the updated notice is unread again, at the top of the panel, with a new notice toast. The same notice
sent again unchanged does nothing — it keeps its place and stays read. A notice you deleted yourself comes
back if the app sends it again.

### The Notices panel and the bell

The bell icon on the icon strip (after Files and Git) opens the **Notices** panel. It lists every
notice since Pomade started, newest first (the latest 200), each with its source, project, how long ago it
arrived, the title and some detail. The number on the bell counts **unread** notices; opening the panel
marks them all read. The list starts empty at every launch, except for notices that arrived while Pomade
was closed (below).

- **Click a row** to run its action, or run it again. The action runs in the notice's own project, which
  Pomade switches to.
- **Delete one:** hover the row and click **×** (it replaces the time).
- **Delete several:** Cmd-click rows to pick them one by one, Shift-click to pick a range (Cmd+Shift-click
  adds a range). A bar above the list counts the selection and has a **Delete** button; Delete or
  Backspace does the same, Esc clears the selection. Selecting never runs a notice.
- **Delete all:** the trash icon in the panel header (`Clear all notices`).

### Muting a source

Click the bell-slash on a notice toast to **mute that source**. Its notices no longer pop up, but they still
arrive in the Notices panel and still count on the bell — shown in grey while every unread notice is from a
muted source, and in the normal colour as soon as one comes from a source you listen to. At the bottom of
the panel, a **Muted** list shows every muted source with an **Unmute** button. Mutes are remembered
between launches.

### Notices while Pomade is closed

Apps' background services and Pomade's own commands can post notices even when Pomade is not running —
for example a nightly job, or a scheduled `pomade-git` push that failed. Pomade shows each one when it
next starts, oldest first, with the time it was posted. A notice from an app's background service belongs to
the **Workspace project**: it reads "<app> · Workspace", and its row in the Notices panel switches to it.

Pomade does not send macOS system notifications.

### Which project a notice belongs to

A notice names its project next to its source ("Runner · Workspace"). A notice an app posts from its tab or
panel belongs to the project that tab or panel is in. A command you run in a project's **terminal tab** (or
an agent tab) — for example `pomade-git` — posts the notice of the project that holds the tab at that moment, even if you dragged
the tab there from another project. A command run anywhere else — Terminal.app, an app's attached terminal, a
background service — posts a Workspace notice, even from a folder inside a project. A notice a command queued
while Pomade was closed keeps the project of the terminal tab it ran in.

### Other badges

Numbers on strip icons and project rows are separate from notices: a red number on **Git** means a git
operation failed in a repository of the project in front (it clears when you open that repo); a number on a
project row counts its unread tabs plus the failed repositories it holds. An app can put a number on its own icon.
