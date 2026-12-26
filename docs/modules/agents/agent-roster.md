---
doc: docs/modules/agents/agent-roster.md
audience: engineers, product
holds: the agent roster — discovery, per-project visibility, launch modes, command validation and mapping, launching and in-shell detection; how it is built
kind: reference
---

# Agent roster — discovery, per-project visibility, command mapping

**Module:** `agents` · **UI:** the "+" launcher's agent entries, the `!` badge, the `Map "…"` dialog
(`agent-mapping`), the project dialog's **Visible agents** field, the document context menu's
**New agent chat** · **Code:** `src/main/agent-service.ts`, `src/main/agent-check-core.ts`,
`src/renderer/modules/terminal/TerminalActions.tsx`, `AgentMappingDialog.tsx`, `agent-launch.tsx`,
`agent-commands.ts`, `src/renderer/modules/projects-panel/ProjectModal.tsx` · **e2e:**
`app-agent-tabs-absent.spec.ts`, `project-visible-agents.spec.ts`, `agent-check-slow-shell.spec.ts`
· **unit:** `agent-check-core.unit.test.ts`, `agent-commands.unit.test.ts`

## What it does

The roster is the list of agents you can launch from the "+" menu. Its owner is the **agents app**
(`pomade-agents`): when it is installed and answers, the roster is its `roster.list` — names,
commands, providers, session folders and launch modes ([HOST-API](../../HOST-API.md) §4 "Platform
reads of app APIs"). When the app is absent, not running, slow (1.5 s) or answers badly, Pomade uses
its own scan (PLATFORM rule 7): the built-ins **Claude** and **Codex**, always, plus **one agent per
`<workspace>/Agents/<name>/` folder** that contains a `CLAUDE.md` — Pomade's convention for
specialised Claude Code instances (they run with `CLAUDE_CONFIG_DIR` pointed at their folder). The
"+" menu asks again each time it opens. Each project chooses which agents it shows; each agent's
launch command can be remapped without touching your shell config.

## Discovery

- Built-ins `claude` / `codex` are always present in the scan (`kind: 'claude'` / `'codex'`). Their
  session stores are `$CLAUDE_CONFIG_DIR` / `$CODEX_HOME` when Pomade's own environment sets them,
  else `~/.claude` / `~/.codex`.
- The `Agents/` scan (`agent-folders.ts`) skips `_shared`, any folder whose name contains `template`, and a folder
  that holds a file `.app-folder`: an app keeps its own sessions there, as Crew in `Agents/Crew-agent/`. A folder
  shadowing a built-in id is ignored. Folder agents are `kind: 'custom'`, run the command named after
  the folder, and use the folder as their config dir — which is what surfaces their session history
  and resume exactly like the built-in claude (see [session-history](./session-history.md)).
- **From the app's roster**, an agent's provider decides its kind (`codex` → `codex`, the id
  `claude` → `claude`, else `custom`) and its session folder (`configDir`, default the provider's).
  While the app answers, its answer is the whole roster: each agent's command is the app's (the
  agent's `agent.yaml`), and an agent it leaves out is hidden. The overrides below apply to Pomade's
  own scan only.
- **App-shipped skills** are not linked to agents by Pomade: `pomade apps install` reports where each
  one is, and the user copies or links it into an agent's `skills/` folder
  ([app hosting](../core/app-hosting.md)).
- **Per-project visibility:** `Project.visibleAgents` (`['*']` = all) filters the "+" menu, the
  document context menu's agent list and Session history. It is set in the project dialog's
  **Visible agents** field (an **All agents** checkbox plus one checkbox per roster agent, an
  `unresolved` tag on agents whose command was not found), and by apps through `project.getAgents` /
  `project.setAgents`. The Workspace project shows all agents.
- **Modes.** Every agent has launch modes: the app's, else its provider's — **Normal** (no
  arguments) and **Full autonomy** (`--dangerously-skip-permissions`; codex
  `--dangerously-bypass-approvals-and-sandbox`). An app launching an agent names a mode
  (`agentTabs.launch`, [agent-tabs](./agent-tabs.md)); the "+" menu launches Normal.

## Command validation and the mapping dialog

Every roster build checks the agents' commands in **one** `zsh -ilc` — your *interactive login*
shell, so aliases and functions count. The command words travel as the shell's arguments (never
spliced into the script) and the shell prints one line per word with `whence`'s answer; a command is
checked by its first word (`codex --full-auto` ⇒ `codex`, the same word in-shell detection matches
on). Each word ends up **found**, **not found** (the shell answered "no"), or **unknown** (the shell
was slower than the roster's wait, timed out, or never reported):

- Only **not found** marks an agent unresolved. An unresolved agent shows a **`!` badge** (tooltip
  "Command not found — click to map") in the "+" menu; clicking it opens the **Map "name"** dialog
  instead of launching. Enter the command that actually starts the agent — it is checked the same
  way, saved, and the agent launches immediately if it now resolves (saving a still-unresolved
  command is allowed, with the error toast `"<command>" still not found in your shell`).
- **Unknown** is shown as resolved: a check that could not finish never shows a false `!`.
- A roster build waits at most **1.5 s** for the shell, so a slow login shell (a busy first start)
  never holds up the "+" menu or a restored agent tab's revive. The shell keeps running in the
  background (killed after 30 s, or when the app quits — with everything its startup files started),
  and its answer serves the next roster build.
- **Found** is remembered for the app run; **not found** and **unknown** are never remembered — the
  next roster build (every "+" menu open) asks again. A remap forgets the old command's word.
- Each failed check is logged once to the main process log: the word, `not-found` or `unknown`, the
  reason (`whence` exit status, timeout, signal, or the shell's exit) and the head of its stderr.

Overrides persist to **`.pomade/agents.json`** (`{ commands: { <agentId>: <command> }, hidden:
[<agentId>] }`) — workspace-level, so they travel with the repo. `hidden` removes an agent from the
roster entirely (no UI for it; edit the file). They apply to Pomade's own scan only: while the agents
app answers, its command and its list win, and the mapping dialog's save for one of its agents is
refused with a message that the command is set in the Agents app, on the agent's page (the error toast;
the dialog stays open).

## Launch and in-shell detection

- Launching an agent creates a PTY at the project root (or the folder an app names) and *types* the
  roster command into the interactive shell (aliases loaded), so the tab behaves exactly like a
  manual launch. A mode's args follow the command, quoted for zsh. Resuming appends the resume args
  after any mode args: `<command> --resume <id>` (claude-style) / `<command> resume <id>` (codex). A
  resume into a new tab has no mode's args unless an app names a mode (`agentTabs.resume` `mode`), and
  no model or effort unless an app names them (`agentTabs.resume` `model`, `effort`), which follow the
  resume args as for a tab that kept them.
- An app may also name an effort level (`agentTabs.launch` and `agentTabs.resume` `effort`): `--effort <effort>` for claude
  and the claude folder agents, `-c model_reasoning_effort=<effort>` for codex (no flag of its own),
  after the model, where both CLIs take the later of two settings. The tab keeps it
  (`TerminalTab.effort`) and a revive passes it again, after the resume args; cleared with the model.
- **Every agent tab keeps its mode** (`TerminalTab.agentMode`, persisted): a launch's (Normal by
  default, the "+" menu's too), a resume's when it names one, and a hand-typed launch's when its args
  match a mode of the agent (`modeOfCommand`: the mode whose args stand together in the line, the one
  with most args). A revive — after a restart, or through `agentTabs.resume` — runs in it again; a mode
  the resume call names replaces it and is stored. A stored mode the roster no longer lists brings no
  args. Cleared when the agent hands the shell back.
- **The resume id** is read back from the launch line (`@shared/agent-resume`, used by the renderer and
  main): `--resume <id>` anywhere, or codex's `resume <id>` after the command and any flags, each flag
  with at most one value (`-c x=y`, a quoted `'a b'`), so a mode's args before the subcommand do not
  hide it.
- An app may launch on a model (`agentTabs.launch` `model`): `--model <model>` follows the mode's args
  (`buildAgentCommand`), for every provider — claude, codex and the claude folder agents all take the
  flag. The named model wins: the mode's own model flag and its value are left out (`withoutModelFlag`;
  `--model`, `--model=…`, and codex's `-m`), and a claude command's own `--model` comes earlier, where
  claude takes the last one. Codex refuses `--model` twice, so a codex agent whose command words name a
  model refuses the launch (`commandNamesModel`). The tab keeps the model (`TerminalTab.model`, persisted):
  a revive or resume of that tab adds `--model <model>` after the resume args (`<command> --resume <id>
  --model <model>`; codex `<command> resume <id> --model <model>`), since both CLIs resume on their
  configured model otherwise; a relaunch reruns the tab's launch command, model included. A resume of a
  session into a new tab passes the model an app names (`agentTabs.resume` `model`, where the named model
  wins over the mode's own and a codex command that names one refuses it, as on a launch) and the tab
  keeps it; Session history names none. A resume that brings back a tab of an earlier run passes the
  model and effort the call names, else the tab's own, and the tab keeps what it ran on. The model is
  cleared when the agent hands the shell back.
- A document's context menu starts an agent with the file as context: **New agent chat** (with a
  selection) or **New agent chat with this file in context** (without) lists the project's visible
  agents (an unresolved one carries the `!` badge and still launches — the shell reports the missing
  command in the tab, no mapping dialog); the new agent tab is sent `Read <path>`, then the selected
  text typed unsubmitted into its input. Both wait for the agent's input box
  ([agent-tabs](./agent-tabs.md) "First words").
- **Session history.** The tab strip's Session history button opens the agents app's Sessions view (its tab at route
  `sessions`) when the app is installed and available; otherwise Pomade's own [Session history](./session-history.md).
- The same roster drives **in-shell detection**: a command typed into any Pomade terminal whose
  *first word* matches a roster agent's command upgrades that tab to an agent tab (and the prompt
  after its exit downgrades it back) — see [panes-and-lifecycle](../terminal/panes-and-lifecycle.md). The match reads the
  whole roster (hidden agents excepted), not the project's visible subset, and runs no command check.

## Boundaries worth knowing

- A command found once stays found for the app run; a command removed mid-run is noticed only after a
  restart or a remap (which re-checks it).
- First-word matching means a folder agent whose command is a multi-word wrapper matches manual
  launches only by its first word.
- No Pomade-side flag injection anywhere: what an agent needs to notify at turn end is covered by the
  terminal identity ([agent-providers](./agent-providers.md)); a provider that cannot emit under it puts its flags in its
  command (`.pomade/agents.json` for Pomade's own scan, the Agents app for its agents).

Tickets: E-033, E-043, T-289.
