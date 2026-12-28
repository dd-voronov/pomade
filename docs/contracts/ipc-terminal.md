---
doc: docs/contracts/ipc-terminal.md
audience: engineers
holds: the pty, agents and attached IPC namespaces — terminal processes, the zsh shim markers, busy/cwd/exec/attention events, agent detection and live state, session attribution, revive and scrollback snapshots, the roster, agent-tab Host API methods, attached terminals
kind: reference
---

# IPC: pty, agents, attached

Main (`pty-manager.ts`) owns every pty for the app's life. A pty is killed only by the renderer's
tab-lifecycle reaper (no tab references its `termId` any more), a workspace switch
(`ptyManager.disposeAll()`), a project deletion, or quit (`killAll(true)`). Panes are views: a pane
never kills a pty from an effect cleanup. Store-side rules (reaper, revive, guards) are in
[stores](./stores.md) §"terminals-store".

## `pty` — invoke channels

```ts
create(opts: {
  cwd: string; tabId: string; projectId: string
  command?: string          // submitted once the shell is up
  presetInput?: string      // typed WITHOUT a CR at the first prompt marker; dropped when `command` is set
  snapshotKey?: string      // the TAB id: opts the term into scrollback persistence
  replaySnapshot?: boolean  // load that key's saved scrollback for the attach paint (revive only)
}): Promise<{ termId: string }>
write(termId, data) · resize(termId, cols, rows) · kill(termId)
sendExit(termId)                       // types '/exit\r'
submitMessage(termId, text, how?: 'send' | 'type'): Promise<PtySubmitOutcome>   // one try at text for the term's agent
inputState(termId): Promise<PtyInputState>   // whether such a try would get through now; types nothing
agentRest(termId): Promise<AgentRest>   // may the agent's tab close without taking anything away?
interruptAgent(termId): Promise<PtyInterruptOutcome>   // end the turn of the term's agent with Esc
list(): Promise<{ termId; alive; busy; cwd }[]>
buffer(termId): Promise<string>        // this pty's own ring buffer (RING_MAX 200 KB)
replay(termId): Promise<string>        // the attach paint; '' for an unknown term
forgetSnapshot(key): Promise<void>     // delete one tab's scrollback; idempotent
cwd(termId): Promise<string>           // shell's current dir (absolute); '' before the first prompt
armSessionWindow(termId, opts: { mode: 'await-new' | 'adopt-existing'; submitAt: number; resumeId?: string }): Promise<void>
expectNewSession(termId, at: number): Promise<void>   // a clear or a fork was submitted at `at`
claimSession(termId, sessionId): Promise<void>
setTab(termId, tab: PtyTabRef): Promise<void>
```

- **Shell.** Every pty is an interactive login `zsh -il` with `ZDOTDIR` pointing at a generated shim
  (`userData/zsh-integration/`) that sources the user's real startup files and adds two hooks
  printing invisible OSC 7879 markers: precmd → `pomade:prompt;<$PWD>`, preexec →
  `pomade:exec;<cmdline>` (capped at `EXEC_MARKER_CAP` bytes). Markers are parsed chunk-split-safe
  and never reach the terminal as text. An older shim's payloads (no `$PWD`, 160-byte cap) are still
  accepted.
- **cwd.** Every candidate is existence-checked; a stale absolute cwd falls back to the workspace
  root, then home, so `create` never fails on a deleted folder. `TerminalTab.cwd` may be
  workspace-relative (never `cd`-ed) or absolute; every reader handles both.
- **Child environment.** Inherited env minus `TERM_PROGRAM`, `TERM_PROGRAM_VERSION`,
  `ELECTRON_RUN_AS_NODE`, `ELECTRON_NO_ATTACH_CONSOLE`, `ORIGINAL_XDG_CURRENT_DESKTOP`,
  `CHROME_DESKTOP`, `CLAUDECODE`, `CLAUDE_EFFORT`, `AI_AGENT`, `__CFBundleIdentifier`,
  `USER_ZDOTDIR`, `COPILOT_DEBUG_NONCE`, `TERM_SESSION_ID`, `POMADE_TAB_ID`, `POMADE_PROJECT_ID`,
  every `VSCODE_*` / `CLAUDE_CODE_*`, a VS Code `GIT_ASKPASS` / `ZDOTDIR`, and `GIT_EDITOR=true`.
  Then `TERM=xterm-256color`, `TERM_PROGRAM=Apple_Terminal`, `TERM_PROGRAM_VERSION=453`
  (the masquerade under which agent CLIs bell at turn end without flags), `POMADE=1`, `LANG`
  defaulted, the command-folder PATH and `POMADE_*` terminal vars
  ([host-api-socket](./host-api-socket.md) §"Commands"), and per pty `POMADE_TAB_ID` = `tabId`,
  `POMADE_PROJECT_ID` = `projectId` (`__workspace__` for the Workspace project). `ANTHROPIC_*`,
  `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COLORTERM` pass through. Pomade injects no agent flags.
- `replay(termId)` = restored scrollback + the restore divider + the ring buffer, in one reply
  (just the ring when nothing was restored). `buffer` stays "what this pty emitted".
- **`submitMessage`** (`main/agent-submit.ts`) types `text` and its Enter in one write
  (`shared/message-text.ts#messageKeys`) — with `how: 'type'`, `text` alone as one bracketed paste, left
  unsent (`draftKeys`), and a draft is never set aside — only when the agent is in front and its input box is on screen
  and empty (`AgentStateScanner.inputBox`, read again in the tick of the write). "In front" is asked of
  the system: the terminal's foreground process group (`ps -o tpgid`) is the one noted at the agent's
  first output — the shell's own prompt marker comes only after the user's prompt hooks. A draft is set
  aside with Ctrl+S when the scanner says its place is `free`. `write` calls wait, in order, while a try
  runs. It answers at once and queues nothing: `sent`, or why nothing was typed — `exited` (no shell),
  `no-agent`, `waits` (at a prompt), `no-input` (no input box, or the message before is not drawn yet),
  `typing` (input within the last 250 ms), `draft`.
- **`inputState`** runs the same checks and reads the same box, holds nothing and writes nothing: `ready` when
  the box is on screen, empty or with a draft that can be set aside; else the outcome a try would end in. An
  agent started with words waits for `ready` ([agents](../modules/agents/agent-tabs.md) "First words").
- **`agentRest`** reads the same scanner once it has settled: `rests` (idle, input box on screen and empty,
  nothing set aside), `draft` (a text in the box or set aside, or input within the last 250 ms),
  `background` (the turn is over, work it started is not), `busy` (anything else, an agent that is gone
  included). "Finish and close session" asks it before it closes a tab ([documents](./documents.md) §"Comments").
- **`interruptAgent`** (`main/agent-interrupt.ts`) ends the turn of the agent in front with Esc
  (`INTERRUPT_KEY`), only while the scanner reads a turn — `working`, or waiting at a `permission` or
  `question` prompt — after a message handed over within 1.5 s has shown (`sending`). It answers once the
  scanner reads the agent at its prompt: `interrupted`. A turn still read after 1.6 s (`REPRESS_MS`) gets
  another press, at most `MAX_PRESSES` (3) in all; after 5 s (`INTERRUPT_WAIT_MS`) the answer is
  `working`. Nothing pressed: `idle` (idle, or the input box under the idle title), `waits` (any other
  wait, or a turn that turned into one), `exited`, `no-agent`. Text in the box afterwards that was not
  there before (Claude Code's unanswered message, put back) is cleared with two presses 150 ms apart, the
  user's input held, when the box was empty and on screen before the first press and Pomade's last
  `submitMessage` of `send` came after the user's last input to the term; the call then waits up to 1.5 s
  for the scanner's idle.
- **What programs ask about the theme** main answers itself (`pomade-kit/terminal-theme`), with a view or
  without, as it reads the output and before it broadcasts it; the view drops its own answer to the same
  (`answeredByThemeTalk`). Text, background and cursor colour: `OSC 10 / 11 / 12 ; ?`
  (`--text`, `--panel-raised`, `--accent`, or what a program set since the last change of the theme). Dark
  or light: `CSI ? 996 n` → `CSI ? 997 ; 1 n` (dark) or `; 2 n` (light). `CSI ? 2031 h` asks for that report
  each time the theme's base changes; `CSI ? 2031 l`, a full or soft reset (`ESC c`, `CSI ! p`) and the end
  of the program end it. The report goes only to the foreground process group that asked, so never to a
  shell. These writes are no input: `submitMessage` neither holds them nor counts them as typing.
- `setTab` is sent on every change of the tab a term runs in (creation, hydration, relaunch,
  cross-project move); main uses it to name the tab in `agentTab.exited`.

## `pty` — events (per terminal unless noted)

| Event | Payload | Subscription | Meaning |
|---|---|---|---|
| `pty:data` | `{ termId, data }` | `onData(termId, cb)` | output; appended to the ring before broadcast |
| `pty:exit` | `{ termId, exitCode }` | `onExit(termId, cb)` | the pty process ended |
| `pty:busy` | `{ termId, busy }` | `onBusy(termId, cb)` | a foreground command started (exec marker) / ended (next prompt) |
| `pty:cwd` | `{ termId, cwd }` | `onCwd(termId, cb)` | the prompt reported a **different** directory |
| `pty:exec` | `{ termId, command, agentLaunch }` | `onExec(termId, cb)` | a command ran; `agentLaunch` = it matched the roster (the same match as `pty:agent-start`) |
| `pty:agent-start` | `{ termId, agentId, agentName, command, cwd }` | `onAgentStart(termId, cb)` | a roster agent started at the shell; `cwd` = the realpath of the launch dir |
| `pty:agent-exit` | `{ termId }` | `onAgentExit(termId, cb)` | the agent ended, the shell lives on (prompt after a matched exec) |
| `pty:agent-state` | `PtyAgentState` | `onAgentState(cb)` (global) | the agent's live state changed |
| `pty:attention` | `{ termId }` | `onAttention(termId, cb)` | the terminal wants the user |
| `pty:session-id` | `{ termId, sessionId, forkedFrom? }` | `onSessionId(termId, cb)` — `cb(sessionId, forkedFrom \| null)` | a bind window resolved, or an explicit adopt; `forkedFrom` = the parent a new transcript records |
| `pty:session-unbound` | `{ termId }` | `onSessionUnbound(termId, cb)` | a bind window closed with no uniquely attributable id |

- **Agent detection.** An exec whose first word matches the visible roster
  (`agent-service.matchAgentCommand`) starts an agent; the prompt that follows ends it. Repeatable.
  The typed launch of an agent pty also raises `pty:agent-start`.
- **Live state.** At the agent start main builds the kit's `AgentStateScanner` (provider codex for a
  codex entry, else claude) at the term's size, broadcasts `idle`, then every change: `working`;
  `waiting` → `needs-you`, but `idle` when it is the agent's own prompt with the user's unsent text in it
  (`draft`); `idle` / `unknown` → `idle` (`readAgentState`, `shared/git-branches.ts`). `turnEnded: true` comes with
  the state in which a turn the agent worked on is over — a prompt on the way does not end it; the renderer
  notes there whether the end was seen (`modules/agents/turn-seen.ts`). Disposed when the agent ends.
- **Attention** (`pty:attention`) is raised by a second scanner (`AttentionScanner`, from
  `pomade-kit/scanners`) on a standalone BEL outside any OSC, an OSC 9 / 99 / 777 notification
  (never an OSC 0/1/2 title or a 7879 marker), a **natural** pty exit (a requested kill never raises
  it), and the end of a foreground command that ran ≥ 2 s (`LONG_COMMAND_ATTENTION_MS`). The raw BEL
  still reaches xterm. An agent's **turn end** raises it too: the live-state scanner reading
  `working`, then `idle` or `waiting` — the agent's own notification byte is not relied on.
- The renderer subscribes the state-transition events (`onAgentExit`, `onAgentStart`,
  `onSessionId`, `onSessionUnbound`, `onExec`, `onCwd`, `onAttention`) in `terminals-store`, keyed by
  termId, so a transition lands whether or not the pane is mounted. Panes subscribe only
  xterm-facing events (`onData`, `onExit`, `onBusy`, their own `onCwd`).

## Session attribution

Main `session-watcher.ts` is a per-tab **confirmer**, never a guesser. It reads provider stores
read-only:

- claude family (built-in `claude` and folder agents): `<configDir>/projects/<encodeCwd(cwd)>/<id>.jsonl`;
- codex: `<configDir>/sessions/**.jsonl` (bounded walk), id and cwd from line 0's `session_meta`.

Store routing is by roster `kind` (`codex` ⇒ codex, else claude). The built-in entries honour
`CLAUDE_CONFIG_DIR` / `CODEX_HOME` before `~/.claude` / `~/.codex`.

- A **first-prompt submit** in an agent tab (genuine keystrokes only — `xterm.onKey` and the DOM
  `paste` listener, never `onData` or output) calls `armSessionWindow(termId, { mode, submitAt })`,
  opening a bidirectional ±`SESSION_BIND_WINDOW_MS` (30 s) window on that tab's store.
  `await-new` (fresh session, a clear, a fork): a new transcript born inside the window, never one
  older than the tab's agent.
  `adopt-existing` (in-session `/resume`): an existing transcript growing in the window — one written
  between the submit and the store's first listing counts, by its mtime — or the
  explicit `resumeId` validated on disk and adopted at once. Command vocabulary:
  `AGENT_SESSION_COMMANDS` ([types](./types.md)), read by `agent-commands.ts#matchSessionCommand`.
- A **clear or a fork** calls `expectNewSession(termId, at)`. It binds nothing. The next `await-new`
  window takes no transcript older than `at`, and also reaches those born within
  `SESSION_BIND_WINDOW_MS` after `at`, however long ago that was: one the message was written into, that
  no other tab's command can have made ([session-attribution](../modules/agents/session-attribution.md)
  "After a clear or a fork"). A bind, or an agent's exit, ends it.
- An `await-new` bind reports the parent the new transcript records as `forkedFrom`: claude — the
  first message line's `forkedFrom.sessionId` (`claude-transcript.ts#readClaudeHead`, a `/branch`
  copy); codex — line 0's `session_meta.forked_from_id` (`codex-rollout.ts`). A claude transcript
  whose first message carries a `sessionKind` (a background session — the copy claude's `/fork`
  starts) is never an `await-new` candidate. Decided heads are cached per file.
- Disambiguation: an ownership registry keyed by (store dir, id) — an owned id is never a candidate;
  retired ids (released this run) are never `await-new` candidates but stay adoptable; submit order
  pairs waiting tabs with transcripts per store. Refusals, all → `pty:session-unbound`: submits closer
  than `SUBMIT_TIE_MS` (750 ms); a window expiring empty; after a clear or a fork, two transcripts the
  message may have gone into, or a message that went into the old session.
- `claimSession` seeds ownership for a manual bind (the renderer validates the id first). A resume
  command at the exec marker (`--resume <id>` / `<cmd> resume <id>`) is claimed too.
- **`resumeSessionId` writers** (and nothing else): a window bind (`handleSessionId`), the launch
  resume extraction (`handleAgentStart`), the validated manual bind (`bindSessionManually`), and the
  `/exit` downgrade (clears it). A restored, never-revived tab round-trips the field unchanged.

## Revive and scrollback

- **Sticky payloads.** A project that is never opened round-trips `.pomade/state/<projectId>.json`
  and its scrollback files byte-identical across app runs. Only a live pty signal in a tab may
  overwrite its payload; a revive swaps `termId`, confirms `status`, and (agents) records the resume
  command it launched.
- **Revive on project open** (`terminals-store.reviveProject`): a tab restored with persisted
  `status: 'live'` whose pty is gone gets a fresh pty — an agent with `resumeSessionId` (validated
  on disk against `cwdAtLaunch`) runs `buildAgentCommand(agent, id)`; an agent without one, whose
  roster entry is gone or whose id the disk cannot back becomes `status: 'dead'` (id kept); a
  terminal gets a plain shell at its cwd with `presetInput: lastExec` (never re-running
  `lastCommand`). Persisted `dead` stays dead. Revive raises no attention.
- **Revive in a popup**: a pending tab whose pane a popup over an app's screen lends
  (`pane-lend-store`) is revived alone, by the same rules, when the lend lands — or, lent before its
  pane's check marked it, by `reconcile`. Its project's later open finds nothing left to do for it.
- **`lastExec`** is never pre-typed when its byte length equals any of `EXEC_MARKER_CAPS` (possibly
  cut) or it contains CR/LF.
- **Snapshots** — `<workspace>/.pomade/state/scrollback/<tabId>`, raw bytes, atomic writes,
  `pty-manager` owns the contents. A key that is not `^[A-Za-z0-9_-]{1,128}$` is refused (the term
  does not snapshot). A keyed term snapshots only while no agent runs in it (a launch `command`
  starts it non-snapshotting until that command's roster match resolves: no agent ⇒ it snapshots
  from then on, ring included; an agent start stops it and deletes the file; the `/exit` downgrade
  resumes it). `forgetSnapshot` drops the term's key, so nothing turns snapshotting back on. Persisted content = restored base + this run's ring, trimmed to `RING_MAX`; the
  divider (`\r\n` + dim `──── session restored ────` + `\r\n`, SGR only) is added at replay, never
  written. Cadence: 2 s idle (`SNAPSHOT_IDLE_MS`), at most 12 s after the first unsaved byte; a
  natural exit flushes at once; a requested kill writes nothing; quit and workspace teardown flush
  synchronously first. `gcSnapshots()` (boot and workspace ready) deletes every snapshot whose key
  is no tab id (`openTabs` ∪ `reopenStack`) in any state file.
- **Attach paint.** A pane calls `replay`, queues live `pty:data` until the paint is parsed (trimming
  the overlap), suppresses its `onData → pty.write` forward while xterm parses the paint (replies to
  recorded queries never reach the shell), then resets input modes in xterm only and leaves an
  alternate screen it was stranded in.

## `agents`

```ts
roster(): Promise<AgentInfo[]>
setCommand(agentId: string, command: string): Promise<AgentInfo>
sessions(agentId: string, cwdAbs: string): Promise<SessionRecord[]>
validateSession(agentId: string, cwdAbs: string, sessionId: string): Promise<boolean>
projectSessions(projectId: Id): Promise<ProjectSession[] | null>
sessionReport(sessionId: string): Promise<SessionReport | null>   // { app: string | null; page: AppPage | null }
sessionRun(sessionId: string): Promise<SessionRun | null>   // { job: string | null }
```

- `roster` — when the agents app (`pomade-agents`) is serving, its `roster.list` (1500 ms,
  validated whole by `checkRosterList`) is the roster and is remembered; otherwise the folder scan
  (built-in `claude`, `codex`, and `<workspace>/Agents/<name>/` folder agents with
  `configDir = Agents/<name>/`). An app entry maps to `kind: 'codex'` for provider codex, `'claude'`
  for id `claude`, else `'custom'`; `modes` default to `providerModes(provider)`.
  `.pomade/agents.json` overrides (`commands`, `hidden`) apply to the folder scan only; an app's
  entry keeps the command it names, and an agent the app leaves out is hidden. `resolved` comes
  from an interactive login-zsh `whence` of the command's first word. The pty data path uses the
  remembered roster and never waits on an app.
- `sessions` — session scan (for Session history), read-only. `validateSession` — the transcript exists for that cwd
  (claude: one stat; codex: bounded walk matching id + cwd). Both match `cwdAbs` under its realpath and
  under its logical path.

- `projectSessions` (`main/agent-sessions.ts`, `shared/project-sessions.ts`) — the project's sessions from the agents app's
  `sessions.list` (1500 ms; a timeout silences `sessions.list` alone for 10 s, one of any other
  call silences it too), the last active first:
  `{ id, agentId, title (name, else first message) | null, status | null, cwd | null, at, reported: SessionReport | null }`. Main keeps a copy and asks for the
  changes since it. Left out: a session Runner started (`record.startedByRunner`), one without a record (it
  cannot be told), one the app hides as empty, and an id that is not `[A-Za-z0-9][A-Za-z0-9._:-]{0,127}`. Null: the app is absent, did
  not answer in time or answered malformed.
- `sessionReport` — what the app that runs a session told the agents app of it, `reported` in the same answer: `app` its
  id, `page` checked with the kit's `checkAppPage`. Kept for every session, also one `projectSessions` leaves out.
  `null`: no app is known to run it, or the agents app sends no `reported`. A malformed report still counts as one, with
  `app` or `page` null. Without an answer now, main's copy speaks; with no copy either, it rejects while the agents app
  does not respond, and is `null` when that app is absent or has no such method.
- `sessionRun` — the session runs now outside agent tabs: the entry of `sessions.liveIn` for `/` with its id and a `source`
  other than `tab`; `job` the Runner job's name. A closed tab that the agents app still lists is a `tab`, so it holds
  nothing. `null`: nowhere, or no answer.

## Agent tabs on the Host API

`agentTabs.list · setTitle · focus · launch · resume · sendText · close · interrupt` (capabilities `agentTabs.read`,
`agentTabs.write`, `tabs.open`; app-facing contract: `docs/HOST-API.md` §4 `agentTabs`). Main
(`host-api-data.ts#callAgentTabs`) parses with the kit's `parseAgentTabsParams`, checks a launch or
resume `cwd` is a folder (outside the workspace's `.pomade`, or in a git worktree under
`.pomade/worktrees`: `host-api-fs.ts#requireAgentFolder`), and delegates; the renderer (`modules/agents/agent-tab-calls.ts`) serves:

- `list` — every agent tab, the Workspace project first, then Projects panel order (`agentTabInfo`: `exited` for a dead
  tab or a term from an earlier run; `sessionId` null while `unbound`; title source `user` /
  `app` / `default`). Unknown project → `not-found`.
- `setTitle` — `null` = the roster name in italics (`unnamed: true`), a string = `appTitled: true`;
  either clears `renamed`.
- `focus` — shows the project and activates the tab.
- `launch` — `startAgent(project, agent, undefined, { cwd, mode, model, effort, prompt, background })`; unknown agent or
  unresolved command → `not-found`, unknown mode → `invalid-params`, a `model` for a codex agent whose
  command names one (`commandNamesModel`) → `invalid-params`.
- `resume` — an unknown `mode`, or a `model` for a codex agent whose command names one → `invalid-params`;
  a live tab already bound to that agent and session is focused and returned; else the session is
  validated, a bound tab looked for again, and a pending tab of an earlier run on it revived
  (`reviveSessionTab(agentId, sessionId, { mode, model, effort })`), focused and returned; else the session
  is resumed in a new tab (`startAgent(project, agent, sessionId, { cwd, mode, model, effort, background,
  crewmate })`); mode, model and effort are each the call's, else the tab's stored `agentMode`, `model`,
  `effort`; what it ran with is stored on the tab.
- A tab that `launch`, `resume` or `tabs.openTerminal` opens keeps the calling app's id (`TerminalTab.startedByApp`)
  until its agent exits.
- `crewmate: true` on `launch`, and on a `resume` that opens a new tab — the tab is stored with
  `TerminalTab.crewmate` (`startAgent(…, { crewmate })`; a tab `resume` returns or revives keeps its own), kept
  through a restart and a revive, cleared when its agent exits: its dot is left out of the project's count
  (`tabAttentionCounts`), and the quit confirmation counts it while its agent's live state is `working`.
- `groupId` on either (T-403) — the tab is opened under the group's tabs key (`groupTabsKey`) in a
  project-shaped home (the workspace root, every agent offered), always in the background and never active;
  `pty.create` and `pty.setTab` get `__workspace__` as its project (`publicProjectId`). A restored one is
  revived at its pane's `reconcile`; its agent's exit or its shell's end closes the tab.
- `background: true` on either — neither the project nor the tab is activated
  (`modules/agents/background-start.ts`); the new tabs stand right of the active tab in the order the calls
  reached the renderer (each takes its place before its first await); a bound tab is returned unfocused, and a restored tab that holds
  the session and waits for its project's open is revived in place (`reviveSessionTab`).
- `sendText` (`modules/agents/agent-tab-send.ts`; `typeTextToAgent` is the same with `how: 'type'`, for text left
  unsent) — waits for every project's tabs to be restored, then
  tries `pty.submitMessage` until it is sent: for up to 3 s while the agent is only not ready
  (`no-agent`, `no-input`, `typing`), never later than 7 s after the call, so nothing is typed after a
  socket client's 10 s timeout. Before each try it checks the tab (gone → `not-found`; a terminal or dead
  → `exited`) and the named session (`resumeSessionId`, not `unbound`, and not `isSessionUnsure`:
  a clear, fork or resume not bound yet → `other-session`). One queue per tab. A sent text goes through
  `handleSubmit` like the user's prompt.
- `close` (`modules/agents/agent-tab-close.ts`; main delegates it with the caller's `appId`) — waits for the tabs
  to be restored like `sendText`; no agent tab by that id → `unknown-tab`; `startedByApp` ≠ the caller →
  `not-yours`. A tab whose agent runs (live, state not `exited`) is read with `pty.agentRest` (`closeRefusal`:
  `rests` closes, `draft` → `draft`, `background` → `working` — closes with `endBackgroundWork` —, `busy` →
  `needs-you` in that state, else `working`); an idle tab read `busy` is read again every 100 ms for up to 2 s. The tab is read again after
  each await. The close is `tabsStore.closeTab`, the path of the user's confirmed ×: the reaper kills the PTY.
- `interrupt` (`modules/agents/agent-tab-interrupt.ts`; main delegates it with the caller's `appId`) — the checks
  of `close` up to the agent; a tab whose agent does not run → `exited`. Then `pty.interruptAgent` (`idle` →
  `idle`, `waits` → `needs-you`, `exited` and `no-agent` → `exited`, `working` → `working`); after
  `interrupted` it waits up to 1 s for the tab's state to follow — `idle`, or `needs-you` while `pty.agentRest`
  reads a draft (a text the scanner cannot tell from a dialog's option, as "1. …" in codex).

`agentTab.changed` is published from the renderer (`events.platform`) for every change of the tab
set, a session, title, state, project or `seen` — that last in an event of its own ([events-and-notices](./events-and-notices.md)). A
`session` change carries `session: { cause, previousSessionId }` (`modules/agents/session-cause.ts`):
the terminals store notes the cause for the session it is about to bind — `bindCause(trigger,
forkedFrom, hadSession)` for a window bind, where the trigger is what armed the window (`launch`,
the typed `clear` / `fork` / `resume` command, or a `retry`); `resume` for a resume launch's
claim; none for a manual bind — and the diff takes it when that session reaches the list
(`unknown` when none was noted for it, and always when the session becomes `null`).

## `attached` — tabs on sessions an app's keeper holds

```ts
open(tabId: Id, session: SessionRef, cols, rows): Promise<void>   // follow; a followed tab is re-attached (fresh snapshot)
close(tabId): Promise<void>                    // detach; the session runs on
input(tabId, data) · paste(tabId, text) · resize(tabId, cols, rows)
stop(tabId): Promise<void>                     // the keeper ends it as stopped-by-you; rejects when not connected
action(session: SessionRef, action: string, projectId: Id): Promise<void>   // attachedTab.action to the owning app only
onEvent(tabId, cb: (e: AttachedEvent) => void): () => void                 // EV 'attached:event' (AttachedEventPayload)
```

- Main `attached-terminals.ts`: one kit `followSession` per tab (`app: 'pomade'`, role `viewer`) on
  `<userData>/run/keepers/<appId>.sock` (folder created 0700), reconnecting after keeper updates and
  restarts. Every keeper message is broadcast as `attached:event`. Live output and deltas run
  through an `AttentionScanner`; a live exit with reason `exited`, `crashed`, `time-limit` or
  `lost-in-keeper-crash` is attention too, never the exit of a session that ended before the attach.
- `AttachedState` is the kit's `FollowState` plus `{ kind: 'app-removed' }` and `{ kind: 'app-disabled' }`: main sends one (as a
  `state` event) for a tab whose app the registry does not know, or the user disabled — at `open` (after the first scan)
  and on every registry change — and stops following that tab's session; when the app is back (installed,
  linked or enabled again) the tab follows its session again.
- The header's status chip is `attachedStatus(state, info, owner, everAttached)`
  (`attached-status.ts`): the connection's state, else the exit label, else the owner's
  `SessionInfo.status` while the session runs (set and cleared through the keeper's `spawn` /
  `update`; the keeper clears it at the end), else "Running".
- `input` carries only what the user caused (keystrokes, mouse, focus) — the keeper answers the
  program's terminal queries, those about the theme included
  (with the theme its app told it last; none told, none answered).
  `paste` is bracketed by the keeper when the program asked.
- `tabs.openAttached` (Host API data method, capability `tabs.open`, delegated): an open tab on the
  same reference in the target project is focused (a given title replaces its title, `renamed:
  true`), else a new tab opens right of the active one.
- With-Pomade and always-on backends get `POMADE_KEEPER_SOCKET` in their environment; commands do not.

Tickets: E-005, E-011, E-020, E-022, E-025, E-033, E-034, P-018, T-044, T-113, T-114, T-115, T-116, T-123, T-128.
