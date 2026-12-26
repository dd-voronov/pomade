---
doc: docs/modules/agents/session-attribution.md
audience: engineers, product
holds: how a tab learns which agent session it holds — prompt-gated, tab-owned session-id capture, the per-tab state machine, disambiguation, resume hardening, the Unbound UI
kind: reference
---

# Session attribution — prompt-gated, tab-owned session-id capture

**Module:** `agents` · **Code:** `src/main/session-watcher.ts` (the confirmer), `src/main/claude-transcript.ts` +
`src/main/codex-rollout.ts` (what a transcript says about its origin),
`src/main/pty-manager.ts` (launch signal + IPC), `src/renderer/stores/terminals-store.ts` (the
(re)bind cycle), `src/renderer/modules/terminal/useXtermSession.ts` (keystroke signals —
`attachGenuineInput`), `src/renderer/modules/terminal/UnboundPopover.tsx` +
`src/renderer/layout/TabStrip.tsx` (⚠️ UI) · **e2e:** `session-capture.spec.ts` (clear, `/branch`, claude `/fork`),
`session-capture-sticky-resume.spec.ts`, `session-bind-no-pane.spec.ts`, `revive.spec.ts`,
`session-unbound-ui.spec.ts`, `app-agent-tabs.spec.ts` (a pause after a clear or a fork) · **unit:**
`session-watcher.unit.test.ts` (every case below, on a made-up clock)

## The principle

Pomade never *infers* which tab a session id belongs to from timing — it drives attribution from
signals it **owns**: every keystroke is routed to a specific tab's PTY, so Pomade knows which tab the
user prompted, `/clear`ed, or exited. The provider's on-disk store only *fills in the id value* for a
tab a user action already identified. When it is ambiguous, Pomade **refuses to bind and marks the
tab ⚠️ Unbound — never guesses** (a wrong bind feeds a wrong `--resume`, which appends the user's
input to another session's transcript: real corruption). PTY output plays no part in attribution —
TUIs stream constantly.

## Per-tab state machine (agent tabs)

- **Spawned** — agent CLI launched in the tab's PTY (button OR typed command; both flow through the
  zsh shim's exec marker). No id, nothing watching.
- **AwaitingId** — the user submitted a **first prompt** → a bounded, **bidirectional** ±window
  (`SESSION_BIND_WINDOW_MS`, 30 s each way, the one named tunable in `shared/types.ts`) opens on this
  tab's expected store. The window never takes a transcript born before the tab's agent started. After
  a clear or a fork it takes none born before that command, and it also reaches those born within 30 s
  after it, however long ago that was ("After a clear or a fork").
- **Bound(id)** — a qualifying transcript was uniquely attributed → `resumeSessionId` +
  `bindState: 'bound'` persist immediately.
- **Unbound** — the window closed with nothing uniquely attributable (nothing appeared, or a true
  sub-second submit tie forced a refusal). The tab keeps working and shows the clickable ⚠️ mark; the
  only consequence is no auto-resume after a restart. Any later submit while the tab has no trusted
  id re-enters AwaitingId; `/clear`, exit-and-restart and manual entry also recover.
- **Resuming** — a relaunch or revive whose command carries `--resume <id>` (or `codex resume <id>`)
  **claims** that id at the exec marker (deterministic, windowless) and lands Bound.
- **→ plain Terminal** — the agent's foreground process returns to the shell (`/exit`, crash,
  Ctrl-C/D — the exec→prompt marker pair): the tab reverts to a terminal and its whole agent triple
  is cleared.

## The signals (all owned; none vendor-flag-dependent)

1. **Launch** — the exec marker names the agent (roster first-word match) and its **cwd-at-launch**
   (canonicalized with `realpath`, because the shim reports zsh's LOGICAL `$PWD` while CLIs key their
   stores on the physical `process.cwd()`). A `--resume <id>` / `codex resume <id>` argument claims
   the id on the spot.
2. **First-prompt submit** — detected on the genuine-input path only: `xterm.onKey` plus the
   capture-phase DOM `paste` listener; **never** `onData` (terminal auto-replies, mode-1003 mouse
   reports) and never PTY output. Best-effort line tracking: printable keys and pasted text append,
   Backspace trims, Esc/Ctrl+C/Ctrl+U discard, Shift/Alt-Enter is a newline; submit = plain Enter on
   a non-empty line. Imperfect detection degrades gracefully: a false window is harmless, a missed
   one resolves to Unbound. A prompt Pomade types for an app arms the window the same way: a launch
   prompt (`agentTabs.launch`, in front or in the background) and a text sent to a running agent
   (`agentTabs.sendText`, with its first line; [agent-tabs](./agent-tabs.md) "Send text").
3. **Session commands** — the per-agent vocabulary (`AGENT_SESSION_COMMANDS` in `shared/types.ts`,
   data not code), read off the submitted line by `agent-commands.ts#matchSessionCommand`: a line
   is a command when it equals it or is `<command> <argument>`. Claude and folder agents: clear =
   `/clear` · `/reset` · `/new`, fork = `/branch`, resume = `/resume`. Codex: clear = `/clear` ·
   `/new`, fork = `/fork`, resume = `/resume`. A clear or a fork is noted in main with its time
   (`pty.expectNewSession`) and re-enters AwaitingId at the *next* submit expecting a **new** transcript (the typed command is what the tab's session-change cause
   reports — [agent-tabs](./agent-tabs.md) "How the cause is derived"); in-session `/resume` is its
   own mode — it **adopts an existing** transcript (an explicit `<id>` argument validated on disk at
   that very submit, or the existing file that starts *growing* at the next submit). The last-known
   id is **kept** until a rebind succeeds (a restart in the gap resumes the pre-clear session — the
   best-known state). Claude's own `/fork` is not in the vocabulary: it copies the conversation into
   a background session and the tab keeps its session (see "Disambiguation").
4. **Session end** — process lifecycle (exec→prompt pair), not the `/exit` keystroke: revert and
   clear the triple. The agent's farewell line stays in scrollback as the manual-entry copy source
   and survives a restart for every agent tab launched or upgraded in this run
   ([panes-and-lifecycle](../terminal/panes-and-lifecycle.md) "Scrollback that survives a restart").

## After a clear or a fork

Claude Code writes the new transcript at the command, about 0.6 s after it; Codex is taken to write it at
the next message. The user may send that message at any time later. The session is still bound only at that
message, from the time main noted for the command (`session-watcher.ts#resolveCommanded`):

- **A transcript that was there before the message** is bound when all of these hold: it was born after
  the command, within 30 s of it (or within 30 s before the message); **the message was written into it**
  (its mtime is not older than the submit); no other tab's command can have made it; no second transcript
  passes the same test; and the session the tab leaves was not written to since the message. Pomade decides
  1.5 s after the message (`MESSAGE_WRITTEN_MS`), once the agent has written it down. Two such transcripts,
  or a write to the old session, → Unbound.
- **A transcript born after the message** is bound as at a first message, unless one of the kind above is
  there or the old session was written to since the message.
- **Whose command made a transcript.** Of two tabs' commands in one folder, the later one before the birth
  did. Commands closer than 2 s (`COMMAND_FILE_MS`), or a command that close to another tab's message,
  cannot be told apart → refused. Every command of the run is remembered, also after its agent quit, so
  a cleared session nobody wrote in yet goes to no neighbour.
- **A command that did not run** (typed into a dialog, refused): the message lands in the old session, so
  nothing else is taken → Unbound, with the old id kept.
- **A second clear or fork** replaces the first: only what was born after it counts. An agent that quit and
  was started again in the tab starts from its own launch. An in-session `/resume` ends the wait.
- **A retry** after an Unbound still looks for the command's session and reports the command as the cause.
- **Clock and restarts.** All times are the Mac's clock, so sleep changes nothing. A clock set back between
  the command and the message leaves the tab Unbound. A restart of Pomade resumes the old session, where the
  agent then is.

## Disambiguation (one store, many tabs)

- **Ownership invariant.** An id bound or claimed to one term is never a candidate for another while
  the ownership stands. Cross-project tabs on the same cwd are covered: the registry is keyed on
  (store dir, id) in main, across all projects. `/resume <id>` of a transcript another live tab owns
  is refused — the resuming tab goes Unbound — rather than double-binding one id.
- **Retired ids.** An id whose ownership was *released* this run (a clear or a fork orphaned it, its PTY died)
  is never an `await-new` candidate again — it is a known previous session, not anybody's new one —
  but stays adoptable *explicitly* (in-session `/resume`, a launch claim, the manual bind).
- **No session older than its agent.** An agent creates its session at its first message, so a transcript
  born before the agent was started (main's time of the exec marker) is somebody else's. This needs no
  memory of earlier runs: every agent of this run started after the restart, every session of an earlier
  run was born before it.
- **Submit-order pairing.** The AwaitingId tabs of a store form a queue by submit time; a new
  transcript binds the earliest still-open eligible window (files are born at first submission, so
  creation order follows submit order). Later submitters keep waiting for their own file.
- **Refusals at a first message:** two submits closer than `SUBMIT_TIE_MS` (750 ms) — pairwise alignment would
  be a coin flip — send every tied tab to Unbound. So does a window expiring empty.
- **Background starts.** Several agents started at once by `agentTabs.launch` with `background: true`
  would be tied submits. Pomade submits their prompts one after another per launch folder, each once
  the tab before is bound or unbound (10 s at most), so the submit-order pairing above gets distinct
  windows ([agent-tabs](./agent-tabs.md) "Background starts"). A submit the user or a launch in front
  makes in that folder meanwhile is not queued and can still tie.
- **Background sessions (Claude).** A Claude transcript whose first message line carries a
  `sessionKind` is a session Claude runs in the background — the copy its `/fork` starts, also daemon
  sessions. It is never an `await-new` candidate: the tab that typed `/fork` keeps its own session,
  and the copy never binds to it or to a neighbouring tab whose window it falls in. The first
  message line (the first with a `uuid`; `mode`, `session-owner` and snapshot lines before it are
  skipped) decides, read once it is complete and cached per file (`claude-transcript.ts`). A
  transcript with no message line yet is read as neither background nor a fork: it stays a candidate
  and, if bound then, reports no parent.
- **Fork evidence.** A bind from an `await-new` window also reports the parent the new transcript
  records (`forkedFrom`): Claude — the first message line's `forkedFrom.sessionId` (the copied lines
  of a `/branch` transcript); Codex — line 0's `session_meta.forked_from_id`
  ([session-stores](./session-stores.md)). It travels with the bind (`pty:session-id`,
  [ipc-terminal](../../contracts/ipc-terminal.md) "Session attribution") to the cause an app hears.
- **Codex sub-agents.** A codex sub-agent's rollout is born inside its parent's turn, in the same
  cwd; it is never a candidate (line 0 marks it — [session-stores](./session-stores.md)). A codex
  candidate must also carry the tab's cwd in its `session_meta`.
- **Nothing is missed on disk.** The watcher polls the store (readdir + stat, every 1 s) while a
  window is open — it does not rely on file events, so a change macOS's FSEvents would coalesce or
  drop is still seen on the next tick, until the window binds or expires. With no window open nothing
  is polled, and a transcript appearing then belongs to nobody Pomade can identify. The codex walk is
  bounded (4 levels, 5 000 files). A missing store directory is the normal pre-first-message state,
  never an error. The watcher only reads: it never writes, renames or deletes session files.

## The persisted triple

`{ agentId (kind), cwdAtLaunch, resumeSessionId, bindState }` on `TerminalTab`, in
`.pomade/state/<projectId>.json`. `cwdAtLaunch` — not the live `cwd`, which every later `cd` moves —
resolves the store to watch, the store to validate against, and the directory a resume spawns in.
All fields ride the sticky-payload invariant: an un-revived tab round-trips them byte for byte.

## Resume hardening

On revive, an agent tab's persisted id is **validated** (`agents.validateSession`) against the store
keyed by its cwd-at-launch *before* anything spawns; an id the disk cannot back becomes an honest dead
pane with the id kept (Resume = the user's retry). Claim-known-first holds by construction: revives
claim at spawn, and windows only ever open on user submits — nothing can capture while a project sits
unopened.

## The ⚠️ Unbound UI

A clickable warning mark on a live unbound agent tab (`tab-unbound-<tabId>`, tooltip "Session not
identified — click to fix"), opening a popover (`unbound-popover`, title "Session not identified"):
**manual session-id entry** (field `Session id`, **Bind**; validated against the tab's expected store
— a nonexistent id is refused inline with "No session with this id in this tab’s store.", never
bound), **Ignore** (silences the mark for THIS unbound session only — runtime state in
`unbound-store`, cleared on the next bind), **Cancel** (keep the mark). Escape also closes it. See
[tab-strip](../tabs/tab-strip.md) for where it renders.

## Accepted residue (all → Unbound, never a wrong bind)

Two genuinely simultaneous fresh submits in one store (including a background start's prompt and
one the user makes in that folder at that moment); a background agent that writes no transcript within the window;
a session launched but never prompted (nothing
exists to resume); an agent launched by a path the exec marker cannot name (indirect script exec); a
clear or a fork within 2 s of another tab's command or message in the same folder; a clear the agent held
back until a long turn ended, so that its transcript is born more than 30 s after the command and more than
30 s before the next message; an agent that opens an older session without naming it on the command line
(`claude --continue`, the picker of `claude --resume`); an agent started before the clock was set back.

Tickets: E-025, T-113, T-127, T-327, T-382, T-385, pomade-agents:T-077.
