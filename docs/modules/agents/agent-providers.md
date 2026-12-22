---
doc: docs/modules/agents/agent-providers.md
audience: engineers, product
holds: how Pomade learns an agent finished its turn or asked something (the attention event) — the scanned signals, the per-provider checklist (Claude Code, Codex CLI) with each one's interrupt key and background work, the template for a new provider
kind: reference
---

# Agent providers — turn-end notification integration

**Module:** `agents` · **Code:** `src/main/pty-manager.ts` (`childEnv`, `create`), the scanners in
`pomade-kit/scanners` (`AttentionScanner`, `MarkerScanner`, `AgentStateScanner`) · **e2e:**
`attention.spec.ts`, `terminals.spec.ts`

Pomade owns every PTY, so it detects that an agent finished its turn or paused for a
permission prompt (the attention event) by scanning the PTY output stream for the notification bytes agents emit. Pomade
PTYs **masquerade as Apple Terminal**: `childEnv()` sets `TERM_PROGRAM=Apple_Terminal`
(`TERM_PROGRAM_VERSION=453`) and exports `POMADE=1` so scripts and agents can still detect the real
host. Under this identity the built-in agents emit their turn-end signal with no flags, so Pomade
injects **no** flags into launch commands and **no** wrapper functions into shells. Truecolor is
unaffected (CLIs key color depth off `COLORTERM`, which passes through).

This doc is the per-provider checklist. **Adding a new agent provider is not done until it has a
filled-in section here.** Copy the template at the bottom.

## What Pomade detects (all providers)

`pty-manager.ts` runs three output scanners from `pomade-kit/scanners` over every terminal's output:
`MarkerScanner` (the shim's OSC 7879 markers → busy, cwd, exit status, agent start/exit),
`AttentionScanner` (the signals below) and, while an agent runs in the shell, `AgentStateScanner`
([agent-tabs](./agent-tabs.md)). Their recognition rules and unit matrix live in the kit; Pomade wires the events.
Pomade raises a per-terminal `pty:attention` event on any of:

- an **agent's turn end**: `AgentStateScanner` reads the agent going from working to idle, or from working
  to waiting (a permission prompt or a question). This is the turn-end signal for Claude Code, which sends
  no bell of its own in Pomade's terminals; a second event on a tab that already has its dot changes nothing;
- a **standalone BEL** (`0x07`) that is not an OSC terminator;
- an **OSC 9** (`ESC ] 9 ; … BEL`, iTerm2 style), **OSC 99** (kitty), or **OSC 777** (urxvt / Ghostty
  / WezTerm style) notification sequence;
- a **natural PTY exit** (the process died / the user typed `exit`) — a requested kill (tab close,
  bulk-stop, quit, workspace switch) does **not** count;
- a **long foreground command finishing**: the shim's busy→idle transition when the command ran
  ≥ 2 s — plain terminals emit no turn-end byte, so `sleep`, builds and tests would otherwise end
  silently. Instant commands never fire.

It deliberately does **not** fire on **OSC 0/1/2** window/icon **title** sequences (which also end in
BEL) nor on Pomade's own **OSC 7879** shim markers. The raw bytes still pass through to xterm.js, so
the visible terminal keeps its own unobtrusive bell.

The renderer sets the terminal's tab as unread (the red dot) unless it is the active tab of the
active project. The project's red Projects panel counter is a **live count of its unread tabs**, so it
reflects those dots — including unread tabs in the project you are in — and does not reset when you
open the project (it ticks down as you read them). See [panes-and-lifecycle](../terminal/panes-and-lifecycle.md)
"Attention".

## Evidence for the masquerade

Real CLIs, real turns, in a PTY harness (probe-verified 2026-07-24):

- **claude** (2.1.350 to 2.1.355) under `TERM_PROGRAM=Apple_Terminal` sends no standalone BEL within
  169 s of a turn's end, with or without focus-out; its only BELs end window-title sequences. Its turn end
  is read from its screen (above).
- **codex** (0.145) → exactly **1 standalone BEL** at turn end while **unfocused**, with or without
  the `-c tui.notifications=true` flag and under either `TERM_PROGRAM` — its notifications are
  focus-gated (`tui.notification_condition` defaults to `unfocused`), not terminal- or flag-gated.
  Focused codex never bells, which is right: attention only matters for panes the user is not looking
  at. It needs xterm.js focus reporting (mode 1004), which codex enables and xterm.js supports.
- A manually launched agent in any Pomade terminal behaves like a button-launched one: there is no
  per-shell wrapper that a freshly opened terminal could miss.

---

## Provider: Claude Code (`kind: 'claude'`)

| Field | Value |
| --- | --- |
| Launch command (default) | `claude` |
| Turn-end signal | the agent-state reader: working → idle or waiting |
| Bell | none in current versions; a bell from a version that still sends one is taken too |
| Injected flags | none |
| Interrupt key | Esc (`agentTabs.interrupt`): ends a turn, and answers a permission or question prompt No; a message not yet answered comes back into the input box. At the empty prompt a second Esc opens the rewind; at the trust or consent screen Esc quits (captures of 2.1.356) |
| Background work | its footer counts the shells a turn left running ("· 1 shell"): `idle` with background work, which `agentTabs.close` keeps unless `endBackgroundWork`. Its tab closing (SIGHUP to the shell) ends them, a `nohup` one too (capture of 2.1.356, `claude-background-close`) |

**Immediacy.** The reader sees the turn end as the screen changes, so the dot comes at once; no `Stop` hook is needed.

**Verification steps.**
1. e2e (`e2e/attention.spec.ts`, "agent launch command carries no injected flags"): launch built-in
   `claude` (command overridden to an echo fixture) → the PTY command carries **no** `--settings` flag.
2. e2e ("manually typed claude/codex run unwrapped"): type `claude` in a Pomade terminal (a fake
   `claude` on PATH echoes its argv) → resolves as a plain `command`, argv clean.
3. e2e (`e2e/terminals.spec.ts`): a PTY child sees `TERM_PROGRAM=Apple_Terminal` + `POMADE=1`.
4. Manual: a real `claude` session in a **hidden** project → counter +1 (~60 s after turn end, or
   immediately with the Stop hook above); same after `/exit` then relaunch by typing `claude`; same in
   a freshly opened terminal.

## Provider: Codex CLI (`kind: 'codex'`)

| Field | Value |
| --- | --- |
| Launch command (default) | `codex` |
| Turn-end signal | standalone **BEL** at turn end (per `tui.notification_method: auto`) |
| What makes it appear | pane unfocused (`tui.notification_condition: unfocused`, default) — hidden/inactive panes qualify; xterm.js answers codex's focus-reporting query |
| Injected flags | none (codex ≥ 0.145; an older codex needs `-c tui.notifications=true` — put it in the `.pomade/agents.json` command if pinned to an old version) |
| Interrupt key | Esc (`agentTabs.interrupt`): ends a turn ("■ Conversation interrupted"), and cancels an approval prompt; a running command goes on as a background terminal. At the empty prompt a second Esc opens the transcript editor (captures of 0.153.2) |
| Background work | not read: a command it leaves running as a background terminal does not keep `agentTabs.close` from closing the tab; whether the close ends it is not tested |

**Verification steps.**
1. e2e: launch built-in `codex` (echo fixture) → the PTY command carries **no** `tui.notifications`
   flag.
2. e2e: type `codex` manually (fake on PATH) → plain `command`, argv clean.
3. Manual: a real `codex` session in a hidden project → counter +1 at turn end.

---

## Template for a new provider (MANDATORY before shipping the provider)

```
## Provider: <name> (`kind: '<kind>'`)

| Field | Value |
| --- | --- |
| Launch command (default) | <command> |
| Turn-end signal | <BEL / OSC 9·99·777 / none — exit-only> |
| What makes it appear | <terminal identity, focus state, config default — the condition that triggers emission under Pomade's Apple_Terminal masquerade> |
| Injected flags | <normally "none"; if the tool CANNOT emit under the masquerade, the flags its roster command must carry> |
| Interrupt key | <the key that ends a turn, what it does at each prompt and at the empty prompt — captured> |
| Background work | <how its screen shows work a turn left running, if at all, and whether closing its tab ends it — captured> |

**Why it works.** <settings schema, defaults, which channel, probe evidence>

**Verification steps.**
1. e2e: <launch-command assertion>
2. Manual: <real session in a hidden project → counter increments at turn end>
```

Checklist for the new provider:
- [ ] Probe the real CLI under `TERM_PROGRAM=Apple_Terminal` (spawn in a PTY, run a real turn, scan
      for BEL / OSC 9·99·777; send `ESC [O` focus-out after launch — focus-gated tools suppress
      notifications while focused).
- [ ] If it emits nothing flag-free, put the enabling flags in the roster command
      (`.pomade/agents.json`) — Pomade injects no flags into launch commands.
- [ ] Confirm the attention scanner detects the emitted bytes (BEL / OSC 9·99·777); if it emits
      something else, extend the scanner and note it under "What Pomade detects".
- [ ] Fill in a section above and add e2e coverage to `e2e/attention.spec.ts`.

Tickets: E-011, P-018.
