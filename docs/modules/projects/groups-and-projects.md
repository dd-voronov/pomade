---
doc: docs/modules/projects/groups-and-projects.md
audience: engineers, product
holds: the Projects panel — the Workspace row, nested groups, Ungrouped, create/edit/delete, highlight and colors, reorder and drop targets, collapsing groups and the rail, counters; how it is built
kind: reference
---

# Groups & projects — the Projects panel

**Module:** `projects` · **UI:** the Projects panel (`Projects`) · **Code:**
`src/renderer/modules/projects-panel/` (`ProjectsPanel.tsx` orchestrator, `GroupSection.tsx`, `ProjectRow.tsx`,
`UngroupedSection.tsx`, `ProjectsPanelRail.tsx`, `useProjectsPanelDnd.ts`, `drop-resolver.ts`, `reorder.ts`, `GroupModal.tsx`,
`ProjectModal.tsx`, `WorkspaceIconModal.tsx`, `projects-panel-parts.tsx`, `GroupRows.tsx` + `group-rows.ts` — apps' group rows, `WorkspaceRow.tsx` + `workspace-rows.ts` — the Workspace row and apps' rows in it), `src/renderer/stores/{workspace-store,workspace-ui-store,new-project-store,marks-store}.ts`
· **e2e:** `projects-panel-tree.spec.ts`, `projects-panel-nesting.spec.ts`, `projects-panel-actions.spec.ts`,
`projects-panel-highlight.spec.ts`, `projects-panel-reveal.spec.ts`, `projects-panel-row-colors.spec.ts`, `projects-panel-footer-pinned.spec.ts`, `projects-panel-drop-snap.spec.ts`,
`group-attention-aggregate.spec.ts`, `project-creation.spec.ts`, `project-teardown.spec.ts`,
`project-visible-agents.spec.ts`, `start-project-from-folder.spec.ts`, `git-ops-new-project.spec.ts`,
`tab-drag-to-projects-panel.spec.ts`, `app-group-row.spec.ts`, `app-workspace-row.spec.ts`

## What it does

The Projects panel organizes the workspace into **projects** (each a folder in the workspace, with its own
tabs, file tree and visible agents) held in a **tree of groups** up to 4 levels deep. Clicking a
project makes it the active project; the whole middle and right area (tree, tabs, panes) flips to
it with nothing torn down (see [pane host](../tabs/pane-host.md)).

Top to bottom: the header (`Projects`, **Collapse Projects panel** `«`, **New group** `⊞`, **New project**
`+`), the pinned **Workspace** row, the top-level groups interleaved with **Ungrouped** at its stored
position, a drop zone filling the remaining space, and the footer (**Settings**, tooltip
`Settings (Cmd+,)`, and the app version). Only the project list scrolls.

## Data model

Groups and projects are stored in `.pomade/workspace.json` (`groups`, `projects`, `ungroupedOrder`,
`identity`); `workspace-store` persists on every mutation. A `Group` carries `name`, `description`,
`icon` / `image`, `parentId`, `order`, `highlighted`, `color`, `hiddenAppRows` (the apps whose group row the
user hid in it). A `Project` carries `name`, `groupId`,
`rootPath` (workspace-relative; `''` = the workspace root), `area`, `description`, `icon` /
`image`, `visibleAgents` (`['*']` = all, `[]` = none), `order`, `highlighted`, `color`. `order`
is scoped to a sibling list; every drag renumbers the affected lists densely, so repeated drags never
drift. The group tree is normalized on load (`normalizeGroupTree`): a dangling parent, a cycle or a
chain deeper than 4 is repaired non-destructively and written back.

Machine-local Projects panel state lives apart, in `.pomade/state/workspace-ui.json` (gitignored):
`collapsedGroups`, `lastActiveProjectId`, `workspaceRowFolded`, and app overlay positions.

## The Workspace project

The first row is always **Workspace**: a built-in project rooted at the workspace root, not stored in
`workspace.json`. It is pinned, cannot be deleted, renamed, moved or grouped (only its icon is editable), and is how you reach
files that belong to no project. A click anywhere on the row opens it (the name is the button for the
keyboard); the row is a valid target for a dragged tab.

Beside the icon (48 px, default 💠) stand up to three lines, tight as one block:

1. the name;
2. the git badge — uncommitted files and commits to push over every repository, only while either is not 0;
3. the row of each app that declares one (Host API `workspaceRow` — Crew's First Mate), in the apps' order: a
   14 px icon and the title in accent text (`--badge-fg`), its number (the app's `workspaceRow.setCount`) in a
   small red counter right after the title. A click opens the app's screen without a key; while that
   screen is in front the line is raised with a 1.5px inset accent border and the Workspace row is not active.

The unread counter of Workspace's tabs stays at the right edge, centered on however many lines there are. The
row is at least 56px high, so the second line moves nothing below it.

**The icon** is a button of its own (`Fold` / `Unfold`): it folds the lines under the name away and brings them back
(`workspaceRowFolded`, per workspace on this machine). With nothing to fold it opens Workspace. Folded, a 9px red dot on
the icon says that an app's line there has a number, and its accessible name says which. While the screen of a
line that is folded away or hidden is in front, the row itself looks active.

**Right-click** on the row: `Change icon` (the `Workspace icon` dialog, [icons](./icons.md)), then for each app's
line `Hide <title> completely` / `Show <title>`, the title as the app wrote it. Hidden is a part of the app's placement
(`appPlacement[<appId>].workspaceRow`), and the app hears it (`workspaceRow.changed`); a hidden line's number shows
nowhere, not as the dot either. Workspace itself cannot be hidden.

## The Ungrouped pseudo-group

Projects without a group live under **Ungrouped**. It takes part in top-level ordering (drag the
header; its position is `ungroupedOrder`) but cannot be nested, renamed or deleted, and it is not
drawn while empty. A project can still be un-grouped while the section is hidden: dropping it on the
zone below everything moves it out of its group.

## Groups

A group's header shows its icon, name (tooltip: its description) and, on hover, a `+` button
(`Add to group`) and a kebab `⋮` (`More actions`).

- **Collapse.** A plain click anywhere on the header folds or unfolds the group; hovering the icon
  cross-fades it to a rotating chevron (the same toggle). A collapsed group hides its projects and
  sub-groups and shows the summed unread count of every project in its subtree (see Unread
  counters). Sub-groups keep their own collapse state, restored when the parent unfolds. The set of
  collapsed groups is persisted per workspace (`workspace-ui.json`) and shared with the rail. An
  expanded group with no projects and no sub-groups shows `No projects`, which accepts a dropped
  project.
- **`+` menu**: `New project` (the New project dialog with this group preselected) and
  `New sub-group` (hidden at depth 4).
- **Kebab menu**: `Move up`, `Move down` (among siblings; disabled at the ends), `Edit`, `Highlight` /
  `Remove highlight`, on a top-level group `Hide <row>` / `Show <row>` for each app's group row (below),
  `Change color ▸` (`None`, `Red`, `Amber`, `Green`, `Teal`, `Blue`, `Purple`),
  `Delete`.
- **Dialogs**: `New group` / `New sub-group` / `Edit group` with Name, Description, Icon; the
  buttons are `Create group` / `Save`.
- **Delete** asks `Delete group?`: its projects move to Ungrouped and its sub-groups move up one
  level; nothing on disk changes.

## Apps' group rows

An app that declares a group row (Host API `groupRow` — Crew's Group Leader) gets a row **first in every
top-level group**, above its projects and sub-groups; sub-groups, Ungrouped and the Workspace get none,
and groups added, moved, renamed or removed show it or drop it at once. The row is the app's icon and
title in bold accent text (`--badge-fg`), its number (the app's `groupRow.setCount`) in the red counter,
and a 1px `--border-strong` line under the rows, 5px above the projects. The rows start 2px below a
colored header and 8px over the lower edge of a header without a color. A click opens the app's screen
keyed by the group's id; while that screen is in front the row is raised (`--panel-raised`, `--shadow-1`)
with a 2px inset accent border, and no project row is active. The group's kebab hides or shows each app's
row in that group (`Hide group leader` / `Show group leader`, kept in `hiddenAppRows`): hiding takes away
exactly the space the rows take, and nothing else in the panel moves or changes. Settings ▸ Apps edits the
same field, listing the top-level groups that hide the app's row ([settings](../core/settings.md) "Apps"), so
both show a change at once. A disabled app has no row and no menu item; `hiddenAppRows` keeps its entries. Several apps'
rows stand in the apps' order. The numbers are marks from the app (`row:group-app:<groupId>/<appId>`),
cleared when the app reloads and when a group stops being top-level.

When the app itself opens the group's screen (`screen.open` with the group's id as its key), the group unfolds and its
row comes into view (`revealGroupRow`), unless the row is hidden there.

Folding a group hides its group rows with its projects. With **Group Leader line always visible** on
(Settings ▸ General ▸ Moving around; `groupRowsAlwaysVisible`, off by default) they stay under the folded
header, except those hidden for the group. A project dropped on them goes to the end of that group.

A **folded** top-level group with group rows shows two numbers: the numbers of the rows not on screen —
hidden rows' among them — in the red bubble, and the rest of its unread count (below) as a small `+N` (10px, semibold,
`--text-muted`) at the bubble's upper right corner, its top 6px above the bubble's. With no row number
the rest alone is a grey pill (`--active-bg`); with neither, nothing. Without an app that declares a
group row a folded group shows its unread count as below.

## Projects

A project row shows its icon (16 px), name, optional **area** label, the git badge and the unread
counter; a click activates it. The kebab (`More actions`): `Move up`, `Move down`, `Edit`,
`Highlight` / `Remove highlight`, `Change color ▸`, `Delete`.

**New project** (header `+`, a group's `+` ▸ `New project`, or the tree's **Start new project from
here**) opens `New project`. The **Project source** is an explicit choice:

- **From existing folder** — `Root folder`, a workspace-relative folder (path picker or typed); `.` is the
  workspace folder itself, stored as `''`. Such a project holds every file of the workspace and stays an
  ordinary project beside the Workspace project. A
  folder that does not exist yet is created on Create.
- **New from template** — `Template folder` (a workspace folder to copy), `Parent folder` (default
  `Projects` when it exists); the copy `<parent>/<name>` becomes the root. Create is refused with
  `Target already exists: …` when the target exists.

**Track with git** (both sources): a template copy or a folder that does not exist yet starts as a
repository with a first commit (`Start <name>`) unless unchecked; an existing folder without git is
offered unchecked; a folder that already is a repository shows its remote (or `Local only`); one
inside another repository names it. When the first commit cannot be made (git does not know the
user's name and email), the project is still created and the dialog says what to run — see
[operations and safety rails](../git/operations-and-safety-rails.md).

Further fields: **Name** (required), **Group**, **Area** (free text with suggestions from the other
projects' areas), **Description**, **Icon**, **Visible agents**. Hand-typed roots are normalized
(leading and trailing slashes stripped) so they cannot break the tree. **Edit project** shows the
same fields with an editable `Root folder` instead of the source choice; it never copies or creates
anything. A newly created project becomes the active one. A hosted app adds projects by the same steps
(`projects-panel/new-project.ts`) through the Host API's `project.create`
([workspace data API](../core/workspace-data-api.md)); its project is not made active.

**Visible agents** (`All agents` by default, or a per-agent checklist; unchecking every agent saves
*no agents*, a real choice) decides which agents the project offers: the **+** menu of the tab strip,
the editor's agent actions, and Session history for the project. Hosted apps read and change the
same list through the Host API ([workspace data API](../core/workspace-data-api.md)); the Workspace
project always offers every agent.

**Delete** asks `Delete project?` — the project is removed from the workspace config and **its files
on disk are untouched**. It is also a teardown of the project's app state: every tab of the project
is closed without a save prompt (so its terminals and agents are killed and dirty documents are
not saved), its per-project state file and mounts are removed, and, if it was the active project, the
Workspace project becomes active.

## Highlight and row colors

**Highlight** (kebab) renders a row's name bold in the expanded list. It is an emphasis marker, not a
favorites system: nothing reorders. The menu label always names the action the click performs.

**Change color** gives a row one of 6 hues or `None`. Color interacts with the other states
automatically:

- *Colored, resting* → a soft tint fills the row.
- *Highlighted* → the fill deepens to the medium tone (and the name is bold).
- *Active project* → the fill stays and the row gains a 2 px border two tones darker than the fill.
  Groups are never active, so they show only the fill.
- *Active with no color* → a near-white fill and a neutral gray 2 px border (`--row-active-bg`,
  `--row-active-border`); this is the resting look of the open project, the Workspace row included.

The tone ladder per hue is `--row-tint-<hue>-{soft,medium,strong}` in `tokens.css`. `highlighted` and
`color` live on the project or group in `workspace.json`. The red unread badge keeps its own red
inside any tint. The collapsed rail mirrors this with a full-background chip per launcher and a ring
on the active one.

## Reordering and nesting (drag and drop)

Rows are only drag sources. The scrolling list is the one drop target: on every dragover it measures
its rows and asks the pure resolver (`drop-resolver.ts`) what a release at the pointer's height would
do. Every pixel of the list resolves — a margin, a gap strip, row padding or the list's side padding
goes to the nearest row — and the answer carries both the move and its indicator, so the line drawn
is the drop made. The indicator is one overlay: an insertion line, or a dashed box over the header
that takes the drop (with a bar along its bottom edge for "as the first child"). It clears when the
pointer leaves the panel; releasing applies the same answer through the planners in `reorder.ts`.

- **A project dragged:** a project row splits at its midpoint into before / after it — in any
  group, Ungrouped included; a group header (collapsed or not) takes it in, appended, or as the
  first member when the pointer is in the header's bottom band (30 % of the row, 6–14 px); a group's
  `No projects` takes it into that group; the Ungrouped header and the zone below everything take it
  out of its group (the box shows on the Ungrouped header, or on the zone itself while Ungrouped is
  hidden).
- **A group dragged:** the gap strip opening a section places it before that section, at its level.
  A header whose group may take it as a child splits into before (top band) / into, last (centre) /
  into, first (bottom band). Anywhere else — a header that cannot take it, another group's project
  rows, `No projects`, the Ungrouped section — it goes before or after the innermost section around
  the pointer where it may stand as a sibling, whichever boundary is nearer. "After a section" is
  drawn in the next section's gap when there is one; after the last child of a group, under that
  child at its indent; below everything, last in the top-level order.
- **Ungrouped dragged** moves only in the top-level order: every target resolves to the boundary of
  the top-level section around the pointer.
- **Illegal targets snap.** A nest into itself, a descendant or past depth 4 is never offered: the
  header falls back to the section's boundaries, and a sibling slot that would itself pass depth 4
  climbs to the nearest enclosing section where it fits. Over its own subtree a group snaps to the
  place it already holds — the line shows there and the release leaves it.
- **Auto-scroll:** while a drag is within 40 px of the list's top or bottom edge the list scrolls,
  faster toward the edge, and the indicator follows what is under the pointer.
- The kebab's **Move up** / **Move down** remain as the keyboard path.

## Dropping a tab on a project row = Move

A tab dragged off the tab strip and dropped on a **project row** moves it into that project, for any
tab kind (a terminal or agent keeps its live PTY). It goes through the shared
`tabs-store.moveTabToProject` (see [tab strip](../tabs/tab-strip.md)): the tab lands at the end of
the target's strip, unread so the target's counter rises, the source strip focuses the
moved tab's right neighbour, and a doc the target already shows is not duplicated. Drag is always
Move; the tab menu still offers Copy for docs.

- **Valid targets:** every project row except the active one, plus the Workspace row. Group headers
  are not targets.
- **Affordance:** the hovered valid row shows a solid accent outline; the active project's row never
  lights up. The two gestures are told apart by the `application/x-pomade-tab` drag marker, which
  Projects panel reorder drags do not carry, so a tab drag shows no reorder lines and a reorder drag shows no
  tab outline.

## Collapsed rail

**Cmd+B** (menu item `Toggle Projects Panel`) or `«` collapses the Projects panel to a rail (`ProjectsPanelRail`): the
Workspace project's launcher, then each top-level section's subtree flattened depth-first — a group **marker**
(its icon at its tier size; clicking it expands the Projects panel) followed by its projects' launchers —
with separators between top-level sections. A group whose subtree holds no project is not drawn; a
collapsed group shows only its marker. Per-project unread counters and git dots ride the launchers;
the sum across every project rides the expand button (`Expand Projects panel (Cmd+B)`). Settings stays as
a gear at the bottom.

## Unread counters

A red badge (capped `9+`) on a project row is the live count of that project's **unread tabs** (tabs
carrying the red dot: a terminal or agent whose turn ended or long command finished, or any tab marked
unread; all kinds counted) plus the failures of the repos it holds. It is derived, never stored
(`marks-store.useProjectRowCounts`): the sum of the dotted tabs, the marks on the project row
(`row:project:<id>`) and the marks of the repos the project holds (`row:repo:<root>`: a failed git
operation, an unseen failed `pomade-git` run), none replacing another. A project holds the repos its Git
panel lists; the Workspace row holds every repo, and one repo raises the count of every project that
holds it. Opening a project does not reset the tab part; it ticks down as each unread tab is
activated. Because the unread flag is persisted, counts survive a restart. A collapsed group shows
the sum of its subtree (beside its group rows' numbers when it has any — "Apps' group rows"). Details: [agent providers](../agents/agent-providers.md); the marks:
[events and notices](../../contracts/events-and-notices.md) "Marks and badges".

## Git badge

Before the counter a project row shows `● 5 ↑2` — uncommitted files and unpushed commits over the
project's repositories — and nothing when clean and pushed; the Workspace row sums every repository,
and a rail launcher gets a corner dot with the same lines in its tooltip. Details:
[git in the tree](../git/git-in-the-tree.md).

## Following the active project

When the active project changes by anything but the user's own pick — a notice, an app or an agent opening
something in another project, a symlink into one — the panel reveals the project
(`useRevealActiveProject`): it unfolds the collapsed groups around the row (the change is saved, like a
click on the header), scrolls the row into view inside the list (never the shell around it) and flashes it
with an accent ring twice. The collapsed rail does the same with the launcher. The user's own picks go
through `pickProject` — a row or launcher click, a project created from the panel, the toast's Back — and
only scroll into view; so does the workspace's first active project at startup.

The same switch shows a toast *Switched to B* with **Back to A**; there is no setting for it. A newer switch
replaces it; there is none when A no longer exists.

## Startup and workspace switches

On launch the active project is the one saved in `lastActiveProjectId` (written on every switch);
a removed project falls back to the Workspace project. A workspace switch lands on the Workspace project and reloads that
workspace's collapsed groups.

## Boundaries worth knowing

- Group depth is capped at **4**, matching the four icon tiers (40 / 32 / 24 / 16 px).
- Ordering is per sibling list; the Ungrouped section's position is shared with the top-level
  groups' order space.

- The collapsed rail draws an app's row under Workspace as a launcher of its own below the workspace launcher, with its
  number, whether the row is folded or not; a right-click on either opens the Workspace row's menu. An app's group row
  stands there, under its group's marker, only while its screen is in front; the other groups' numbers show only
  in the expanded panel.

Tickets: E-010, E-015, E-026, T-104, T-140, T-182, T-183, T-186, T-190, T-405, T-439, T-440, T-449.
