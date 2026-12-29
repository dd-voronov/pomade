---
doc: docs/contracts/events-and-notices.md
audience: engineers
holds: the event bus (platform and app events, agentTab.exited, the renderer's platform events) and notices (notices.post, notices.withdraw, the notices store, marks and badges, the closed-Pomade queue, mute and coalescing), with the events and notices IPC namespaces
kind: reference
---

# Event bus and notices

App-facing contract: `docs/HOST-API.md` §1 `events`, §4 `events`, §4 `notices`. The protocol, the
name rules, the payload checks and the bus core (`EventBus`: members, subscriptions, delivery that
skips the publishing connection, the sticky event, `events.subscribersChanged` to the publisher on a
0↔1 flip) come from `pomade-kit/protocol`. The manifest's `events` lists are the gate
(`METHOD_CAPABILITY['events.*'] = null`).

## The bus (`main/event-bus.ts`)

- One `EventBus` for the app. `openBusConnection(conn: { appId, deliver(name, payload) },
  subscriptions?)` is the seam for every transport: each frame session and each socket session
  opens one (a frame with `project.changed` and `theme.changed` subscribed) and closes it with the
  session.
- `callEvents(member, manifest.events, method, params, deliverAfter)` serves `events.publish` /
  `subscribe` / `unsubscribe` / `hasSubscribers` for any connection; a sticky event is delivered
  after the call's answer (`setImmediate`). Payloads: JSON ≤ 64 KiB. A subscribed platform event
  this Pomade does not have rides in `manifest.events.unknown` (the kit's manifest check moves it
  out of `subscribe`; the install summary warns): `subscribe` on it is accepted and the bus holds a
  subscription nothing ever publishes to.
- `publishPlatformEvent(name, payload)` — `pomade.ready` is sticky (cleared on workspace teardown);
  everything else plain. `publishPlatformEventTo(appId, name, payload)` — one app's subscribers only.
- Frame delivery: `apps:event` (`AppBusEvent { frameId, name, payload }`) to the frame's
  webContents (a destroyed window is skipped). `project.changed` reaches a frame only when it
  differs from the project the session last saw (seeded from `AppFrameRequest.project`).
- Test hook: `POMADE_TEST_EVENT_LOG` ([test-hooks](./test-hooks.md)).

## `events` IPC

```ts
events.platform(name: string, payload: unknown, to?: string): Promise<void>
```

A platform event the renderer owns, for main's bus; a name that is not a platform event is ignored.
`to` = one app id (only its subscribers get it). `pomade.ready`'s payload is main's own,
`{ startId: pomadeStartId() }` (`config-store.ts`); the renderer reports it with `{}`.

## Who publishes what

- **Renderer** (`modules/apps/platform-events.ts`, `startPlatformEvents()` mounted once): per
  workspace load a new baseline. `project.created` / `project.renamed { project, previous }` (name
  or root change) / `project.removed` (with the ref as it was, first); `project.changed` on every
  change of the active `ProjectRef`; `project.opened` on a scope's first activation once ready;
  `pomade.ready` once the Workspace project and every project are hydrated, then `project.opened` for
  the active scope; `project.updated` — `{ changes: ['group' | 'agents'] }` and, separately, `{ changes: ['icon'] }` to everyone,
  `{ changes: ['settings'] }` only to the app whose `appSettings` entry changed; `icon` compares the
  icon's source (`project-icons.ts#iconKey`: emoji or library id, else picture path), and each
  payload's `project.icon` is made (`loadIcon`) before it goes, the updates queued in order.
  `workspaceRow.changed { hidden }` when `appPlacement[appId].workspaceRow` changes after the settings are
  loaded, only to that app.
  `agentTab.changed` (`modules/agents/agent-tabs.ts`) for every change of the agent-tab set, a
  session, title, state, project or `seen` (in an event of its own); a session change carries `session: { cause, previousSessionId }`
  ([ipc-terminal](./ipc-terminal.md) "Agent tabs on the Host API").
  `agentTab.promptDropped { tabId, projectId, agentId }` (`modules/agents/background-start.ts`
  `tellPromptDropped`) to the tab's `startedByApp` only, when a background launch's prompt is dropped
  as `late`.
- **Main** — `agentTab.exited { tabId, projectId, agentId, sessionId, reason }`, once per agent
  run and only for a term with a known tab (`pty.setTab`): the agent hands the shell back → `exit`
  for status 0, 130 or unknown, else `crash` (the shim prints `pomade:status;$?` first in precmd);
  the pty exits with the agent running → `crash`; `kill` of a live term → `tab-closed` (before the
  kill); `killAll` (quit, workspace switch) → `quit`. `sessionId` = the session the term owns, else
  null. `theme.changed` from `main/theme.ts`, on every change of the theme. `attachedTab.action` to the owning app only
  ([ipc-terminal](./ipc-terminal.md)).
- `stores/pty-tab-refs.ts#startPtyTabRefs` reports each term's tab when it appears and when it moves
  project — never on close (the reaper's kill still needs the tab).

## `notices.post`, `notices.withdraw`

Main runs the kit's `checkNotice` (title one line ≤ 200; body ≤ 2000; action paths by the
workspace-path rule) and the action's capability (`tabs.open` for `openFile` / `openTerminal` /
`openAttached`, none for `openApp` and `openPage`), then delegates `{ method: 'notices.post', params, appId }`. The renderer posts it to
the notices store with `source = appId` and a posting project: a tab frame's own project, the
active project for a panel or overlay, the Workspace project for a socket client or the queue —
except a command's notice that carries its `origin` (`CommandTab { tabId, projectId? }` of `pomade-kit/protocol`, main
adds it to the delegated `notices.post` when the command's `hello` named its tab), whose posting
project is `commandProject(origin, tabsByProject, projects)` (`notice-model.ts`): the project holding
that tab when it is a terminal or agent tab, the Workspace project for any other tab, else
`origin.projectId` while it exists, else the Workspace project.
`withPostingProject` fills an absent `action.projectId` (an `openPage` tab's `page.tab.projectId`; a screen has none), so every stored notice carries a project.

`notices.withdraw` (`checkWithdrawNotice`: `{ key }`, 1–200 characters) is delegated as
`{ method, params, appId }`; `appId` is the session's app, or the `source` a platform command names. A
post with a `key` and a withdrawal run through `afterQueuedNotices(act)` (`notices-store.ts`): it drains
the queue (`notices.attach`) and acts after what came out, so a call never overtakes an earlier file. A
post without a key is shown at once.

## Notices store (`stores/notices-store.ts`, runtime only)

```ts
interface Notice { id; source; title; body?; action?: NoticeAction | RevealNoticeAction; key?; projectId; postedAt; read }
interface NoticeToast { id; source; noticeId; earlier: string[]; seq: number }   // earlier: the burst's other notices, "N more"
// actions: post(NoticeInput) → Notice · withdraw(source, key) · dismissToast · markRead · markAllRead · remove(ids) · clear · mute(source)
```

- `NOTICES_MAX` 200 (oldest dropped), `NOTICE_TOAST_MS` 6000 (never leaves while hovered).
- `runNoticeAction(notice)` serves the action as the Host API call it names (`tabs.openFile`,
  `tabs.openTerminal`, `tabs.openAttached`, `tabs.openApp` with `appId = notice.source`); `openPage` is
  `delegated-calls.ts#openAppPage(notice.source, page, project)`, checked against the app's manifest then. A failure is
  an error toast. `RevealNoticeAction { kind: 'revealInFinder'; path }` (`shared/types.ts`) is Pomade's
  own: only a notice main posts itself carries one (a download's), through `DrainedNotice`; the kit's
  `checkNotice` and `parseQueuedNotice` drop it from an app's or a command's notice. It runs
  `app.showItemInFolder(path)` and has no project; `noticeActionLabel` gives the toast and the panel row
  its words, "Reveal in Finder".
- **Mute and coalescing.** `AppSettings.mutedNoticeSources`: a muted source gets no notice toast and its
  unread notices count only as a quiet mark; while a source's notice toast is up, a new notice from it takes
  the notice toast over (the one it showed joins `earlier`, timer restarted). Pure model in `modules/notices/notice-model.ts`.
- **Keys.** A notice is found by `source` and `key` together (`noticeWithKey`). `post` with a listed key:
  the same content (`repeatsNotice`, the kit's `sameNoticeContent`) returns the listed notice untouched;
  other content takes its `id` over as a new notice — last in the list, unread, a toast that counts it
  once. `withdraw` (`withdrawn`) drops it from the list and from every toast: from `earlier`, or, when the
  toast shows it, the toast goes back to the newest of `earlier` still listed (timer restarted), else goes.
  The user's own deleting (`remove`, `clear`) takes a toast that shows the notice with it.
- **A toast click** (`NoticeToasts.tsx`) runs the action only when `toastRunsAction(notice,
  activeProjectId)` — the notice has one and belongs to the active project (a `revealInFinder` action
  runs from any project); otherwise it selects the
  Notices panel in the active project. "N more" always selects the Notices panel there. Every click
  dismisses the toast; a Notices panel row click runs `openNotice` (switching to the notice's project).

## Marks and badges (`stores/marks-store.ts`, runtime only)

```ts
interface Mark { count: number; urgent: boolean; waiting?: boolean; quiet?: boolean }
// marks: target → source → Mark;  setMark(target, source, mark | null) (count ≤ 0 removes) · clearSource(source)
```

- Targets: `strip:<stripKey>` (`files`, `git`, `notices`, `app:<appId>/<iconId>`),
  `row:project:<id>`, `row:repo:<root>`, `row:group-app:<groupId>/<appId>` (an app's group row, T-405),
  `row:workspace-app:<appId>` (an app's row under Workspace, T-449).
- Sources: `app:<appId>` (`strip.setBadge`; `groupRow.setCount` and `workspaceRow.setCount` on the app's own rows), `notices` / `notices-muted` (unread notices of unmuted /
  muted sources on `strip:notices`), `git:<root>` (a failed git operation), `git-run:<root>` (an
  unseen failed `pomade-git` run) — the last two on `row:repo:<root>` only.
- `combinedMark`: counts summed, urgent if any, else waiting (amber, hollow) if any, quiet only if all.
- Repo rows roll up to the projects that hold the repo (`modules/git/repo-holders.ts`
  `projectsHoldingRepos`: the repos a project's Git panel lists, `reposInScope`; the Workspace project
  holds every repo; one repo may be held by several projects). Derived on every change of the marks,
  the git snapshot and the projects — never stored.
- The Git icon (`useStripMark('git')`) = marks on `strip:git` plus the `row:repo:<root>` marks of the
  repos the active project holds. Every other strip icon is its own target, project-agnostic.
- A project row's count (`useProjectRowCounts`) = the sum of its dotted (`attention`) tabs, the marks
  on `row:project:<id>` and the `row:repo:<root>` marks of the repos it holds — never one replacing
  another.
- A group row's count is its own mark (`projects-panel/group-rows.ts`); a folded top-level group shows
  the sum of the marks of the rows it does not show (hidden rows' among them) apart from the sum of its
  subtree's project rows.
- The count of an app's row under Workspace is its own mark (`projects-panel/workspace-rows.ts`); the
  Workspace row's own count never includes it.

## The closed-Pomade queue

```ts
notices.attach(): Promise<DrainedQueueItem[]>   // start serving: what was queued so far, drained, in posting order
notices.onQueued(cb: (items: DrainedQueueItem[]) => void): () => void   // EV 'notices:queued', later drains
type QueuedNotice = NoticeParams & { source: string; postedAt: number }
type DrainedNotice = QueuedNotice & { origin?: CommandTab }   // the file's `tabId` / `projectId`
type DrainedQueueItem = DrainedNotice | QueuedWithdrawal      // { withdraw: key; source; postedAt }
```

- Folder `<userData>/notices/queue/`. Posters (`pomade-kit/node` `postNotice` / `withdrawNotice` / `queueNotice`) write a
  dot-file and rename it to `<zero-padded epoch ms><nonce>.json`, so name order is posting order
  (the nonce starts with the poster's own count, which orders files of one millisecond).
  `postNotice` delivers over the socket while Pomade runs and queues otherwise
  (`{ delivered: 'pomade' | 'queue', path }`).
- Main `notice-queue.ts`: `attach` creates and watches the folder, drains debounced 100 ms and
  serialized, and re-reads it every 2 s while watched — on macOS a watch added or closed anywhere in
  Pomade rebuilds the process's one FSEvents stream and loses the events in between: a valid file (`parseQueueFile`: a withdrawal when it has `withdraw`, else a notice) is read and deleted, an invalid one renamed `<name>.invalid`.
- Main reads `tabId` / `projectId` off the file itself with the kit's `commandTabOf` (the
  kit's `parseQueuedNotice` keeps only the notice) into `origin`.
- The renderer (`startNoticeQueue()`) posts each with its `source` and `postedAt`, project =
  `commandProject(origin, …)` — the Workspace project without an origin. A batch carrying an origin
  waits for the workspace store to hydrate (the launch drain runs before the projects are loaded);
  batches show in drain order. A queued `openApp` targets the source app.
- Main posts Pomade's own notices on the same channel, `source: 'pomade'` (shown as "Pomade") and no
  origin, so they belong to the Workspace project: the warning that the Mac's terminals (PTYs) run
  low ([perf-log](./perf-log.md) "The Mac's PTYs"), and the end of a download from a page
  ([ipc-app](./ipc-app.md) "Browser" ▸ Downloads).

Tickets: E-031, E-032, E-028, T-151, T-332, T-337, T-342, T-373, T-383.
