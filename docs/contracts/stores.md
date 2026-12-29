---
doc: docs/contracts/stores.md
audience: engineers
holds: the renderer's zustand stores — their state shapes and actions, the shared per-project persistence, and the rules other code relies on (tab placement, close focus and guards, preview tabs, unread dots, cross-project moves, the PTY reaper, revive, workspace switch and project deletion)
kind: reference
---

# Renderer stores (zustand)

Stores live in `src/renderer/stores/` (shared) and `src/renderer/modules/<module>/` (module-owned).
A component derives lists with exported pure helpers plus `useMemo` — a store method returning a
fresh array would loop React. Every persisted mutation goes to main **immediately**; main's
debounced writer is the only coalescing point, so no renderer state is pending at quit.

## Per-project persistence (`stores/project-state-persistence.ts`)

Every store that owns a slice of `.pomade/state/<projectId>.json` builds one
`createProjectStatePersistence({ isHydrated, payload, hydrate, reset })` and self-registers:

| Store | Slice |
|---|---|
| `tabs-store` | `openTabs`, `activeTabId`, `propertiesPanelExpanded`, `reopenStack` |
| `mounts-store` | `mounts`, `collapsedRoots` |
| `app-scope-folders-store` | `{ foldersByProject: Record<Id, AppScopeFolder[]>, hydratedProjects, hydrateProject }` — read-only: hydrated from `state.load`, then set by `EV.appScopeFolders` (newer than a load in flight); never saves. `useProjectScopeFolders` hydrates the project it is asked about |
| `side-panel-store` | `sidePanel` |

- `persist(projectId)` sends the store's partial `state.save` at once (only once hydrated).
- `flush()` awaits the in-flight saves. `flushAllProjectState()` awaits every registered store (the
  quit flush, step 1 of a workspace switch).
- One in-flight `state.load` per project, shared by concurrent `hydrateProject` callers, with a
  generation guard: a load still in flight when the store resets never repopulates it.
- `resetAllProjectStateForWorkspaceSwitch()` resets every registered store in **one atomic `set()`**
  each (all per-project fields plus `hydratedProjects`).

## `workspace-store`

```ts
{ root: string | null; groups: Group[]; projects: Project[]; fileTree: FileTreeSettings
  identity: WorkspaceIdentity | undefined; ungroupedOrder: number | undefined
  activeProjectId: Id; hydrated: boolean
  hydrate(); changeWorkspace()
  addGroup(g); updateGroup(id, patch); deleteGroup(id)
  addProject(p); updateProject(id, patch); deleteProject(id)
  reorder(groups, projects, ungroupedOrder?); setActiveProject(id)
  setWorkspaceIdentity(identity | undefined); updateFileTree(patch)
  allProjects(); projectById(id) }
// pure exports: buildAllProjects(projects), buildProjectsPanelOrderedProjects(groups, projects, ungroupedOrder)
```

- `setActiveProject(id)` first takes an app's screen out of front (`screen-store.leave()`), the same
  project included: a project shown is always in front. Three callers' meanings: the user's own pick goes
  through `pickProject`, a move by a tab through `stores/show-tab.ts` (below), anything else calls it directly.
- Every config mutation persists via `workspace.saveConfig` at once. `hydrate` normalizes the group
  tree and writes a repaired tree back; the boot-time active project is the Workspace project until
  `workspace-ui-store`'s `lastActiveProjectId` restores.
- `deleteGroup` re-parents child groups to the deleted group's parent and moves its projects to
  Ungrouped.
- **`changeWorkspace()`**: `pickRoot` → (a different folder) `flushAllProjectState()` →
  `workspace.change(root)` → `resetAllProjectStateForWorkspaceSwitch()` → load the new config and
  `workspace-ui-store.hydrate()`.
- **`deleteProject(id)`** — the one teardown besides a workspace switch that kills PTYs: (1)
  silent-close every tab through `closeTab` (the reaper kills live terminals; closed tabs land on
  the reopen stack); (2) `tabs-store.dropProject`, `mounts-store.dropProject`,
  `side-panel-store.dropProject`; (3) `state.remove(id)`; (4) drop the project and repoint
  `activeProjectId` to the Workspace project if it was active. Switching projects never touches PTYs.

## `tabs-store`

```ts
{ tabsByProject: Record<Id, Tab[]>; activeTabByProject: Record<Id, Id | undefined>
  previewTabByProject: Record<Id, Id | undefined>            // runtime only
  propertiesPanelExpandedByProject: Record<Id, boolean | undefined>
  reopenStackByProject: Record<Id, ClosedTabEntry[]>
  activationHistoryByProject: Record<Id, Id[]>               // runtime only: MRU stack, cap 50
  hydratedProjects: Record<Id, boolean> }
```

Actions: `hydrateProject`, `openTab(tab, { afterTabId?, preview?, background? })`,
`openDocByPath(projectId, path, { title?, mode?, view?, symlink?, usePreviewMode?, line?, background?, afterTabId?, inPopup? }) → Id` (`inPopup`: the path's tab as it is, else a new popup's own tab, `DocTab.inPopup`, in the background; strip-wide actions — saving, the close-others family, the next active tab — pass over popup's own tabs, and `setActive` puts one in the strip),
`closeTab`, `setActive`, `updateTab`, `setDocMeta`, `markDirty`, `markUnread`, `clearTabAttention`,
`commitPreview`, `replacePreviewTab`, `openAsPreview(tab)`, `closeAllDocs`, `closeSavedDocs`, `reorderTab`,
`retargetPaths(oldPrefix, newPrefix)`, `showInTab(projectId, tabId, shown) → boolean`, `moveTabToProject`, `openDocInProject`,
`restoreClosedTab`, `dropReopenEntry`, `dropProject`, `togglePropertiesPanelExpanded`, the guard
registries and request-close family (below), `flush`; selectors `tabsFor`, `activeTabFor`,
`reopenStackFor`, `propertiesPanelExpandedFor`, `dirtyDocs`.

- **Placement.** `openTab` inserts right of the project's active tab (`afterTabId` overrides; no
  anchor ⇒ append) and activates it, unless `background`. `restoreClosedTab` re-inserts at the
  original index (clamped) — the one exception.
- **`openDocByPath`** is the one "open or jump to a doc tab by path": an open doc tab for the path
  (`isDocTabOf`, never a version tab; the active one first) is activated; else a new tab with `initialDocMode(path)`
  (`view: 'raw' | 'rich'` names the view instead, and also switches the open tab to it),
  `symlink` (resolved with one stat when not given), through the preview slot only when
  `usePreviewMode` and the setting are on; a `line` goes to `jump-store`
  and opens an html file or an SVG in Raw.
- **`showInTab`** makes the tab what its page now shows (`PageShown`): an html file → that file's `DocTab`, the
  web → a `BrowserTab`, id and strip place kept. Leaving a file with unsaved edits (only a page
  that gives itself another path does) keeps them as a `close` draft first and answers `true`. `pageMovesByTab[tabId]` counts these moves, so the Editor of the old file is not
  reused for the new one.
- **`restoredTabs[tabId]`** (runtime only) — the tab came back from saved state: its page waits until the tab is
  first on screen ([renderer](./renderer.md) "Browser page").
- **Close focus.** Closing the **active** tab activates the most recent surviving tab in the MRU
  stack, else its right neighbour (left when it was last). Closing an inactive tab never moves
  focus. `closeAllDocs` / `closeSavedDocs` focus the first survivor at or right of the old slot.
- **Back to where a tab took the user from** (`AppSettings.afterClosingTab: 'origin'`; runtime only).
  `stores/show-tab.ts` is the one way to bring a project in front for a tab: `moveForTab(projectId) → (tabId) => void`,
  `showTab(projectId, tabId)`, `openTabIn(projectId, stayPut, open) → tabId`. A move from another project, or from an
  app's screen, records that `Place { projectId, tabId?, screenId? }` for the tab in `stores/tab-origins.ts`. `closeTab` of the
  tab in front (`tabInFront`) goes back there with no toast (`switchQuietly`; the toast of the way there goes); a place that is gone changes nothing, and a
  project whose tab is gone comes back as it is. `noteOwnMove()` — the user picks a project (`pickProject`, a symlink's project) or a
  group's row — forgets every place. `requestCloseMany` and its family, `closeAllDocs` / `closeSavedDocs`, Stop all terminals,
  Exit all agents, `deleteProject`, and `requestClose` of a tab that is not its project's active one never go back.
- **Reopen stack.** Every close through `closeTab` pushes `{ tab, index }` (cap `REOPEN_STACK_CAP`
  10); `closeAllDocs` / `closeSavedDocs` push their own victims; moves, preview replacement,
  reorders and the hydration prune do not. A reopened tab keeps its original id.
- **Guards** (module-level maps, never reactive state): `registerCloseGuard(tabId, guard)` where
  `guard(done?: (outcome?: 'proceed' | 'cancel') => void)`; `requestClose`,
  `requestCloseMany(projectId, ids, onComplete?)`, `requestCloseOthers`, `requestCloseToRight`,
  `requestCloseAllDocs` route each target through its guard **sequentially**, and a `cancel` aborts
  the rest of the batch. No guard ⇒ close at once. A guard focuses its tab only when it is going to
  prompt. `registerSaveGuard(tabId, () => Promise<'ok' | 'blocked'>)` → `saveAllDirtyDocs()` (quit's
  Save all: non-interactive, `blocked` instead of any dialog). `registerDiscardGuard(tabId,
  (reason: 'quit' | 'close') => Promise<void>)` → `discardAllDirtyDocs()` (keeps each dirty doc as a `quit` draft).
- **Preview tabs** (`AppSettings.previewTabMode`): `openTab(tab, { preview: true })` records the
  project's preview slot; any non-preview open, an edit (`markDirty(true)`), a click into the pane or
  activating another tab commits it (`commitPreview`). `replacePreviewTab` swaps it in place with a
  **fresh** tab id. `openAsPreview(tab)` is the one preview rule every opener (file tree, Git panel) goes
  through: the new tab replaces the current preview tab of any kind; a dirty doc preview is never
  replaced.
- **Unread dot** (`tab.attention`, persisted): set by `markUnread` (any kind, even the active tab)
  and by terminal attention on a tab that is not the active tab of the active project. Cleared on the
  activation **edge** (`setActive` to a different tab) and by `clearTabAttention` (a keystroke or
  paste into the pane, or a dirtying edit). A project's Projects panel counter is the number of its dotted
  tabs, a crewmate's agent tab (`crewmate`) and an app's quiet tab (`quiet`) left out, derived (`tabAttentionCounts`) — no counter state exists.
  An app sets and clears its keyed tab's dot (`tabs.update`), and an app's tab that comes in front loses it, by its project
  or a left screen too (`app-tab-marks.ts`). `stores/tab-in-front.ts`: `tabInFront()`, `isTabInFront(projectId, tabId)`.
- **A turn's end not seen** (`TerminalTab.turnUnseen`, persisted, agent tabs only; apps read it as `seen: false`):
  set by `noteTurnEnd` when a turn ends in a tab that is not in front, or while the window has no focus; never for a
  group's session. Cleared when the tab is in front in the window in focus (`startTurnSeen`,
  `modules/agents/turn-seen.ts`), by `clearTabAttention`, and when the agent hands the shell back. The unread dot
  does not follow it, nor it the dot.
- **A group's session** (T-403): `tabsByProject` (and every per-project map, and the state file) also holds
  keys `__group__<groupId>` (`groupTabsKey`, `@shared/group-sessions`) for the agent sessions an app started
  for a top-level group. Such a key is no project: nothing that works on a project's tabs uses it, `closeTab`
  pushes nothing onto its reopen stack, and `dropProject(key)` is how a deleted group's sessions go.
- **Cross-project.** `moveTabToProject(from, tabId, to)` and `openDocInProject(from, tabId, to)`
  (a copy: new id, clean) both hydrate the target first, then change both projects in **one atomic
  `set()`** (a remove-then-add would let the reaper kill the live PTY). Tab id and `termId` are
  unchanged. The arriving tab goes to the end of the target strip, attention-marked, without stealing
  the target's focus (it becomes active, unmarked, only when the target had none). Docs dedupe by
  path: a clean arrival reuses the target's tab; a dirty arrival replaces a clean copy in its slot;
  two dirty copies are both kept. The source's active tab hands focus to its right neighbour.
- **`retargetPaths(old, new)`** rewrites every affected doc tab in **every** project after an in-app
  move or rename (exact path, or folder prefix): `path` and title change, buffer and dirty state are
  kept, a version tab's snapshot source follows.
- On hydrate, a doc tab with an absolute path that no longer stats is dropped silently.
- `dropProject(id)` clears the project's maps in two steps (tabs and reopen stack while still
  hydrated, then the hydration flag) so the snapshot forgetter fires.

## `terminals-store`

Actions: `newTerminal(project, { afterTabId? })`, `newCommandTerminal(projectId, { cwd, command?, title? })`,
`startAgent(project, agent, resumeSessionId?, { cwd?, mode?, prompt?, background?, place? }) → Id`,
`startAgentWithContext(project, agent, { instruction?, typeText? })`, `relaunch`, `stopAllTerminals`,
`exitAllAgents`, `confirmBulkClose`, `cancelBulkClose`, `reconcile`, `reviveProject`, `reopenClosedTab`, and the event handlers
`handlePtyExit`, `handleAgentExit`, `handleAgentStart`, `handleSessionId`, `handleSessionUnbound`,
`handleSubmit`, `bindSessionManually`, `silenceUnbound`, `handleCwd`, `handleExec`,
`handleAttention`. Pure exports `isRunTerm(termId)` (a term created this run) and `isSessionUnsure(tabId)` (a clear, fork or resume in the tab is not bound yet, or its bind window is open); export
`reviveSessionTab(agentId, sessionId, { mode?, model?, effort? }) → { tabId, projectId } | null` (the one restored tab on the session that waits to come back, brought back with what a resume call names over what it kept; or, when its revive is already under way, that revive awaited).

- **Background start.** `startAgent` with `background` opens the tab through `openTabInBackground` at `place`
  in its row — a number from `takeBackgroundPlace()`, taken where the call arrives, before anything is
  awaited (default: taken as `startAgent` starts) — so a row of background tabs stands in the order the
  starts were made, whatever order their PTYs come back in; it hands the
  prompt to `submitInBackground` (`modules/agents/background-start.ts`): it goes in once the agent's input box is on
  screen (`pty.inputState`, `modules/agents/first-message.ts#awaitAgentInput`; never into its shell, and not
  after 30 s without box or dialog), and prompts in one folder take turns, each until the tab before
  is bound or unbound (10 s at most). A `submit` that answers false typed nothing, and the next turn follows at once.

- **Handing text to a new agent.** `startAgentWithContext` submits `instruction` and types `typeText` without
  submitting it, once the agent's input box takes text (`handOver`, `modules/agents/first-message.ts`). The quote
  goes in as one bracketed paste. When the agent does not show its input box within 30 s, nothing
  is typed into the shell under it and an error toast says so.
- **Bulk close confirm.** `stopAllTerminals(projectId)` / `exitAllAgents(projectId)` first look for
  busy targets: a live plain terminal whose pty reports `busy` (`pty.list()`), a live agent whose
  `agent-live-store` state is `working` or `needs-you`, or whose input box holds unsent text (`pty.agentRest` →
  `draft`: the `/exit` would go in behind it). With none they act at once (kill + close /
  `/exit` + reap after 1.2 s) and toast. With some they only set `bulkClose: { action:
  'stop-terminals' | 'exit-agents', projectId, busyTitles, unsentOnly? }` (rendered by `BulkCloseConfirm` over the
  pane host while its project is active); `confirmBulkClose()` clears it and acts on the project's
  tabs as they are then, `cancelBulkClose()` clears it and closes nothing.
- **PTY reaper** (a `useTabsStore.subscribe`): a PTY is killed exactly when no tab references its
  `termId` any more (tab closed, or `termId` swapped by relaunch or revive). Panes never kill.
- **Store-owned subscriptions**: per `termId` appearing in `tabsByProject`, the store subscribes
  `pty.onAgentExit`, `onAgentStart`, `onSessionId`, `onSessionUnbound`, `onExec`, `onCwd`,
  `onAttention`, and disposes them when the `termId` leaves. Each handler re-resolves the tab's
  current `{ projectId, tabId }` at fire time and owns its guards (kind, status, bind phase).
- **Upgrade / downgrade.** `handleAgentStart` turns a live plain terminal into an agent tab
  (`agentId`, `lastCommand`, `cwdAtLaunch`, `launchedAt`, resume id from `--resume` / `resume`
  args, title unless `renamed`). `handleAgentExit` turns it back into a terminal and clears the agent
  facts (`agentId`, `lastCommand`, `resumeSessionId`, `cwdAtLaunch`, `bindState`, `launchedAt`,
  `appTitled`, `unnamed`, `startedByApp`, `model`, `effort`, `agentMode`, `crewmate`, `turnUnseen`) — `lastExec` stays.
- **Restore.** `reconcile` marks a restored tab whose PTY is gone and whose persisted status is
  `live` as pending revive (runtime-only set; payload untouched); `reviveProject` runs on project
  open ([ipc-terminal](./ipc-terminal.md) §"Revive and scrollback"). Only tabs restored from a
  previous run can show the dead pane; terms created this run are exempt from the liveness check.
- **Snapshot forgetter**: `pty.forgetSnapshot(tabId)` when a terminal/agent tab id leaves the union
  of open tabs and reopen-stack entries **of a still-hydrated project**; a wholesale cache drop
  (workspace switch) forgets nothing.

## Other shared stores

| Store | Shape |
|---|---|
| `mounts-store` | `{ mountsByProject, collapsedByProject, hydratedProjects, hydrateProject, addMount(projectId, path, outside, inScope?) → Id \| null, removeMount, renameMount(projectId, mountId, name \| undefined), setMountInScope(projectId, mountId, inScope), setRootCollapsed(projectId, rootId, collapsed), dropProject }`; pure `validateMountPath(raw, ctx)`. App hydrates every project's mounts at start, with its tabs: in-scope mounts decide the scope marks of every pane |
| `side-panel-store` | `{ selectedByProject, hydratedProjects, hydrateProject, select(projectId, key), dropProject }`; `useChosenPanel(projectId)` is the one reader of the chosen panel. While `sidePanelAcrossProjects` is `same`, `select` sets `sharedSidePanel` (app-settings-store) for every project, `useChosenPanel` returns it, and `selectedByProject` is left as it is |
| `workspace-ui-store` | `{ collapsedGroups, lastActiveProjectId, overlayPositions, keepAllBranches, workspaceRowFolded, hydrated, hydrate() → WorkspaceUiState, isCollapsed, toggleGroupCollapsed, setLastActiveProject, setOverlayPosition(appId, pos), keepAllBranchesIn(repo), setWorkspaceRowFolded(folded) }` — each save a partial patch of the field it owns |
| `app-settings-store` | `AppSettings` + `hydrated`, `hydrate()`, one setter per setting (optimistic, then `app.setSettings`); `setProjectsPanelWidth` / `setFileTreeWidth` are live-only (clamped to `LAYOUT_LIMITS`) until `persistLayout()`; collapse toggles persist at once. Of overlapping saves only the latest one's answer is applied. `setSidePanelAcrossProjects(value, shown)` starts `same` with the panel shown now; `setAppPlacement(appId, placement)` replaces an app's whole entry, `{}` removes it. `setTheme(id)`, a theme picked by hand, starts a new turn (`themeRotation.since`); `readTheme()` takes `theme` and `themeRotation` after main changed them (`app:settings-changed`). Hydrated at start and again after a workspace pick or switch (`WorkspacePicker`, `workspace-store.changeWorkspace`): settings live in the workspace, and one without them gets the defaults |
| `apps-store` | `{ apps: HostedApp[], loaded, hydrate, refresh }`; `applyBadge(badge)` sets strip marks, `appsWithStaleBadges(prev, next)` names apps whose badges go |
| `marks-store` | `marks: target → source → Mark`, `setMark`, `clearSource`; `useStripMark`, `useProjectRowCounts` add the repo rows' roll-up ([events-and-notices](./events-and-notices.md)) |
| `notices-store` | notices and notice toasts ([events-and-notices](./events-and-notices.md)) |
| `agent-live-store` | `{ states: Record<termId, 'working' \| 'needs-you' \| 'idle'>, set }` from `pty.onAgentState` |
| `jump-store` | `{ request: { tabId, target, nonce } \| null, jumpTo(tabId, line), focusTab(tabId, 'start' \| 'focus'), take(tabId) }` — a one-time navigation intent, never a tab field: the editor takes the focus with its caret on a 1-based line, at the document's start (past a frontmatter block), or where it is (`'focus'`) |
| `reveal-store` | `{ request: { path, projectId, expand, nonce } \| null, reveal(path, projectId, opts?: { expand? }) }` — the file tree of the active project performs it in the first root section that shows `path` (the project root, else a mount; a collapsed section opens; a path no root shows is ignored). `path` is a tree path: workspace-relative, or absolute under a mount outside the workspace; `expand` also opens a revealed folder (`files.reveal`) |
| `new-project-store` | `{ request: { rootPath, nonce } \| null, startFromFolder(rootPath) }` |
| `unbound-store` | `{ silenced: Record<tabId, true>, silence, unsilence }` — the ⚠️ mark silenced for one unbound session |
| `pty-tab-refs` | `startPtyTabRefs()` — reports each term's tab to main (`pty.setTab`) |
| `stray-press-guard` | `startStrayPressGuard()` — drops the second press of a double-click that lands on a tab opened by the first press |

## Module stores

| Store | Shape |
|---|---|
| `modules/git/git-state-store` | `{ snapshot: GitSnapshot, index: GitTreeIndex, loaded }`; subscribes `git.onState` on first use, never polls; `loadGitState()` = the first snapshot |
| `modules/git/git-ui-store` | `{ diff: DiffTarget \| null, deleted: string \| null, openDiff, closeDiff, openDeleted, closeDeleted }`; `DiffTarget { path, tabId, title, repo, mode: 'saved-vs-unsaved' \| DiffMode }` |
| `modules/git/panel/git-panel-store` | session-only Git panel view state (drill-down, toggles, History / Not pushed pages keyed by a branch stamp); `revealRepo(projectId, root)` drills `projectId` into the repo — its view, as a click on its row (`git.reveal`) |
| `modules/git/ops/git-ops-store` | `{ running, failures, dialog, composer, draftsNonce }`; `runGitOp`, `runDirect`, `openDialog`; failure marks under `git:<root>` on the repo row; `runGitOp`'s outcome toasts carry the tag `git-op:<root>`, so a repo's newer outcome replaces the older one; after `fetch-main-and-yours`, `fetch-all-branches` or `fetch-branch` it reloads the repo's In progress, and a done `fetch-all-branches` calls `keepAllBranchesIn(repo)` |
| `modules/git/ops/git-runs-store` | `{ runs, jobsEpoch }`; `startGitRuns()`, `seeRuns(root)`; marks under `git-run:<root>` on the repo row |
| `modules/git/branches/branches-store` | In progress per repo; `others[repo]` (the grouped other remote branches expanded, with their query; session only), `setOthers(repo, others)`; `load(repo)`, `backgroundFetch(repo)` (at most every 5 min) |
| `modules/editor/doc-panel-store` | `{ open: Record<tabId, 'history' \| 'comments'>, toggle(tabId, panel), show(tabId, panel), hide(tabId) }` — the one panel beside a document, session-only |
| `modules/comments/review-store` | the open reviews and their deliveries by `subjectKey` ([documents](./documents.md) §"Comments"); `useReview(subject)`, `updateReview(key, step, soon)` is the only way to change one, `flushReviews()` runs in the quit flush; a delivery is never stored |
| `modules/comments/session-sources` | `{ byProject: Record<projectId, { agents, sessions }> }`: what the session picker offers, as last read; `readSessionSources(project)`; session-only |
| `modules/git/compare/version-chip-store` | `{ open: Record<tabId, 'left' \| 'right'>, show(tabId, side), hide(tabId) }` — the comparison tab whose version chip's list is open, session-only; Cmd+Shift+H shows `left` on the active comparison tab |
| `screen-store` | `{ frames: ScreenFrame[], shown: string \| null, open(appId, screen, key?, route?), leave(), close(id) }`; `ScreenFrame { id, appId, screen, key?, route }`, `screenFrameId(appId, screen, key)` = `<appId>/<screen>/<key>` — apps' screens opened this run and the one in front; runtime only ([host-api-frames](./host-api-frames.md) §"Delegated calls") |
| `popups-store` | `{ models: Record<screenId, PopupsModel>, sizes, docs, set, setSize, drop }` — each screen frame's popups (the kit's `PopupsModel`), its size, and the tab behind each file popup; `popupsStateOf`, `onPopupsChanged`, `ownerProjectOf`, `startPopups()` (from `App`); runtime only ([host-api-frames](./host-api-frames.md) §"Delegated calls") |
| `pane-lend-store` | `{ hosts: Record<tabId, HTMLElement>, lend(tabId, el), giveBack(tabId, el) }`, `useLentHost(tabId)` — the popup a tab's pane is shown in, runtime only |
| `modules/apps/app-tab-marks` | `useAppTabStates`: `{ states: Record<tabId, LiveAgentState>, set(tabId, state \| null) }` — what an app said runs in its keyed tab, runtime only; `updateAppTab`, `startAppTabMarks()` (from `App`) |
| `modules/apps/overlay-store` | the one open overlay ([host-api-frames](./host-api-frames.md) §"Overlays") |
| `modules/browser/page-icons-store` | each browser tab's page icon by tab id, as a data URL (`set(tabId, icon)`, null = none), runtime only |
| `modules/browser/page-questions-store` | the questions pages wait on (`questions`, oldest first), as main raises and drops them |
| `modules/side-panels/app-panel-routes` | `{ routes: Record<stripKey, string>, setRoute(key, route) }` — the route `panel.show` gave each app panel, runtime only ([host-api-frames](./host-api-frames.md) §"Delegated calls") |
| `modules/side-panels/run-quick-action` | `useActionsAtWork`: `{ ids: string[] }` — the quick actions whose app was called and has not answered, runtime only |
| `modules/settings/settings-store` | `{ open, sectionId, itemId, openSettings(sectionId?, itemId?), closeSettings, setSection }` — `itemId`: what the section opens unfolded, a quick action's id |
| `modules/terminal/agent-launch` | `{ mapping: { project, agent } \| null }` — an agent picked in the + menu or by a quick action whose command is not found, waiting for the mapping dialog (`AgentMappingHost`, in App) |

Tickets: E-004, E-011, E-016, E-022, E-026, E-029, T-097, T-103, T-107, T-117, T-118, T-149, T-151, T-156, T-157, T-170, T-189, T-224, pomade-agents:T-068.
