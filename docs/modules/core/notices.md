---
doc: docs/modules/core/notices.md
audience: engineers, product
holds: notices (notice toasts and what a click does, the project a notice belongs to — a command's included — keys, replacing and withdrawing a notice, the Notices panel, muting, coalescing, the closed-Pomade queue) and the unread dots, counters and badges on strip icons and project rows; how it is built
kind: reference
---

# Notices — unread and badges

**Module:** `core` · **UI:** notice toasts (the shared toast host), the Notices side panel ·
**Code:** `src/renderer/modules/notices/` (`notice-model.ts`, `NoticeToasts.tsx`, `NoticesPanel.tsx`,
`notice-actions.ts`, `source-name.ts`), `src/renderer/stores/notices-store.ts`,
`src/renderer/stores/marks-store.ts`, `src/renderer/modules/git/repo-holders.ts`, `src/renderer/modules/side-panels/builtin-panels.tsx`,
`src/renderer/modules/apps/delegated-calls.ts`, `src/renderer/modules/apps/socket-bridge.ts`, `src/main/host-api.ts` (`notices.post`, `notices.withdraw`),
`src/main/host-socket.ts`,
`src/main/notice-queue.ts`, `src/main/notice-queue-core.ts` · **unit:** `notice-model.unit.test.ts`,
`marks-store.unit.test.ts`, `repo-holders.unit.test.ts`, `notice-queue-core.unit.test.ts` · **e2e:** `app-notices.spec.ts`, `notice-queue.spec.ts`, `notice-keys.spec.ts`, `notice-posting-project.spec.ts`, `notice-command-project.spec.ts`, `notice-project-label.spec.ts`, `notice-long-title.spec.ts`, `no-project-workspace.spec.ts`, `git-failure-marks.spec.ts`, `attached-terminals.spec.ts` (the `openAttached` action), `browser-downloads.spec.ts` (the Reveal in Finder notice) ·
**Contract:** [HOST-API](../../HOST-API.md) §4 `notices` · internal surface:
[contracts/events-and-notices](../../contracts/events-and-notices.md)

## Notices

A notice is a short message from Pomade or an app — a title, an optional body and what clicking it
does. It pops up as a notice toast in the bottom-right corner, in the same stack and with the same look as
Pomade's other toasts: the source (an app's name, "Pomade" for Pomade's own, else the id) and, muted beside it, the project the notice
belongs to ("Hello · Beta"; always, so which project a notice belongs to is never a surprise), the title in bold (a long one wraps to two lines, then an ellipsis), up to two lines of body, and
a × to dismiss it (beside the bell-slash that mutes its source; both are full-size icon buttons). It
leaves after six seconds, but not while the pointer rests on it.

Clicking a notice toast dismisses it and, when the notice is the project in front's own and has an
action, runs the action; clicking a notice's row in the Notices panel always runs it. The actions:

- **Open the app's tab** at a route — exactly what the app's own `tabs.openApp` (without a `key`)
  does: the strip icon's tab for that route, else the app's plain tab (always the plain tab when the user set
  the app's icon to open a tab, [side panels](./side-panels.md) "Where an icon shows and what it opens"),
  navigated to the route when the tab's recorded route differs. It never reaches a keyed tab.
- **Open a page of the app** (`openPage`) — a tab, keyed or not, or a screen of the posting app, opened as the app's own
  `tabs.openApp` or `screen.open` would. It is checked against the app's manifest at the click; a page that cannot
  open says why in a toast. A tab without a project opens in the project the notice was posted from.
- **Open a file** in an editor tab, **a terminal** in a folder (optionally running a command), or
  **an app's attached terminal** (`openAttached`: a session reference and an optional title — exactly
  `tabs.openAttached`, [attached terminals](../terminal/attached-terminals.md)) — only for an app that
  may open tabs (`tabs.open`); main refuses a notice whose action needs a capability the app lacks
  (`capability-denied`). The attached tab opens in front and nothing else changes — the posting app's
  own tab stays as it is.
- **Reveal in Finder** — only a notice Pomade itself posts carries it (a browser download's notice,
  [downloads](../browser/downloads-and-saving.md)); an app's or command's never does. It shows the file in Finder
  (`app.showItemInFolder`), and the toast and the panel row print the words **Reveal in Finder**
  (`noticeActionLabel`; the other actions open a tab and print none). It opens nothing in a project, so
  a toast click runs it from any project (`toastRunsAction`), and the notice keeps the project it was posted from
  (`RevealNoticeAction` in `src/shared/types.ts`, outside the Host API).
- **Nothing** — a notice can be just news.

**A click on a notice toast never leaves the project in front** (`toastRunsAction`). The toast runs
the notice's action only when the notice belongs to the project in front and has an action (Reveal in Finder runs from any project). Any other
click — a notice with no action, one that belongs to another project, the Workspace project's included —
shows the Notices panel in the project in front (the side panel expanded, Notices selected; showing it
reads every notice) and selects or scrolls to no row. While all projects share one side panel, Notices is
then the panel of every project. A click on the notice's row in the panel runs the action in the notice's own project,
switching to it.

A notice belongs to the project it was posted from: an app that names a project gets that one; otherwise
it is the project of the app tab that posted it, or the project in front when a panel or an overlay
posted it. A backend is in no project, so its notice — sent while Pomade runs or queued while it was
closed — belongs to the Workspace project: it reads "Runner · Workspace", and its row switches to the
Workspace project ([PLATFORM](../../PLATFORM.md) rule 9). A notice's row switches back to its project
whichever one is in front by then. A notice whose project has since been removed shows no project name. When the click cannot run — the project or the app is gone, or the app's page is
asked of a disabled app — an error toast says so.

### Keys: replacing and withdrawing

A notice posted with a `key` (1–200 characters, compared as given) is the one its source names by it:
the source's own name for the notice. A notice is found by `source` and `key` together
(`noticeWithKey`), so two sources' same key are two notices; an app's frames, its backend and its
commands share one source, hence one set of keys, and no call names another source, so a source never
replaces or withdraws another's notice.

- **Posting a key again** never adds a second notice. With the same title, body and action
  (`repeatsNotice`, the kit's `sameNoticeContent`; an action that names no project is compared as
  opening in the notice's own project) the notice stays untouched: its place, its read state, no
  toast. With other content it is news: the notice keeps its `id`, moves last in the list, is unread
  and shows a toast; a toast that already stood for it counts it once. A notice the user deleted is not
  listed, so its key posted again is a new notice.
- **`notices.withdraw { key }`** takes the source's notice back (`withdrawn`): its row, its place in
  every toast and its unread count go, muted or not. A toast that shows it goes back to the newest of
  its burst still listed, with its timer restarted, and leaves when none is left; a toast that only
  counts it counts one less ("4 more" → "3 more"). An unknown key is no error. A key that is not a string of
  1–200 characters is `invalid-params`, in `notices.post` too. It needs no capability, like posting.
- **Where it works.** A frame, a backend and a command call both methods; a platform command names
  its source as in `notices.post` (`platformSource` in `host-socket.ts`). With Pomade closed,
  `pomade-kit/node`'s `withdrawNotice` queues the withdrawal (below).
- **Order.** A call about a key (post with a key, withdraw) from a frame or the socket runs through
  `afterQueuedNotices` (`notices-store.ts`): it drains the closed-Pomade queue first and acts after
  what came out, so a notice queued earlier is neither brought back after its withdrawal nor replaces a
  later post. A post without a key shows at once.
- **Over a restart.** Notices live for one run. An app with notices still open posts them again with
  their keys on `pomade.ready`; each shows once, also when one waited in the queue. `pomade.ready` is
  sticky, so a backend that reconnects to the same run posts again too: that changes nothing, except
  that a notice the user deleted comes back ([HOST-API](../../HOST-API.md) §4 `notices`).

### A command's notice

A command run in a terminal tab of a project — a terminal or an agent tab — posts that project's notice;
anything else a command runs in (Terminal.app, an app's attached terminal, a keeper) posts a Workspace
notice, even when its folder sits inside a project. The command names its tab in its socket `hello`
(`client.tabId`, `client.projectId`, from `POMADE_TAB_ID` and `POMADE_PROJECT_ID`, which only Pomade's
pty sets) and in the file it queues (`tabId`, `projectId`). Main reads both off the raw message with
the kit's `commandTabOf` because the kit's parser keeps only the identity; a missing
or malformed `tabId` means no origin, a malformed `projectId` is dropped, a backend's origin is never
kept. `host-socket.ts` hands the origin to the renderer with the `notices.post` call, and
`notices-store.ts` resolves it with `commandProject` (`notice-model.ts`):

1. the tab is held by some project's tabs → that project when the tab is a terminal or agent tab (a tab
   dragged to another project belongs to the new one), else the Workspace project;
2. the tab is not held (closed, or its project's tabs not loaded yet) → `origin.projectId` while that
   project exists, else the Workspace project.

A queued notice that carries a tab waits for the workspace's projects to load before it shows (the queue
is drained at launch); a batch keeps its order, and notices with no tab show at once. A tab a command
opens (`tabs.openTerminal` …) still goes to the Workspace project.

### Pomade's own notices

Main posts a few notices of its own, with source `pomade` and no command origin, so they belong to the
Workspace project. The Mac's terminal warning is one: when more than 350 of the Mac's terminals (PTYs)
are in use, one notice names the count, the pool and the top two holders; it repeats only after the count
has dropped below 300 ([performance-log](./performance-log.md) "What it does"). A crossing with no window
open is not spent; the next minute tries again.

## No storms, and muting

A burst from one source never stacks up: while a source's notice toast is on screen, each new notice from
it takes that notice toast over — it shows the newest, restarts its timer and counts the rest, "5 more
from Runner". Clicking that line opens the Notices panel in the project in front, where each notice is listed on its
own and each row names its project; Pomade never switches project for it. Different sources keep
separate notice toasts. The toast keeps the ids of the notices it stands for (`earlier`, oldest first), so
a withdrawn or deleted one leaves the count.

The bell-slash on a notice toast mutes its source: its notices no longer pop up, but they are still listed
in the panel and still counted on the Notices icon — in grey while every unread notice is from a
muted source. With unread notices from both muted and unmuted sources, the badge counts them all in
its normal colour: the number is always "unread notices", the colour says whether any of them is
from a source you listen to. Unmuting a source turns its notices' count back to the normal colour. The panel's "Muted" section, under the
list, has an Unmute for each muted source. Mutes are kept across restarts in the workspace's `.pomade/settings.json` (`mutedNoticeSources`), shared by the
dev and the stable Pomade opened on it.

## The Notices panel

Every notice of this run stays in the **Notices** side panel (the bell in the icon strip, after
Files and Git), newest first (the 200 newest are kept), with its source, the project it belongs to (muted, "Hello · Beta") and how long ago it came, then the title (up to two lines, then an ellipsis) and up to three lines of body. Clicking a row runs the
notice's action again, in the notice's own project. Looking at the panel reads them all. The list starts empty at each launch.

Deleting: a row shows a × in place of its time while the pointer is on it — it deletes that notice.
Cmd-click selects or unselects a row, Shift-click selects the rows from the last one clicked to this
one (Cmd+Shift-click adds them) — selecting never runs a notice. A bar above the list counts the
selection, with a Delete button; Delete or Backspace does the same, Escape drops the selection. The
trash icon in the header deletes all. Deleting a notice whose notice toast is still up takes the toast too.

## Marks and badges

Counts and unread dots on strip icons and Projects panel rows come from one place. A **mark** is a
count, optionally urgent (red) or waiting (amber), that one **source** puts on one **target**; a target shows all its
sources added up, red if any of them is urgent, else amber if any is waiting.

- **Strip icons.** An app's `strip.setBadge` marks its own icon; unread notices mark the Notices
  icon (grey when they are all from muted sources). A failed git operation, or a failed scheduled
  `pomade-git` run, marks that repo's row in the Git panel until the repo is opened, and the Git icon
  shows the marks of the repos the active project holds — so the failure mark is per project: a
  project shows it when its Git panel lists the repo (the Workspace project lists every repo), and
  another project's icon stays clean. The badge is the same chip on every
  icon (accent, red when urgent, amber and hollow when waiting, grey when quiet, `99+` at most), and the icon's name read aloud includes the count.
  Counts change live: each new mark redraws the badge at once.
- **Project rows.** A project row (and its launcher on the collapsed rail) counts its tabs that
  carry the red unread dot — a terminal or agent that finished or asked something, a tab marked unread, an app's tab
  the app marked; a crewmate's tab and an app's quiet tab are left out; any
  mark set on that row adds to it, and so do the marks of the repos the project holds (the repos its Git
  panel lists), so a failed git run shows on the project to open. The count is derived live from the tabs,
  the marks, the git snapshot and the projects (`repo-holders.ts`), and falls as the dotted tabs are read
  and the repos opened.

## Notices while Pomade is closed

A backend or a command — Runner's keeper overnight, `pomade-git` after a failed scheduled push —
posts with `pomade-kit/node`'s `postNotice`, whether Pomade is running or not. The notice is a small
file in Pomade's user data (`notices/queue/`); Pomade shows every waiting notice at its next launch,
oldest first, each keeping the time it was posted, and while it runs shows a new one within moments
(the queue folder is watched, drains debounced 100 ms, and is read again every 2 s while watched, since macOS can lose a watch event). Each file is removed once shown; a
file that is neither a valid notice nor a valid withdrawal is renamed `.invalid` and never shown.
`withdrawNotice` writes a withdrawal (`{ withdraw: key, source, postedAt }`) into the same folder; the
files are applied in name order, which is posting order, so a notice posted and then withdrawn before
Pomade opens is never shown, one withdrawn and then posted is
(`parseQueueFile` tells the two apart; `drainQueueDir` returns both, `serveQueued` in `notices-store.ts` applies them in turn). A dev Pomade and the stable
one have separate queues, like everything else in their user data. A command's queued notice carries its tab like a live one (see "A command's notice"). A notice
queued while Pomade was closed, from a tab since dragged to another project, belongs to the project the
tab was opened in when that project's tabs are not loaded yet at launch. Pomade posts no macOS system
notifications — Runner shows its own when the user is away.

Tickets: T-286, T-313, T-332, T-337, T-356, T-373, T-383, pomade-agents:T-068, pomade-agents:T-076.
