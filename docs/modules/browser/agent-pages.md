---
doc: docs/modules/browser/agent-pages.md
audience: engineers
holds: how an app's agents work on web pages — the engine that runs them in hidden windows, the rules above it and the service that owns the pages: what a page can do, its profile and network, what an agent may open and read, who holds a page, how it stays off the screen, where the copied code comes from, what a caller owes it, invariants, tests, known limits
kind: reference
---

# Agent pages — the engine, the rules and the service

**Module:** `browser` · **Code:** `src/main/agent-pages/`: `host/` (the engine), `ported/` (the rules), `service.ts` with `facts.ts` and `store.ts` (the service), `rules.ts` (starts the
rules), `index.ts` (the way in), `api.ts` and `folders.ts` (the Host API), `ipc.ts` and `view-checks.ts` (Pomade's window), `window-mark.ts` (which windows are agents' pages); `src/renderer/modules/agent-pages/` ([the view](./agent-pages-view.md)) ·
**e2e:** `agent-pages-engine.spec.ts`, `agent-pages-rules.spec.ts`, `agent-pages-api.spec.ts`

## What it does

The engine opens a web page in a hidden window that paints, runs and takes input while nobody sees it, and drives it: load, read, click, type, choose, scroll, capture, stream pictures.
It is a second kind of page beside the [browser tabs](./browser-tabs.md): it shares no sign-in, cookie or window with them.

The engine only carries out. Which addresses may open, how many pages, when they close, what an agent reads and who holds a page are the rules (`TaskBrowsers`), which drive the engine and answer an agent
in words. The service owns the pages of all apps: it speaks the Host API ([HOST-API](../../HOST-API.md) §4 `browsers`) and serves Pomade's own window ([contract](../../contracts/agent-pages.md)).

None of it costs start time: `index.ts` is all that Pomade's start loads. The service loads with the first call, the engine and the rules, with `zod`, with the first page (`await import(…)`).

## The engine's interface

`createTaskBrowserHost()` (`host/taskBrowser.ts`) answers a `HostTaskBrowser`; `open` answers a `HostBrowserPage`. Both types, with every function described, are in `ported/core/host.ts`.

| Part | What it is |
|---|---|
| Reading | `nodes`: the page's accessibility tree with the frames' trees in it; each node an agent can act on has a number (`target`) |
| Acting | `box`, `click`, `hover`, `drag`, `focus`, `insertText`, `press`, `scroll`, `choose`, `setFiles`: real mouse and keyboard input, never a script of the caller's |
| Pictures | `capture`: a PNG of the visible part, the whole page (8,000 px high at most) or one element. `watch`: a JPEG each time the page changes |
| A person at the page | `input`: pointer, wheel and keys as they came; `allowCopies`: the page may write the clipboard until `revokeAsks` |
| What the page asks | Events of `HostPageEvents`: dialogs, a wanted file, a second page, permissions, console and network lists, a crash |

## How it is built

- **One hidden `BrowserWindow` per page**, never shown, with throttling off. A view inside Pomade's window would not paint out of sight. The page is driven through `webContents.debugger`, the DevTools protocol,
  attached to that page alone.
- **Profile.** Each open gets a new in-memory partition with a random name; closing the page clears it. Only an open that asks for it (`kept`) uses the one lasting profile, `persist:task-browser-kept`. Neither is
  `persist:browser`, the browser tabs' profile.
- **Network.** Every request asks the caller's `allow` first. Connections to this Mac itself go direct; all others go through the proxy the caller names (`proxy`), with its sign-in.
- **The lock.** Sandbox, context isolation, no Node, no preload. Permissions, bad certificates, client certificates and sign-in boxes are refused; a permission the caller grants holds for that site until `revokeAsks`.
- **Nothing of the Mac's opens.** Alerts, prompts, file pickers, print and colour pickers are caught before the system shows a window, and told to the caller.
- **A frame of another site** runs in a process of its own and is read and used through its own protocol session (`host/taskBrowserFrames.ts`).

## The rules

One `TaskBrowsers` (`ported/core/browser/taskBrowsers.ts`) serves the whole app. A **task** is one agent's piece of work, named by its caller; it has at most one browser, with two pages at most. The code's
"crewmate" is the agent and its "captain" the user.

| Part | What it is |
|---|---|
| `new TaskBrowsers(options)` | `host` (the engine), `command` (the name of the command the agent runs, written into every answer), `evidenceDir` (where a task's pictures go). The other options are optional: `signIns`, `kept`, `workingCopy`, `max`, `note`, `onChange`, `onReturned` and more (`taskBrowserOptions.ts`) |
| The agent | `forTask(id)`: `navigate`, `inspect`, `act`, `capture`, `close`, `pages`. Each answers a `BrowserAnswer`: words, the page's facts, and `refused` when nothing was done (`held` when that is because of the user) |
| The user's hold | `requestHelp`, `takeControl`, `captainInput`, `returnControl`; `captainShows` tells whether their window shows a page's dialogs, `answerAsk` answers a permission |
| The view | `fact` (what a task's browser is now), `watch` (its pictures), `sizeView`, `stopByCaptain`, `reopen` |
| Signed-in sites | `savedSignIns`, `savedSignInFor`, `grantSavedSignIn`, `allowAutomaticSignIn`, `removeSavedSignIn`, `removeAllSavedSignIns` |
| The end | `closeTask(id)`, `closeAll()` |

- **Where a page may go** (`destinations.ts`). Public websites over https; pages served on this Mac once the agent opened their address; a private site only by a name on the user's list (`PrivateSites`).
- **The connection guard** (`connectionGuard.ts`) is a proxy on the loopback with a password of its own for each browser. It looks a name up once, refuses one that leads to a private address, and connects to the address it checked.
- **What an agent reads** (`outline.ts`, `window.ts`). The page as numbered lines; each control has a reference such as `g2:e5`. A reference of an earlier page, or from before the user's hold, is refused.
- **What it does not read.** Passwords, text it did not type itself on a page the user handed back, and words shaped like keys (`keyShapes.ts`); such a page is not photographed either.
- **How many and how long.** One browser per 4 GB of memory, from 1 to 16 and at most one per processor (`browserLimit.ts`). An unused one closes after 30 minutes; a command ends after 30 seconds.
- **Signing in.** When the agent asked for a sign-in, the page the user takes opens in the lasting profile, and later tasks may use that site as the user allowed.

## The service

One `AgentPages` for all apps, over one `TaskBrowsers`; the rules' name of a task is the app, its key and the workspace. The app's id comes from the connection or the
frame, so no call reaches another app's page.

- **Two facts.** `facts.ts` makes the app's `BrowserFact`, which stands still while the user has the page, and the window's `AgentPage`, which follows them.
- **Order.** An app hears a change at most every 250 ms, and always before the answer or the wake that belongs to it.
- **Wakes** wait in the service until the app says `heard`; `returned` also on disk.
- **When an app goes.** Its backend's last connection ends: waiting steps are dropped, and after 60 s its pages stop, one the user holds when they give it back. The app is removed or loses its permission, or another workspace opens: they stop at once.
- **Numbers.** A browser's `generation` is unique over the whole run of Pomade, so a handle never fits a later browser of the key.
- **The shared profile keeps only what the user's list names.** While the user has a page there, each site it asks for, a redirect's too, is noted on disk before the request leaves (`savedSignInGrants.ts` `note`, `sign-outs.ts`). Kept: the entry names the pages they passed through, and those leave the note. Not kept: the note becomes that sign-in's own, for this browser alone (`dontKeep`). No answer, or the page is on another site than the one they said to keep: the note stays as it is.
  What is noted is cleared (`signOut`) once its browser stops, for whatever reason, or leaves the profile; after a quit or a crash, at the next start. Nothing the list names goes with it, nor what another browser there is using. A name under a listed site joins its entry instead.
  Where a note cannot be written, the page does not go: a take stays in the browser's own context, a move is refused, and the user's next input says so.
  Not noted: a site that only a part of the page asks, such as a frame from another site that sets its own cookies.
- **What is kept** and where: [contract](../../contracts/agent-pages.md) "Kept in user data".

## What the engine's caller owes

The rules pay the first two, the service the rest.


- `allow` admits `https://sign-in.task-browser.invalid/` (`GUARD_SIGN_IN_HOST`). The session signs in to its proxy with that request before the first page; refused, the proxy turns away a page's pictures from other sites.
- `onDialog` answers a `beforeunload` question with yes, so a page cannot hold up a move or Pomade's quit.
- The mouse, wheel and key input it passes to `input` is checked by the caller: points inside the page, text lengths. `captainInput` does not check it: parse it with `taskBrowserInputSchema`
  (`ported/shared/taskBrowser.ts`) first, and a view's size with the size schema beside it.
- `closeAll()` before Pomade quits: it closes every page, and one still starting as soon as it opens.
- `watch` only while somebody looks.

## Pomade's own windows

An agent's page is a `BrowserWindow`, so `BrowserWindow.getAllWindows()` lists it. Code that means Pomade's windows calls `appWindows()` (`src/main/windows.ts`), which leaves the marked ones out: broadcasts,
the flush at quit, dialogs' anchor window and the Dock click that reopens the window.

## Where the code comes from

`host/` and `ported/` are copied from Infinitary (MIT; its licence is the `LICENSE` in each). Each file names its source path, the commit and how it differs; the source's formatting is kept, so a later version
compares line by line. `ported/` keeps the source's folders, with its tests and their stand-in engine (`ported/tests/helpers/`); `ported/shared/i18n/messages.ts` holds the few words taken from its message catalog.

Not here: its driver for an installed Chrome, an organization's rules and audit, browsers on other computers, starting a project's server again, pointing at a place on a page, and opening a page from the project.

## Invariants

- No agent page's window is ever shown or focused.
- An agent page never uses the browser tabs' profile, and gets no message Pomade sends its windows.
- `src/main` calls `BrowserWindow.getAllWindows()` only inside `appWindows()`.
- What the user types or opens while they hold a page is in no fact, event or answer an app gets.
- No call takes an app's id from its params.
- Changes of our own to the copied files are as few as possible, and each file's header names them.

## Tests

`agent-pages-engine.spec.ts` loads the engine into the main process itself (`e2e/fixtures/agent-pages-*.ts`, bundled for the run, never part of the build): once in a bare Electron without the test switches
that keep Pomade's pages awake, then in Pomade. `agent-pages-rules.spec.ts` runs the rules over the real
engine and guard the same way. `agent-pages-api.spec.ts` drives a stand-in app's backend and frames through the whole of it, with a website on https at a public name (`POMADE_TEST_AGENT_PAGES`).
`service.unit.test.ts` holds the refusals, the order of events, the wakes, the grace and the quit; `folders.unit.test.ts` the folders. The source's own tests of the copied files are beside them (`**/*.unit.test.ts`); those of the rules use a stand-in engine.

## Known limits

- `createTaskBrowserHost()` sets Electron's fallback user agent, for all of Pomade, to one without Electron's and Pomade's names: a second page has no other way to get it before its first
  request. The browser tabs do not take it: their profile has a user agent of its own from the start (`registerBrowser`). Pomade's own window and the apps' pages
  in it do.
- Google refuses a sign-in in an embedded browser.
- Watching costs graphics memory, about 300 MB for one 1280×800 page that moves all the time; a page nobody watches costs about 45 MB in all. Stop watching a page nobody looks at.
- A `beforeunload` question does not stop `close`: it destroys the window.
