---
doc: docs/modules/agents/agent-tabs.md
audience: engineers, product
holds: agent tabs as apps see and steer them — the list, bindings, live state, whether a turn's end was seen, titles and the unnamed mark, focus/launch/resume, background starts, sending text to a running agent, interrupting a turn, closing a tab the app opened, a group's session, events, tab environment variables; how it is built
kind: reference
---

# Agent tabs — what apps see and steer

**Module:** `agents` · **UI:** the unnamed mark on an agent tab (italic default title + hollow dot,
`tab-unnamed-<tabId>`, tooltip "Unnamed session") · **Code:** `src/renderer/modules/agents/`
(`agent-tab-info.ts`, `agent-tabs.ts`, `agent-tab-calls.ts`, `session-cause.ts`, `agent-tab-send.ts`, `agent-tab-close.ts`, `agent-tab-interrupt.ts`,
`background-start.ts`, `background-prompt.ts`, `first-message.ts`, `turn-seen.ts`), `src/renderer/stores/agent-live-store.ts`,
`src/main/window-focused.ts` (whether the window has the focus),
`src/main/pty-manager.ts` (live state, `agentTab.exited`, `POMADE_TAB_ID`, `submitMessage`, `inputState`),
`src/main/agent-submit.ts` (one try at handing an agent text), `src/main/agent-interrupt.ts` (ending a turn),
`src/shared/message-text.ts`, `src/shared/group-sessions.ts` (a group's session),
`src/main/agent-service.ts` (the app's roster), `src/renderer/modules/comments/` (the other caller of launch, resume
and send) · **Contract:**
[HOST-API](../../HOST-API.md) §4 `agentTabs`, `agentTab.changed`, `agentTab.exited` · **e2e:**
`app-agent-tabs.spec.ts`, `app-agent-tabs-absent.spec.ts`, `app-agent-tab-exited.spec.ts`,
`app-agent-send-text.spec.ts`, `app-agent-tabs-background.spec.ts`, `app-agent-close.spec.ts`, `app-agent-interrupt.spec.ts`,
`app-agent-offered.spec.ts`, `app-agent-group-session.spec.ts`, `agent-turn-seen.spec.ts`, `agent-first-message.spec.ts`

## What it does

Apps — the agents app first, then Runner and git — see Pomade's agent tabs and act on them through
the Host API:

- **The list.** Every agent tab, in every project (the Workspace project first, then projects in
  Projects panel order, each in tab order), also one launched but not prompted yet: its project, agent,
  launch folder (absolute — the agent's session-store key), launch time, the session bound to it (or
  none), its title and what the agent is doing.
- **Bindings over time.** The bound session is the one [session-attribution](./session-attribution.md) confirms for the tab
  — the first session, a new one after a clear (Claude `/clear` · `/reset` · `/new`, Codex `/clear` ·
  `/new`) or a fork (Claude `/branch`, Codex `/fork`), the one `/resume` adopts. Claude's `/fork`
  copies the conversation into a background session and the tab stays in its own, so its binding
  does not change. An unsure binding (`bindState: 'unbound'`) is reported as none, never a guess.
- **Why a session changed.** An `agentTab.changed` whose changes include `session` carries
  `session: { cause, previousSessionId }` (absent otherwise): `previousSessionId` is the session the
  tab held just before (or `null`); `cause` is `first` (an agent launched in the tab, no resume),
  `clear`, `fork`, `resume` (a resume launch, or an in-session `/resume`) or `unknown`. The cause
  comes from evidence Pomade saw, never a guess ([How the cause is derived](#how-the-cause-is-derived)).
- **Live state** — `working`, `needs-you` (a permission, folder-trust or question prompt is on screen, or a screen Pomade does not recognise),
  `idle`, `exited` — is read in main from the agent's output by the kit's `AgentStateScanner`, which
  replays the output into a headless terminal and reads the window title (Claude: a spinner glyph
  means working, `✳` idle; Codex: a braille spinner means working, an "Action Required" title means
  waiting) and the last rows (the permission and trust dialogs). It starts when the agent starts
  (idle) and ends with it; a tab whose agent is not running (dead, or restored and not revived yet)
  is `exited`. Idle is reported only after it has held briefly, so a title flash before a dialog
  never reads as idle. A turn that ends while the user's unsent text stands in the input box is over too: `idle`, so `idle` does not
  promise an empty box. Send text and Close look at the box themselves.
- **Seen.** `seen: false` says that a turn ended while the user was not looking at the tab, and they have not looked since
  ([Whether a turn's end was seen](#whether-a-turns-end-was-seen)).
- **Titles both ways.** An app names a tab (a session's name), or marks its session **unnamed**: the
  tab then shows the agent's name in italics with a hollow dot — the reminder to name it, e.g. right
  after `/clear`. The user renaming the tab ends the mark and the app hears it (`titleSource:
  "user"`). Title source is `user`, `app` or `default`. All three facts belong to the agent: when it
  quits and the shell takes the tab back, they are cleared.
- **Focus, launch, resume.** An app brings a tab to the front (its project becomes active), starts a
  roster agent in a project (a folder, a launch mode, a model, a first prompt), or resumes a session in
  a new tab. A launch needs the agent in the roster with a resolved command and, when a mode is named, a
  mode the agent has. A named model goes on the command as `--model <model>` ([agent-roster](./agent-roster.md)
  "Launch and in-shell detection"). A resume may name a mode, whose args go with the resume command
  (absent: none of them), and a model and an effort, which follow the resume args; the tab keeps all three. The first prompt is submitted once the agent's input box is on screen
  ([First words](#first-words)); a multi-line prompt goes as one bracketed paste so its line breaks do not
  submit it early. Resuming a session a live tab already holds focuses that tab: two agents on one transcript
  would interleave it. A tab of an earlier run that holds the session and has not come back yet is brought
  back and focused the same way (`reviveSessionTab`, below), also when its project is being opened right
  then: a resume looks for a bound tab again after its checks, with no await before `reviveSessionTab`, which
  waits for a revive already under way. A resume needs the session to exist in the agent's store for that folder.
  With `background: true` neither call brings anything to the front ([Background starts](#background-starts)).
  `cwd` is a folder outside the workspace's `.pomade` folder, or a git worktree Pomade made there
  ([Worktree as the agent's folder](#worktree-as-the-agents-folder)).
- **Only an agent the project offers.** An app launches or resumes only an agent the project's
  visible agents list (the project's settings, or an app's `project.setAgents`; `["*"]` and the
  Workspace project offer every agent). Another is refused with `capability-denied` and a message that
  names the project and the agent — a resume of a session a live tab holds too, so an agent the Owner
  has since taken out of the project is not started there again by an app. Pomade checks its own copy
  of the list (`Project.visibleAgents`) and asks no app. The Owner's own starts are not checked: the
  "+" menu, the Git panel's session link and comment deliveries, and the roster app (`pomade-agents`),
  whose Roster and Sessions view start the agent the Owner picks in the project the Owner picks. An
  agent the roster app hides is not in the roster at all, so it is `not-found` for every app. The rule
  is the kit's `agentStartRefusal` (`agent-tab-calls.ts`), which the fake host applies too.
- **Send text.** An app submits a text to the agent running in a tab, in any project, without
  switching anything ([Send text](#send-text)).
- **Close.** An app ends the agent of a tab it opened and closes the tab, with no dialog; a tab the user
  or another app opened, an agent that is busy, waits for the user or holds their unsent text, and an
  unknown tab are refused with a reason. An agent whose turn is over but whose background shell still runs
  is refused too, unless the app asks to end that work (`endBackgroundWork`) ([Close](#close)).
- **Interrupt.** An app ends the current turn of an agent it started — Esc, as the user would press it — and
  the agent and its tab stay; an idle agent answers that there was nothing to interrupt
  ([Interrupt](#interrupt)).
- **Events.** Every change is one `agentTab.changed` naming what changed (`opened`, `closed`,
  `session`, `title`, `state`, `project`, `seen` — that one always in an event of its own), from the moment the workspace's tabs are restored; a
  workspace load takes a fresh baseline, so the tabs it brings are not "opened". A change in launch
  folder or launch time alone (a relaunch) is not an event. Every end of an agent process in a tab
  also publishes `agentTab.exited` from main: the tab, its project, the agent, the session bound at
  that moment and why — `exit` (the agent quit with status 0 or 130), `crash` (another status, or the
  shell died under it), `tab-closed`, `quit` (Pomade quitting or the workspace closing).
- **`POMADE_TAB_ID` and `POMADE_PROJECT_ID`.** Every Pomade terminal — a plain one or an agent's —
  has its tab's id and its project's stable id (`__workspace__` for the Workspace project) in its
  environment, so a command run inside an agent's session (an agent naming its own session) finds its
  tab and, through the list, its session, and an agent writing project-bound app data knows its
  project. Both are set when the shell starts; a tab moved to another project keeps the old project
  id until it is relaunched or revived.

## How the pieces fit

The tabs are the renderer's, so the list is built there from `tabsByProject` and the live states main
sends (`pty:agent-state`); main gates and checks each call and hands it over. The first prompt of a
launch is typed by Pomade into that tab, so it arms the tab's session binding exactly like a prompt
the user submits. `agentTab.changed` events are a diff of the list, published like the renderer's
other platform events; `agentTab.exited` is published by main when the PTY manager sees the agent end
(`pty.setTab` tells main which tab and project each PTY runs in). `agentTabs.sendText` is served in
the renderer too (`agent-tab-send.ts`), which asks main for each try at typing (`pty.submitMessage`):
main alone sees the terminal's process group and screen.

## Whether a turn's end was seen

`turn-seen.ts` keeps the mark `turnUnseen` on the agent tab; apps read it as `seen`. It is saved with the tab, so a restart does not hide it.

- **Set** when a turn ends and the user is not looking at its tab. Main tells of the end with the state (`turnEnded` of
  `pty:agent-state`); a permission prompt on the way does not end the turn. The mark is on the tab before the state is told, so the event that says the turn ended already carries
  `seen: false`.
- **Looking at a tab** means that it is the active tab of the active project, no app's screen lies over it, and Pomade's window has the
  focus.
- **Cleared** when the user comes to look at the tab, when they type into its agent wherever its terminal shows (`clearTabAttention`), and
  when the agent hands the shell back. An agent at work on a next turn does not clear it.
- **Not the red dot.** The dot also stands for a prompt, a bell or **Mark unread**, does not ask for the window's focus, and stays on a tab
  that came in front with its project ([panes and lifecycle](../terminal/panes-and-lifecycle.md) "Attention").
- **A group's session** is never a tab in front, so its `seen` is absent: not known.

Tests: `agent-tab-info.unit.test.ts`, `window-focused.unit.test.ts`, `agent-turn-seen.spec.ts`.

## Pomade's own callers

[Comments](../editor/comments.md) use the same paths as apps, outside the Host API: `launchAgentTab` and
`resumeAgentSession` (`agent-tab-calls.ts`) with `background: true` and no prompt, `submitInBackground` for the
message's turn, and `sendTextToAgent`. A `submit` that answers `false` typed nothing, so the folder's next turn
starts at once. "New agent chat" (a document's or a page's menu) starts the agent in front with
`startAgentWithContext` and hands over its words with `handOver` ([First words](#first-words)).

**Who started a tab.** A tab an app opens (`agentTabs.launch`, `agentTabs.resume` into a new tab,
`tabs.openTerminal`, a notice's terminal action) carries `startedByApp`, the app's id, cleared when the shell
takes an agent tab back. Comments never close such a tab; the app that opened it may (`agentTabs.close`), and interrupt its agent's
turn (`agentTabs.interrupt`).

## Close

`agentTabs.close { tabId, endBackgroundWork? }` — [HOST-API](../../HOST-API.md) §4 `agentTabs` `close` holds
the call and its `reason` table. An app ends an agent it opened and closes the tab, without the user's confirmation: one way
to close, shared with the user's ×, comments' "Finish and close session" and every other close —
`tabsStore.closeTab`, after which the PTY reaper kills the shell and the agent in it.

**The renderer** (`agent-tab-close.ts`) checks, in order: the tabs are restored (as for Send text); the id is an
agent tab (`unknown-tab`); its `startedByApp` is the caller (`not-yours`). An agent that no longer runs closes at
once. One that runs is read the way "Finish and close session" reads it, `pty.agentRest` in main: idle with
nothing in or set aside from its input box closes; a draft, background work, a turn, a wait or a menu keeps
it, with the reason. With `endBackgroundWork`, background work (`agentRest` `background`: idle, and claude's
footer counts its shells) closes too; everything else is read as without it. Right after a launch the agent
shows idle before its screen reads as resting, so an idle agent read busy gets up to 2 s.

**Ending the background work** is the CLI's: the close kills the tab's shell (SIGHUP), the shell hangs up its
jobs, and Claude Code ends its background shells as it quits, though each runs in its own process group (a
`nohup` one too). Pomade kills no process by itself. The evidence is pomade-kit's capture
`claude-background-close` (claude 2.1.356 in an interactive zsh, against a stand-in API: the shell was gone
3 s after the pty was killed); the e2e's stand-in agent (`/bg`) does the same.

## Interrupt

`agentTabs.interrupt { tabId }` — [HOST-API](../../HOST-API.md) §4 `agentTabs` `interrupt` holds the call, what
the CLIs do with the key and the `reason` table. A stop — Crew's, say — is an interrupt, then `close` with
`endBackgroundWork`.

**The renderer** (`agent-tab-interrupt.ts`) checks the tab as Close does, then asks main to end the turn
(`pty.interruptAgent`) and waits for the tab's state to follow. **Main** (`agent-interrupt.ts`) presses Esc only
while the agent's screen reads a turn: working, or at a permission or question prompt. Never at its prompt —
there a second Esc opens Claude Code's rewind or Codex's transcript editor — and never at a screen outside a
turn, where Esc answers it (Claude Code quits at its trust or consent screen). Presses are at least 1.6 s
apart, longer than the CLIs' double-press window, so a queued message that becomes the next turn gets its own
press. Claude Code puts a message it has not begun to answer back into its input box: main clears it when the
box was empty before the press and Pomade, not the user, last handed the agent a message.

The evidence is pomade-kit's scanner captures `*-interrupt-*` (Claude Code 2.1.356 and codex-cli 0.153.2, run
against a stand-in API); the e2e's stand-in agent (`e2e/fixtures/claude-tui.mjs`) interrupts the same way.

## Send text

`agentTabs.sendText { tabId, text, sessionId? }` — [HOST-API](../../HOST-API.md) §4 `agentTabs`
`sendText` holds the call, the `reason` table and the cases a caller meets. Text and an Enter typed
into the wrong place do harm — a plain shell runs them, a permission prompt takes the Enter as an
answer, an unsent draft goes out with them — so a try types only on evidence read as late as possible.

**The renderer** (`agent-tab-send.ts`) decides whether to try, and for how long:

1. Sends to one tab go one after another (a promise chain per tab). The call as a whole ends within
   7 s, so a socket client (10 s call timeout) is never told it failed about a text that arrives later.
2. It waits for every project's tabs to be restored (`not-ready` when they are not within that time),
   so a tab missing from the store is closed (`not-found`), not still to load.
3. A tab that is not an agent tab in a live terminal is refused `exited`.
4. With `sessionId`, the tab must hold that session (`resumeSessionId`), bound
   (`bindState` not `unbound`), and not be in doubt (`isSessionUnsure`: a bind window is open or a
   session command is pending, so the session in the store may be stale) — else `other-session`.
5. It asks main for a try (`pty.submitMessage`) and repeats it every 100 ms for up to 3 s while the
   outcome is passing (`no-agent`, `no-input`, `typing`: an agent that starts, redraws or was just typed
   into). Final at once: `exited`, `waits` (→ `needs-you`), `draft`. After the wait a passing outcome ends
   as `exited` (`no-agent`), `needs-you` (`no-input`) or `draft` (`typing`).
6. A sent text is the tab's prompt like one the user submits: `handleSubmit` is called with its first
   line, so the first one opens the session binding ([session-attribution](./session-attribution.md) "The signals").

**Main** (`agent-submit.ts#submitMessage`, wired to the terminal in `pty-manager.ts#submitMessage`) makes
one try, in this order:

- The shell is alive (else `exited`), and an agent runs in it by the shell's markers with a scanner
  reading it (else `no-agent`).
- No message of an earlier send is still unanswered (`sending`: up to 1.5 s after the send, or 300 ms
  after the agent's first output following it) — else `no-input`; and the user did not type for 250 ms
  (`typedAt`, stamped by every write into the terminal) — else `typing`.
- From here what the user types is **held** and written in order after the try (`hold`), so it can
  neither slip into the message nor change the session under it.
- The scanner has parsed everything written so far (`settled`, at most 1 s), and the agent's input box is
  on screen and empty (`AgentStateScanner.inputBox`, pomade-kit). No box: `waits` when the agent's state
  is waiting (permission, folder-trust or question prompt), else `no-input` (a menu is open, nothing
  drawn).
- **A draft** (text the user typed and has not sent): when the agent can set it aside (`stash: 'free'`:
  Claude's Ctrl+S, `\x13`) it is, and the box is polled for up to 1 s until empty; Claude puts the
  draft back by itself after the message. With one set aside already (`taken`) or no such key (`none`,
  Codex) the try ends `draft`.
- **The agent is in front:** the terminal's foreground process group (`ps -o tpgid=`) is the group
  noted at the agent's first output (`agentGroup`; the shell's own group does not count). The shell's
  "command ended" marker comes only after its prompt hooks ran, so only the system tells at once that
  the agent is gone. Asked right before the write, and before the stash key.
- The box is read once more after the last wait, in the same tick as the write; then
  `messageKeys(text)` is written in **one** write.

**The text** (`shared/message-text.ts#messageKeys`): control characters other than line breaks and tabs are
dropped, so the text can neither end the paste nor act as a key; the blanks around it go; it is one
bracketed paste with the Enter after it. A space goes before a leading `!` (Claude's shell mode would
run the text) and after a trailing `\` (the Enter would be a line break). A text that starts with `/` and
names one of the agent's commands runs it; the agent reads the paste as it reads typed text.

**Known limits.** The few milliseconds between what the agent draws (or its end) and Pomade reading it
stay open; what lands then depends on the agent ([HOST-API](../../HOST-API.md) §4 `sendText` "What
cannot be ruled out"). After `/clear`, a fork or a resume in the tab, a send with `sessionId` is
`other-session` until the new session is bound. When the user deletes a draft that was refused, no
event says so. The input-box reading is built for Claude and Codex screens; the stand-in
`e2e/fixtures/claude-tui.mjs` imitates Claude's, and Codex's composer and permission dialog with
`CLAUDE_TUI_LOOK=codex`.

Tests: `agent-submit.unit.test.ts` (a scripted terminal through every outcome),
`message-text.unit.test.ts`, `app-agent-send-text.spec.ts` (a backend sends into a tab that is not in front:
idle, working, a permission prompt, a draft, concurrent sends, the moment an agent has just ended).

## First words

An agent started with words — an app's launch prompt, a review's comments ([Pomade's own callers](#pomades-own-callers)),
the file and the selection of "New agent chat" from a document or a page — gets them once its input box is on
screen and takes text (`first-message.ts`). A slow agent (a cold start, a slow login shell) puts its terminal
in raw mode only when it draws: an Enter typed before is a new line, and the message sits unsent or arrives
broken. So no fixed time counts, only the screen, read as Send text reads it.

- **`awaitAgentInput(termId)`** asks main every 150 ms (`pty.inputState`, `agent-submit.ts#inputState`: the
  checks of a try at Send text, holding and writing nothing). `ready` (or a draft in the box — the try that
  follows sets it aside or says why it cannot) → the tab. `exited`, or the tab no longer an agent tab (the
  agent ended and the shell took the tab back, as a command that is not found does at once) → `gone`.
  Neither the box nor a dialog for **30 s** (`START_MAX_MS`) → `late`: a cold start of claude or codex under
  a slow login shell takes seconds, rarely ten. A dialog (`waits`: folder trust, a permission) is the user's
  to answer, so while one is up the 30 s start again.
- **`handOver(termId, { send, type })`** — a tab in front (a launch prompt; "New agent chat"): after
  `awaitAgentInput`, `send` goes through `sendTextToAgent` (submitted, `handleSubmit`: it opens the session
  binding as the user's first prompt does), then `type` through `typeTextToAgent` (`pty.submitMessage` with
  `how: 'type'`: one bracketed paste, no Enter, a draft never set aside). An agent that is `gone` or `late`
  gets nothing — the words may be a website's, and at a shell prompt one Enter from running — and an error
  toast says "The agent did not start, so nothing was handed over to it." A text refused after the box was
  seen says why: "The agent waits for you, …" (a dialog came up), "Text is already in the agent's input box,
  …" (a draft that cannot be set aside).
- **In the background** `submitInBackground` waits with `awaitAgentInput` before the folder's turn, then
  submits with `submitFirst` (`sendTextToAgent`) or, for comments, the delivery's own try. It answers how it
  ended: `asked`, `gone` or `late`. Comments say `not-started` in their strip for either. A launch prompt
  (`startAgent`) dropped as `late` is told by `tellPromptDropped`: an error toast "The agent in the
  background tab “<title>” did not start, so nothing was handed over to it." with a **Show tab** button
  (the tab's project and the tab come to the front), and, for a tab an app's launch opened
  (`startedByApp`), `agentTab.promptDropped { tabId, projectId, agentId }` to that app only
  (`events.platform` with `to`). The tab stays. `gone` needs no word: the tab leaves the list
  (`agentTab.changed` `closed`).

Tests: `first-message.unit.test.ts` (ready after a slow start, gone, late, a dialog's time not counted),
`agent-submit.unit.test.ts` (`inputState`, `how: 'type'`), `agent-first-message.spec.ts` (stand-ins that keep
their terminals cooked for 3 s: a launch prompt in front and in the background, claude and codex, "New agent
chat" for both, an agent that ends at once, one that never draws — in front and, launched in the background
by an app, with the app's `agentTab.promptDropped` and the toast's Show tab).

## Background starts

`background: true` on `agentTabs.launch` / `agentTabs.resume` ([HOST-API](../../HOST-API.md) §4
`agentTabs` "`background: true`") opens or finds the tab without changing the active project, the active
tab or the keyboard. `serveAgentTabs` loads the target project's tabs without activating the project
(`showProject` with `stayPut`) and the tab is opened by `openTabInBackground` (`background-start.ts`).

- **Where the tab goes.** In a project that is not in front and has no active tab, `openTab` as usual: the
  tab becomes the one the project shows when it is opened. Otherwise `openTab(tab, { background: true })`
  inserts it right of the project's active tab, after the tab last opened there in the background when the
  active tab is still the same one (`lastInBackground`), so a row started together stands in start
  order. An empty project in front keeps no active tab, and the pane area shows its placeholder
  ([pane-host](../tabs/pane-host.md)).
- **The agent runs without being looked at.** A tab never shown is mounted all the same; its PTY keeps the
  spawn size, 80 × 24, until the pane is first shown and fitted. The agent starts, draws, is scanned and
  bound as in any tab; what it wrote before the first view stays wrapped at 80 columns.
- **The first prompt waits for the agent's input box** (`submitInBackground` → `awaitAgentInput`, as in
  front: [First words](#first-words)). A dialog (folder trust, permission) holds the prompt back until the
  user answers; when the agent ends, the tab closes, or 30 s pass without box or dialog, the prompt is
  dropped and nothing is typed (the shell would run it).
- **One folder, one turn at a time.** Prompts of tabs with the same launch folder (`cwdAtLaunch`, else
  `cwd`) go in through `inTurn`: each runs after the one before has its session (`bindState` set — bound
  or unbound — the tab gone, or 10 s), then submits its prompt through `sendTextToAgent`
  (`submitFirst`), which calls `handleSubmit`. The session watcher
  tells two sessions of one folder apart only by the order of their prompts
  ([session-attribution](./session-attribution.md) "Disambiguation"). A dialog that came up while the tab
  waited for its turn hands the turn on and the tab waits again. Folders are independent; projects are not
  a key.
- **Resume.** A live tab bound to the session is returned as it is, without focus. Otherwise
  `reviveSessionTab` looks for a tab of an earlier run that holds the session, is not `unbound` and waits
  to come back (`pendingRevive`) or is coming back (`reviving`) — a second tab on that session would leave two
  agents on one transcript — and revives it in place, in the mode, on the model and at the effort the call
  names, else its own (a revive already under way keeps what it started with), returning it when it is live.
  Else a new tab opens in the background. Two resumes of one session at the very same moment can still open
  two tabs.
- **What stays open.** A session that Pomade cannot tell from one started in the same folder at the same
  moment by something other than a background start (the user prompting another agent, a launch in front) stays
  `sessionId: null` and ⚠, as does one whose agent writes no transcript within the 30 s bind window.

Tests: `background-prompt.unit.test.ts` (`inTurn`), `session-revive.unit.test.ts` (a resume while the
tab's revive is under way), `app-agent-tab-resume-waiting.spec.ts` (a resume in front of a tab waiting to
come back, also as its project opens),
`app-agent-tabs-background.spec.ts` (agents started in other projects while the user types, several in one
folder, a trust dialog, resume cases, the 80 × 24 start, the first view).

## A group's session

`groupId` on `agentTabs.launch` / `agentTabs.resume` ([HOST-API](../../HOST-API.md) §4 `agentTabs`
"`groupId`") starts an agent session that belongs to a top-level group, not to a project — Crew's Group Leader.
The app shows it in its screen's popups; it has no tab strip.

- **Where it is kept.** The tabs store holds its tab under the group's own key, `__group__<groupId>`
  (`groupTabsKey`, `src/shared/group-sessions.ts`), beside the projects' keys. Everything that holds tabs as
  such takes it as any tab: PaneHost mounts its pane (hidden; a popup lends its body), the PTY reaper, the
  session binding, persistence (`.pomade/state/__group__<groupId>.json`, hydrated for every group at
  launch, and part of "tabs restored" — `tabsRestored(projects, groups, …)`), the agent tabs' list and
  events, the quit question (named as "the Group Leader of <group>" while on a turn, apart from the crewmates). Nothing that works on a project's tabs sees it: no strip, counter, bulk close,
  reopen stack, Cmd+W or comments picker. `agent-tab-calls.ts` (`groupHome`) starts it in a project-shaped
  home — the key as its id, the workspace root, every agent offered — always in the background, opened with
  `openTab(tab, { background: true })` (never active).
- **To the outside it is the Workspace project's.** `publicProjectId` maps the key to `__workspace__`: in
  `AgentTabInfo` (with `groupId`), in `pty.create` (`POMADE_PROJECT_ID`) and `pty.setTab` (so
  `agentTab.exited` names it), in `agentTab.promptDropped`, and for a notice a command in its terminal
  queues (`commandProject`).
- **Its life.** `handleAttention` sets no dot on it. A restored one is revived by `reconcile` at once, with
  no project to wait for (`reviveTab`, its stored mode, model and effort). When its agent hands the shell
  back (`handleAgentExit`) or its shell ends (`handlePtyExit`), the tab closes instead of turning into a
  terminal or a dead pane. Deleting the group (`workspace-store.deleteGroup`) drops the key with its tabs
  (`dropProject`, the reaper ends each agent) and removes its state file; the group's confirmation says
  "Its agent session ends." when it has one. `focus` is refused; `resume` of a session it holds returns it
  unshown; the prompt-dropped toast has no "Show tab" for it; the popup has no "Open in project".

Tests: `group-sessions.unit.test.ts`, `agent-tab-info.unit.test.ts` (its list entry),
`platform-events.unit.test.ts` (`tabsRestored`), `app-agent-group-session.spec.ts` (launched from a screen,
in no strip, in a popup, no count, named at quit, refusals, revived after a restart with no project
opened, closed when its agent quits and when its group is deleted).

## Worktree as the agent's folder

A git worktree Pomade made (**Check out to a worktree**) lies in `<project>/.pomade/worktrees/<repo>/<branch>`
(placement: `src/shared/worktree-folders.ts`).
`launch` and `resume` check `cwd` with `requireAgentFolder` (`host-api-fs.ts`) instead of
`requireNotPomadeFolder`: the folder, or one inside it, passes when its real path is under the
workspace's `.pomade/worktrees` (`isPomadeWorktreePath`, pomade-kit) and the worktree's root holds a `.git`
file, found walking up from the folder while the path stays inside `.pomade/worktrees`. Everything else under `.pomade` stays
`capability-denied`, and `files.*` reads and writes are unchanged. Test: the worktree case of
`app-agent-tabs-background.spec.ts`.

## How the cause is derived

The cause is decided in the renderer when a session binding is written, from what armed the bind
window and what the new transcript says about itself (`session-cause.ts`,
`stores/terminals-store.ts`):

- **Trigger — what armed the window.** `launch` (an agent started in the tab with no resume id),
  `clear` or `fork` (the command the person typed in the tab, matched per provider by
  `agent-commands.ts#matchSessionCommand` — [session-attribution](./session-attribution.md) "The
  signals"), `resume` (an in-session `/resume`, with or without an id), or `retry` (a submit while the
  tab had no trusted session). A retry whose last window was a clear's or a fork's keeps that trigger: it
  can only bind a session born after the command.
- **Evidence from the transcript.** Main reports a bind with `forkedFrom`, the parent session the new
  transcript records (`pty:session-id`, [ipc-terminal](../../contracts/ipc-terminal.md) "Session
  attribution"; what each provider writes: [session-stores](./session-stores.md)). A transcript that
  names a parent is a fork whatever opened the window.
- **The rule** (`bindCause(trigger, forkedFrom, hadSession)`): `resume` stays `resume` (an adopted
  session's own parent is history); else a named parent gives `fork`; else `launch` → `first`,
  `clear` → `clear`, `fork` → `fork`; a `retry` is `first` when the tab held no session before and
  `unknown` when it did.
- **Other bindings.** A resume launch (a revive, a relaunch, `agentTabs.resume`) notes `resume` for the
  session its command names. A session the user binds by hand has no noted cause (`unknown`), and a
  tab whose session becomes none is always `unknown`.
- **Hand-off to the event.** The store notes the cause just before it writes the binding;
  `agentTabEvents` takes it (`takeSessionCause`) when that session reaches the list. A note for a
  different session, or none, gives `unknown`. An agent leaving the tab drops its note.

A new session born from a command outside the vocabulary, whose transcript names no parent, binds as a
`retry` — `unknown` when the tab held a session before, never a guessed `fork`. e2e:
`app-agent-tabs.spec.ts` (a stand-in agent walks `first`, `clear`, `fork`, `resume` with their
previous ids).

## Without the agents app

Rule 7: nothing here depends on an app. With no agents app the "+" menu is Pomade's own roster scan
and the Session history button opens Pomade's own Session history ([agent-roster](./agent-roster.md)); the API serves any app
that asks. "Is an agent live in this folder?" (`agents.liveIn`, used by the Git panel and
`pomade-git`) joins the agents app's answer with Pomade's own terminals (an agent and its launch
folder) and answers from the terminals alone when the app is absent. Both sources are cut to the caller's
rule: the Git panel counts an agent at or below the folder (`agentsLiveIn`), `agents.liveIn` also one whose
folder holds it (`agentsReaching`: a project's agent can change the repos nested in it). Each entry carries `state`,
`terminalPids` and, for a session an app runs itself, `pids` ([HOST-API](../../HOST-API.md) §3 "Socket", `agents.liveIn`). A session that changes no folder is no entry:
`agents.liveIn` tells only its root processes (`noFolderPids`). The state of a terminal's agent is
the scanner's last reading (`pty-manager.ts#liveAgents`, `git-branches.ts#readAgentState`): `idle`
only when the scanner has seen the agent's own prompt, empty or with the user's unsent text in it, and nothing before its first reading — the
tab's own dot starts idle, this reading does not, and an unknown state counts as working. Where the
app and the terminals describe the same agent and folder (`joinLiveAgents`), the busier state wins:
working, not known, needs-you, idle; a tab the app gives no state for takes the terminals' reading,
and a Runner run is never idle. `pomade-git` skips a repo for any entry that is not idle; the Git
panel counts every entry.

Tickets: E-033, E-031, E-043, T-323, T-327, T-354, T-382, T-385, pomade-agents:T-068, pomade-agents:T-076.
