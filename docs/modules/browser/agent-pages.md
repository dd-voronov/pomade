---
doc: docs/modules/browser/agent-pages.md
audience: engineers
holds: the engine that runs web pages for agents in hidden windows — what a page can do, its profile and network, how it stays off the screen, where the copied code comes from, what a caller owes it, invariants, tests, known limits
kind: reference
---

# Agent pages — the engine

**Module:** `browser` · **UI:** none · **Code:** `src/main/agent-pages/host/` (the engine), `src/main/agent-pages/window-mark.ts` (which windows are agents' pages),
`appWindows` in `src/main/windows.ts` · **e2e:** `agent-pages-engine.spec.ts`

## What it does

The engine opens a web page in a hidden window that paints, runs and takes input while nobody sees it, and drives it: load, read, click, type, choose, scroll, capture, stream pictures.
It is a second kind of page beside the [browser tabs](./browser-tabs.md): it shares no sign-in, cookie or window with them.

The engine only carries out. Which addresses may open, how many pages, when they close and who holds one are its caller's rules. **Nothing in Pomade opens an agent page yet**, and
nothing imports the engine, so it is not in the app's build and costs no start time. Whoever starts it loads it on first use (`await import(…)`).

## The interface

`createTaskBrowserHost()` (`host/taskBrowser.ts`) answers a `HostTaskBrowser`; `open` answers a `HostBrowserPage`. Both types, with every function described, are in `host/core/host.ts`.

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

## What the caller owes

- `allow` admits `https://sign-in.task-browser.invalid/` (`GUARD_SIGN_IN_HOST`). The session signs in to its proxy with that request before the first page; refused, the proxy turns away a page's pictures from other sites.
- `onDialog` answers a `beforeunload` question with yes, so a page cannot hold up a move or Pomade's quit.
- The mouse, wheel and key input it passes to `input` is checked by the caller: points inside the page, text lengths.

## Pomade's own windows

An agent's page is a `BrowserWindow`, so `BrowserWindow.getAllWindows()` lists it. Code that means Pomade's windows calls `appWindows()` (`src/main/windows.ts`), which leaves the marked ones out: broadcasts,
the flush at quit, dialogs' anchor window and the Dock click that reopens the window.

## Where the code comes from

`host/` is copied from Infinitary (MIT, its licence is `host/LICENSE`). Each file names its source path, the commit and how it differs; the source's formatting is kept, so a later version compares line by line.
Under `host/core/` and `host/shared/` are the parts of the source's shared code the engine names, by the source's paths. The source's driver for an installed Chrome is not here: an open with `installedOnly` is refused.

## Invariants

- No agent page's window is ever shown or focused.
- An agent page never uses the browser tabs' profile, and gets no message Pomade sends its windows.
- `src/main` calls `BrowserWindow.getAllWindows()` only inside `appWindows()`.
- Changes of our own to the copied files are as few as possible, and each file's header names them.

## Tests

`agent-pages-engine.spec.ts` loads the engine into the main process itself (`e2e/fixtures/agent-pages-*.ts`, bundled for the run, never part of the build): once in a bare Electron without the test switches
that keep Pomade's pages awake, then in Pomade. The source's own tests of the copied files are beside them (`host/**/*.unit.test.ts`).

## Known limits

- `createTaskBrowserHost()` sets Electron's fallback user agent, for all of Pomade, to one without Electron's and Pomade's names: a second page has no other way to get it before its first request.
- Google refuses a sign-in in an embedded browser.
- Watching costs graphics memory, about 300 MB for one 1280×800 page that moves all the time; a page nobody watches costs about 45 MB in all. Stop watching a page nobody looks at.
- A `beforeunload` question does not stop `close`: it destroys the window.
