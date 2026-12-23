---
doc: docs/contracts/agent-pages.md
audience: engineers
holds: the `agentPages` IPC namespace — the window's view of a page an app's agent works on, its pictures, the user's hold and input, the kept sign-ins and private sites — the service behind it, the tab kind, and the files kept in user data
kind: reference
---

# Agent pages — the window's side

A page an app's agent works on is named by `AgentPageRef { appId, key }`. What apps see of it is
[HOST-API](../HOST-API.md) §4 `browsers`; how it works is [agent-pages](../modules/browser/agent-pages.md). Types: `src/shared/agent-pages.ts`. Main:
`src/main/agent-pages/ipc.ts` over `service.ts` (`AgentPages`). An app's frame has no way to these channels.

## Channels (`window.pomade.agentPages`)

```ts
get(ref): Promise<AgentPage | null>
watch(watchId: string, ref): Promise<void>
unwatch(watchId): Promise<void>
drawn(watchId): Promise<void>
size(watchId, size: { width, height } | null): Promise<void>
take(ref, handle): Promise<AgentPageTakeResult>
input(ref, input: AgentPageInput): Promise<AgentPageInputResult>
giveBack(ref, handle, options: { site?, automatic?, keep? }): Promise<AgentPageResult>
answerAsk(ref, handle, id: number, allow: boolean): Promise<AgentPageResult>
stop(ref, handle): Promise<AgentPageResult>
reopen(ref): Promise<AgentPageResult>
useSignIn(ref, handle, site): Promise<AgentPageSignInResult>
signIns(): Promise<AgentSignIn[]>
setSignInRule(site, id, automatic: boolean): Promise<AgentPageResult>
removeSignIn(site): Promise<AgentPageResult>
removeAllSignIns(): Promise<AgentPageResult>
privateSites(): Promise<string[]>
addPrivateSite(site): Promise<AgentPrivateSitesResult>
removePrivateSite(site): Promise<AgentPrivateSitesResult>
onChanged(cb: ({ appId, key, page }) => void): () => void
onFrame(watchId, cb: (frame: AgentPageFrame) => void): () => void
```

- **`get` / `onChanged`** — `AgentPage`: the app's `title` and `projectId`, `working` (the agent is on a turn) and `browser`, open or
  stopped. `null` is "No page yet": the key has no browser. `onChanged` goes to every window with the page as it is now, `null` once the app
  closed the key. Unlike the app's fact it follows the user while they hold the page, with `ask`, `dialog`, `kept`, `rule` and `keepAs`.
- **`watch`** — one view, open page or not; `watchId` is the view's own and any string. Pictures (`onFrame`, JPEG bytes with the page's size) go to the
  window that called and nowhere else. One is on its way at a time: call `drawn` when it is on the screen, and the newest one since follows, so
  a slow view sees fewer pictures and none of them late. `unwatch` ends it; so do the window's reload, crash and close. Watching costs the page a
  painted window (about 280 MB): watch only what shows.
- **`size`** — the room an enlarged view gives the page, 320×240 to 3840×2400; `null` gives the page its own size back.
- **`take`** — the user takes the browser of `handle`, and only that one: `{ taken: false, reason, text }` when it stopped or is of an earlier run. It
  answers once the agent's running step has ended. It also says that the view shows the page's dialogs; without a view that shows them they are cancelled.
  The last view that goes has 2 s to come back elsewhere (a popup that becomes a tab) before that ends.
- **`input`** — what the user does while they hold the page, the answer to its dialog included. Points are in the page's px. `text` says why it was
  not done; `menu`: show Copy, Paste and Select all; `http`: offer "Open over http".
- **`input`, `take` in the lasting profile** — where the user goes is noted on disk first. When that fails, a take leaves the page outside the profile (no `kept`) and a move does not happen; the input that led there says so with `{ ok: false, text }`, or else the next one, which then does nothing.
- **`giveBack`** — a page with `kept` asks first whether to keep the sign-in: `site` is the site that question named and `automatic` its answer.
  `keep: false` is "Don't keep": this browser goes on signed in, and the site is on no list, in no `offer` and used by no other browser; one that was on the
  list leaves it at once. Its data goes from the profile, as with `removeSignIn`, when this browser stops or leaves the profile (it opens a site it may not
  use there), or when the last one that already used the site there does. `ok: false` with a page still open: that could not be noted on disk, and the user still has the page.
  `kept` in `AgentPage` says where the page runs, not that its sign-in is kept: `rule` is there only for a site on the list.
- A malformed argument rejects the call; a malformed `input` answers `{ ok: false }`. `view-checks.ts` holds the schemas.

## The view

`AgentPageView` ([the view](../modules/browser/agent-pages-view.md)) is the one caller of `watch`, `drawn`, `size`, `take`, `input`, `giveBack`, `answerAsk`, `stop` and `reopen` in the tab and the popup; `AgentPagesSection` of the lists.

## Tab

`AgentPageTab` (`agent-page`, [types](./types.md) "Tabs"): one per app and key in the page's project. `modules/agent-pages/agent-page-tabs.ts` opens it
(`tabs.openBrowser`), keeps its title in step and closes it, with the page's popups, when `onChanged` says `null`. `hand-over.ts` serves
`browsers.take` and `browsers.useSignIn`: it shows the page beside the caller, then calls the channel.

## The service

`agentPages()` (`src/main/agent-pages/index.ts`) loads the one `AgentPages` on its first use; the engine and the rules (`rules.ts`) load with
the first page an agent opens, or the first list the user looks at. It takes the app's id from its caller, never from params. Its other
inputs: `onBackendSession` (the 60 s of grace), `onAppsChanged`, `onWorkspaceTeardown`, and `closeAgentPages()` at quit, called after the
renderers' flush and before the windows close. That call is synchronous: nothing waits for a page to end.

## Kept in user data

| Path under `<userData>/agent-pages/` | What |
|---|---|
| `workspaces/<hash of the workspace's path>/<app id>.json` | Per workspace and app: stopped pages (key, title, project, folders, address, handle) and `returned` wakes not heard yet |
| `web-sign-ins/` | The list of kept sign-ins with their rules; the sign-ins themselves are in the `persist:task-browser-kept` profile |
| `sign-outs.json` | Sites to clear from that profile: sign-ins the user did not keep, and every site they go to there until they say to keep it; there only while one is. It is written before the page asks the site, and before it goes back. After a quit or a crash the service loads 5 s after the start to clear them, and no page opens in the profile before that is done |
| `private-sites.json` | The private network's sites agents may open |

The last three are one list for this Pomade, since the profile is one. An app that is removed takes its files with it, in every workspace.
