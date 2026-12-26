// Pomade — terminals-store (renderer). Wave 2b.
// Orchestration layer over the pty IPC + tabs-store. It NEVER owns tab arrays itself —
// it creates/relaunches PTYs and syncs the resulting TerminalTab metadata (termId, cwd,
// agentId, status, lastCommand, resumeSessionId) into tabs-store so .pomade/state restore
// works.
//
// T-114 (E-022) — RESTORE semantics. A restored tab whose PTY is gone is no longer flipped to a
// persisted 'dead' on pane mount: it becomes a REVIVE CANDIDATE (runtime-only `pendingRevive`)
// and its project's next OPEN — or a popup over an app's screen showing it — either brings it back
// live (agent → resume command, terminal → fresh shell at its last known cwd) or persists an honest
// 'dead' (agent with no session id, a vanished roster agent, a spawn failure). A tab whose persisted status is already 'dead' never
// revives. See "Revive" below and docs/modules/terminal/panes-and-lifecycle.md.

import { create } from 'zustand'
import { nanoid } from 'nanoid'

import {
  AGENT_SESSION_COMMANDS,
  EXEC_MARKER_CAPS,
  type AgentInfo,
  type Id,
  type Project,
  type TerminalTab
} from '@shared/types'
import { groupOfTabsKey, publicProjectId } from '@shared/group-sessions'
import { forgetTabOrigin } from './tab-origins'
import { useTabsStore } from './tabs-store'
import { useWorkspaceStore } from './workspace-store'
import { isTabInFront } from './tab-in-front'
import { useUnboundStore } from './unbound-store'
import { useAgentLiveStore } from './agent-live-store'
import { usePaneLendStore } from './pane-lend-store'
import { useToastStore } from '../hooks/useToast'
import { DEFAULT_AGENT_MODE } from 'pomade-kit/protocol'

import { buildAgentCommand, matchSessionCommand, modeOfCommand, parseResumeId } from '../modules/terminal/agent-commands'
import { agentTabOf, handOver, submitFirst } from '../modules/agents/first-message'
import { openTabInBackground, submitInBackground, takeBackgroundPlace, tellPromptDropped } from '../modules/agents/background-start'
import {
  bindCause,
  forgetSessionCause,
  noteSessionCause,
  type BindTrigger
} from '../modules/agents/session-cause'

// termIds we asked to /exit — closed once their process actually ends.
const closeOnExit = new Set<string>()

// ─── E-025 — per-tab (re)bind cycle, renderer side ──────────────────────────────────
// The RUNTIME leg of the Spawned → AwaitingId → Bound/Unbound machine (the persisted leg is
// `TerminalTab.bindState` + `resumeSessionId` + `cwdAtLaunch`). A `bindPhase` entry means "this
// tab's NEXT first-prompt submit must open a bind window" — set at a fresh (id-less) agent
// launch and by the session commands (clear · fork · resume, slice 3), consumed by
// `handleSubmit`, dropped on a bind or an agent exit. Two structurally distinct modes (locked
// with the Owner 2026-08-19): 'await-new' WAITS for a NEW transcript to appear; 'adopt-existing'
// TAKES an existing one (in-session `/resume` — a known id validated on disk, or the existing
// file that starts growing). An 'await-new' phase remembers what asked for it (the launch, a
// clear or a fork command) — the evidence for the cause an app hears (T-327). Runtime-only,
// per-run — exactly like `pendingRevive` below.
type BindPhase = { kind: 'await-new'; trigger: 'launch' | 'clear' | 'fork' } | { kind: 'adopt-existing'; resumeId?: string }
const bindPhase = new Map<Id, BindPhase>()
// T-327 — what opened each tab's current bind window, read when the window binds.
const windowTrigger = new Map<Id, BindTrigger>()

// termIds created by THIS renderer session (new terminal / agent / relaunch). A fresh PTY
// is live by construction — its create() was awaited before the tab ever mounted — so
// reconcile must never consult the (possibly stale) liveness snapshot for it. This keeps
// the dead state reachable ONLY for tabs restored from a previous app run (T-023).
const sessionTermIds = new Set<string>()

// T-114 (E-022) — tabIds of tabs RESTORED with persisted `status: 'live'` whose PTY is gone
// (the app was restarted / the workspace was switched). Waiting for their project to be opened.
//
// This is deliberately RUNTIME-ONLY state — a module-level Set, exactly like `sessionTermIds`
// above, and NOT a field on the tab. The epic's sticky-payload invariant is what forces it: the
// persisted `status` must stay `'live'` until revive actually RESOLVES, because
//   (a) persisted status is the revive DISCRIMINATOR ("dead at quit stays dead" reads it), so
//       writing 'dead' on mount would destroy the very signal revive keys on, and
//   (b) a project that is never opened must round-trip its payloads byte-for-byte, and a
//       reconcile-to-dead write is exactly such a mutation (PaneHost mounts EVERY project's
//       panes at boot, so the old reconcile touched every restored tab of every project).
// Consequence: the marks are per-RUN. They are dropped on a workspace switch (its ptys are
// disposed and the tab caches are cleared — see the subscription at the bottom of this file).
const pendingRevive = new Set<Id>()

// Tabs whose revive is under way — claimed off `pendingRevive`, not yet resolved — with that revive.
// A resume of a session such a tab holds waits for it and returns the tab instead of opening a second
// one on the session; a check that lands meanwhile leaves the tab alone.
const reviving = new Map<Id, Promise<void>>()

// Short-lived cache of pty.list() so a burst of pane mounts on startup doesn't spam IPC.
let listCache: { at: number; p: Promise<{ termId: string; alive: boolean }[]> } | null = null
function livenessList(): Promise<{ termId: string; alive: boolean }[]> {
  if (!listCache || Date.now() - listCache.at > 400) {
    listCache = { at: Date.now(), p: window.pomade.pty.list() }
  }
  return listCache.p
}

// E-005 user-test round 1 — tab-lifecycle PTY reaper. PTY reaping is driven by TABS, not
// by pane (un)mounts: React StrictMode (dev builds) unmounts+remounts every pane right
// after mount, so a kill-on-unmount effect in TerminalPane killed every freshly created
// PTY in `npm run dev` — all new terminals/agents opened dead (e2e drives the prod build,
// where StrictMode never double-invokes, so it stayed green). A PTY is reaped exactly when
// no tab references its termId any more: tab closed (any path), or termId swapped by a
// relaunch. A live→dead status flip keeps the termId, so the ring buffer survives for the
// dead pane; killing an already-dead entry just drops it from the main-process map.
let reapKnownTermIds = new Set<string>()
useTabsStore.subscribe((state) => {
  const now = new Set<string>()
  for (const tabs of Object.values(state.tabsByProject)) {
    for (const t of tabs) {
      if (t.kind === 'terminal' || t.kind === 'agent') now.add(t.termId)
    }
  }
  for (const termId of reapKnownTermIds) {
    if (!now.has(termId)) void window.pomade.pty.kill(termId)
  }
  reapKnownTermIds = now
})

// T-116 (E-022) — "when I close it, we forget about the state": the SNAPSHOT forgetter, the
// tab-lifecycle twin of the PTY reaper above. It has to be keyed on TAB ids (that is what a
// snapshot file is named after), which is also why it cannot ride on the reaper's termId diff: a
// relaunch swaps the termId while the tab — and its scrollback — lives on.
//
// One diff covers every close path (×, Cmd+W, context Close/Close others/Close to the right,
// bulk Stop all terminals, a batch close, a project deletion), and a cross-project MOVE keeps the
// tab id, so a moved tab's snapshot simply follows it — no special case.
//
// The `hydratedProjects` guard is the load-bearing part. A tab id also "disappears" when a
// project's tab cache is dropped WHOLESALE — a workspace switch clears `tabsByProject` **and**
// `hydratedProjects` in one atomic set (workspace-store) — and deleting files then would destroy
// the snapshots of tabs that are still very much open in the workspace we just left (main's root
// has already moved on, so the delete would even target the wrong workspace). A cache drop
// therefore forgets nothing; only a tab vanishing from a project that is STILL hydrated is a
// close.
//
// T-149 — DEFERRED forget. A closed tab's id no longer leaves the world the instant it leaves
// openTabs: it sits on its project's reopen stack, and its snapshot is the scrollback a reopen
// REPLAYS. So the "still protected" set is the UNION of (a) every terminal/agent tab in openTabs
// and (b) every terminal/agent entry on any hydrated project's reopen stack. A snapshot is
// forgotten exactly when its id leaves that union in a still-hydrated project — which is precisely
// the moment the entry permanently leaves the stack (cap eviction at REOPEN_STACK_CAP, a
// vanished-doc drop — a no-op for a doc, which owns no snapshot — or any future explicit clear),
// AND the tab is not open. Reopen (stack → openTabs) keeps the id in the union, so the snapshot
// survives for the replay. `knownProtected` tracks the previous union so a departure is detectable
// even for an id that left openTabs many ticks ago (the evicted-from-stack case).
let knownProtected = new Map<Id, Id>() // tabId → projectId
useTabsStore.subscribe((state) => {
  const now = new Map<Id, Id>()
  for (const [projectId, tabs] of Object.entries(state.tabsByProject)) {
    for (const t of tabs) {
      if (t.kind === 'terminal' || t.kind === 'agent') now.set(t.id, projectId)
    }
  }
  for (const [projectId, stack] of Object.entries(state.reopenStackByProject)) {
    for (const e of stack) {
      if (e.tab.kind === 'terminal' || e.tab.kind === 'agent') now.set(e.tab.id, projectId)
    }
  }
  for (const [tabId, projectId] of knownProtected) {
    if (now.has(tabId)) continue
    // The hydratedProjects guard stays load-bearing: a WHOLESALE cache drop (workspace switch)
    // clears tabsByProject AND reopenStackByProject AND hydratedProjects in one atomic set, so an
    // id that vanished because its project is no longer hydrated forgets nothing (main's root has
    // moved on — a delete would even target the wrong workspace).
    if (!state.hydratedProjects[projectId]) continue
    void window.pomade.pty.forgetSnapshot(tabId)
  }
  knownProtected = now
})

function tabsOf(projectId: Id): TerminalTab[] {
  return (useTabsStore.getState().tabsByProject[projectId] ?? []).filter(
    (t): t is TerminalTab => t.kind === 'terminal' || t.kind === 'agent'
  )
}

/** T-299 — a bulk close waiting on the user: which action, in which project, and the busy tabs it
 *  would close (their titles feed the confirm's copy). */
export interface BulkCloseRequest {
  action: 'stop-terminals' | 'exit-agents'
  projectId: Id
  busyTitles: string[]
  /** T-068 — of agents: none of them is on a turn, they only hold text the person has not sent. */
  unsentOnly?: true
}

/** T-299 — the tabs a bulk action would close that hold work in progress, by the same rule the
 *  per-tab close guard uses: a live plain terminal is busy while a foreground command runs (main's
 *  shell-integration flag, `pty.list()`); a live agent is busy while it is mid-turn — working, or
 *  waiting at a permission prompt (`agent-live-store`) — or holds the person's unsent text, which the
 *  `/exit` typed behind it would send along. An idle agent at its empty prompt is not busy: `/exit` is
 *  exactly the clean end the action asks for. */
async function busyTargets(projectId: Id, action: BulkCloseRequest['action']): Promise<{ tabs: TerminalTab[]; unsentOnly?: true }> {
  if (action === 'exit-agents') {
    const states = useAgentLiveStore.getState().states
    const onTurn = ({ termId }: TerminalTab): boolean => states[termId] === 'working' || states[termId] === 'needs-you'
    const agents = tabsOf(projectId).filter((t) => t.kind === 'agent' && t.status === 'live')
    const busy = await Promise.all(
      agents.map(async (t) => onTurn(t) || (await window.pomade.pty.agentRest(t.termId).catch(() => 'busy')) === 'draft')
    )
    const tabs = agents.filter((_, i) => busy[i])
    return { tabs, ...(tabs.length > 0 && !tabs.some(onTurn) ? { unsentOnly: true } : {}) }
  }
  const candidates = tabsOf(projectId).filter((t) => t.kind === 'terminal' && t.status === 'live')
  if (candidates.length === 0) return { tabs: [] }
  const busy = new Set((await window.pomade.pty.list()).filter((e) => e.alive && e.busy).map((e) => e.termId))
  return { tabs: candidates.filter((t) => busy.has(t.termId)) }
}

async function killAllTerminals(projectId: Id): Promise<void> {
  const tabsStore = useTabsStore.getState()
  for (const tab of tabsOf(projectId)) {
    if (tab.kind !== 'terminal') continue
    await window.pomade.pty.kill(tab.termId)
    forgetTabOrigin(tab.id) // T-430 — closing several goes back nowhere
    tabsStore.closeTab(projectId, tab.id)
  }
  useToastStore.getState().push('Stopped all terminals')
}

async function exitLiveAgents(projectId: Id): Promise<void> {
  for (const tab of tabsOf(projectId)) {
    if (tab.kind !== 'agent' || tab.status !== 'live') continue
    const { termId } = tab
    forgetTabOrigin(tab.id) // T-430 — closing several goes back nowhere
    closeOnExit.add(termId)
    await window.pomade.pty.sendExit(termId)
    // `/exit` quits the agent CLI but returns control to the host zsh (still alive).
    // Give the agent time to shut down cleanly, then reap the leftover shell so the
    // tab closes ("...then closes when the process ends").
    setTimeout(() => {
      if (closeOnExit.has(termId)) void window.pomade.pty.kill(termId)
    }, 1200)
  }
  useToastStore.getState().push('Sent /exit to all agents')
}

const runBulkClose = (action: BulkCloseRequest['action'], projectId: Id): Promise<void> =>
  action === 'stop-terminals' ? killAllTerminals(projectId) : exitLiveAgents(projectId)

/** T-114 — where a revived tab's fresh PTY starts.
 *
 *  `TerminalTab.cwd` is the tab's LAST KNOWN working directory: workspace-relative at creation
 *  (the project's `rootPath`), absolute once the shell's prompt marker has reported a `$PWD`
 *  (T-086 + this task's `pty:cwd` persistence). Both forms are accepted — `fs.probePath` resolves
 *  a relative input against the workspace root, which is the same base `pty.create` would use.
 *
 *  A directory that VANISHED since the previous run falls back to the PROJECT root, so deleting a
 *  folder can never make a tab unrevivable. (main's `resolveCwd` has its own statSync net so
 *  `pty.create` cannot fail on a stale cwd at all; this probe is what makes the fallback land on
 *  the project root rather than main's generic workspace-root fallback.) */
async function reviveCwd(tab: TerminalTab, project: Project | undefined): Promise<string> {
  const wsRoot = useWorkspaceStore.getState().root ?? ''
  const fallback = project?.rootPath ? `${wsRoot}/${project.rootPath}` : wsRoot
  if (!tab.cwd) return fallback
  try {
    const probe = await window.pomade.fs.probePath(tab.cwd, wsRoot)
    if (probe && !probe.isFile) return probe.abs // isFile === false ⇒ a directory
  } catch {
    /* probe failed (no workspace root yet) — use the project root */
  }
  return fallback
}

/** E-025 (slice 4) — where a revived AGENT tab's resume must run: the tab's cwd-AT-LAUNCH, not
 *  its live last-known cwd. The provider's session store is keyed on the directory the CLI ran
 *  in — a `cd` after launch moves `tab.cwd` but NOT the store, so resuming at the live cwd made
 *  the CLI (and the E-025 watcher) look in the WRONG store whenever the two diverged (the
 *  subfolder capture-miss, T-127 §subfolder). Pre-E-025 tabs have no `cwdAtLaunch` and fall back
 *  to the live-cwd chain (their two values were rarely apart — best available information). */
async function agentReviveCwd(tab: TerminalTab, project: Project | undefined): Promise<string> {
  if (tab.cwdAtLaunch) {
    const wsRoot = useWorkspaceStore.getState().root ?? ''
    try {
      const probe = await window.pomade.fs.probePath(tab.cwdAtLaunch, wsRoot)
      if (probe && !probe.isFile) return probe.abs
    } catch {
      /* vanished launch dir — fall through to the live-cwd chain */
    }
  }
  return reviveCwd(tab, project)
}

/** T-115 (E-022) — the text a revived shell may safely be handed, or `undefined`.
 *
 *  TRUNCATION GUARD. The shim's preexec payload is capped (`printf '%.Ns'`), so a command line
 *  whose byte length equals a cap EXACTLY was probably cut mid-word — and pre-typing half a command
 *  invites the user to press Enter on a corrupted line (`rm -rf /some/pa`). Such a payload is still
 *  captured and persisted (it is the honest record of what ran); it is simply never pre-typed, and
 *  silently so: an explanation the user cannot act on is noise. Both known caps are rejected —
 *  a STALE shim from an older app run keeps emitting the old 160 (see `EXEC_MARKER_CAPS`).
 *
 *  A payload containing CR/LF is rejected for a harder reason: `preexec` reports a MULTI-LINE
 *  command verbatim, and typing a newline into a line editor SUBMITS it. "Never run it" outranks
 *  "restore it", so a multi-line command is captured and dropped at pre-type time too. */
function pretypeableExec(lastExec: string | undefined): string | undefined {
  if (!lastExec) return undefined
  if (/[\r\n]/.test(lastExec)) return undefined
  if (EXEC_MARKER_CAPS.includes(new TextEncoder().encode(lastExec).length)) return undefined
  return lastExec
}

/** T-114 — bring ONE pending tab back, or persist the honest 'dead'. Carries every restore
 *  payload forward untouched (`resumeSessionId`, `cwd`, `lastExec`, title, color, `renamed`,
 *  `attention`…): revive only swaps `termId`, confirms `status`, and — for an agent — records the
 *  resume command it actually launched in `lastCommand` (same as the dead pane's Resume button
 *  does). T-115: a terminal's `lastExec` is READ here to pre-type it, and deliberately not written —
 *  pre-typed text is never executed, so it is never re-captured, which is what makes the field
 *  survive any number of reloads that don't run anything. */
async function reviveTab(
  projectId: Id,
  tab: TerminalTab,
  roster: AgentInfo[],
  project: Project | undefined,
  /** T-395 — what a resume call names: each replaces the tab's stored one. */
  choice: ResumeChoice = {}
): Promise<void> {
  const markDead = (): void => {
    useTabsStore.getState().updateTab(projectId, tab.id, { status: 'dead' })
  }
  let command: string | undefined
  let agentCwd: string | undefined
  // T-395 — an agent comes back in the mode, on the model and at the effort it ran with (or the ones a
  // resume call names). A stored mode the roster no longer lists brings none of its args.
  const agentMode = choice.mode ?? tab.agentMode
  const model = choice.model ?? tab.model
  const effort = choice.effort ?? tab.effort
  if (tab.kind === 'agent') {
    const agent = roster.find((a) => a.id === tab.agentId)
    // Grooming decision (E-022): an agent tab with NO captured session id — or whose roster entry
    // has since disappeared — becomes a dead pane, exactly as before this task. Auto-starting a
    // FRESH agent would look resumed while carrying empty context: silently misleading. This is
    // the moment the honest, persisted 'dead' is finally written; the session id is KEPT (a stale
    // one is harmless to retry — `--resume` of a live store appends to the same id, T-112).
    if (!agent || !tab.resumeSessionId) {
      markDead()
      return
    }
    // E-025 (slice 4) — resume runs at the tab's cwd-AT-LAUNCH (the store key), and the known
    // id is VALIDATED against that store before anything spawns: a transcript the disk can't
    // back (cleaned store, `.pomade` synced from another machine, a mis-keyed legacy bind)
    // becomes an honest dead pane — with the id KEPT, so the Resume button still offers the
    // retry — instead of a CLI resume error dressed up as a live session.
    agentCwd = await agentReviveCwd(tab, project)
    let exists = false
    try {
      exists = await window.pomade.agents.validateSession(
        tab.agentId ?? '',
        agentCwd,
        tab.resumeSessionId
      )
    } catch {
      /* validation unavailable — treat as missing (never trust an id the disk can't back) */
    }
    if (!exists) {
      markDead()
      return
    }
    const modeArgs = agent.modes.find((m) => m.id === agentMode)?.args ?? []
    command = buildAgentCommand(agent, tab.resumeSessionId, modeArgs, model, effort)
  }
  // A terminal tab gets a PLAIN shell — its `lastCommand` (if any) is NOT re-run. Re-running a
  // build or a test suite because the app restarted is not what "restore my state" means.
  // T-115 — instead, its last EXECUTED command is pre-typed into the fresh shell, unsubmitted, so
  // the user decides whether it runs. Terminals only: an agent tab's input belongs to its CLI (and
  // its shell is busy running the resume command anyway), so `presetInput` is never sent for one.
  const presetInput = tab.kind === 'terminal' ? pretypeableExec(tab.lastExec) : undefined
  const cwd = agentCwd ?? (await reviveCwd(tab, project))
  try {
    const { termId } = await window.pomade.pty.create({
      cwd,
      tabId: tab.id,
      projectId: publicProjectId(projectId),
      ...(command ? { command } : {}),
      ...(presetInput ? { presetInput } : {}),
      // T-116 (E-022) — this is THE replay moment: a revived plain terminal repaints its persisted
      // scrollback above a `── session restored ──` divider, then the fresh shell's own output
      // (and T-115's pre-typed command) land below it. Agent tabs pass neither flag — they never
      // snapshot and never replay (the CLI's own `--resume` redraw IS their restore).
      ...(tab.kind === 'terminal' ? { snapshotKey: tab.id, replaySnapshot: true } : {})
    })
    // T-023 — a freshly created PTY is live by construction and must never be reconciled.
    sessionTermIds.add(termId)
    // ONE updateTab: the tab-lifecycle reaper diffs the termId SET, so the swap reaps the old
    // (already-gone) termId in the same tick, exactly as a Relaunch does.
    useTabsStore.getState().updateTab(projectId, tab.id, {
      termId,
      status: 'live',
      ...(command ? { lastCommand: command } : {}),
      ...(agentMode !== undefined && agentMode !== tab.agentMode ? { agentMode } : {}),
      ...(model !== undefined && model !== tab.model ? { model } : {}),
      ...(effort !== undefined && effort !== tab.effort ? { effort } : {})
    })
  } catch {
    // Spawn refused (no shell, unreadable cwd chain, …) — the tab is honestly dead.
    markDead()
  }
}

/** Claim `tabs` off `pendingRevive` — synchronously, before the first await, so nothing else that
 *  brings tabs back (a project opened, a popup, a resume, a second check) spawns a second PTY for one —
 *  and revive them, each listed in `reviving` until its revive resolves. */
async function claimRevive(projectId: Id, tabs: TerminalTab[], choice: ResumeChoice = {}): Promise<void> {
  for (const t of tabs) pendingRevive.delete(t.id)
  const run = (async (): Promise<void> => {
    const roster = tabs.some((t) => t.kind === 'agent') ? await window.pomade.agents.roster() : []
    const project = useWorkspaceStore.getState().projectById(projectId)
    // In parallel — PTY spawns are cheap and independent, and each tab's updateTab is its own
    // atomic patch (the reaper only ever sees termId sets that reference every live pty).
    await Promise.all(tabs.map((tab) => reviveTab(projectId, tab, roster, project, choice)))
  })()
  for (const t of tabs) reviving.set(t.id, run)
  try {
    await run
  } finally {
    for (const t of tabs) if (reviving.get(t.id) === run) reviving.delete(t.id)
  }
}

/** S-065 — bring back the one pending tab a popup over an app's screen shows (`pane-lend-store.ts`):
 *  shown, its terminal runs again though its project was never opened this run. The rest of the
 *  project still waits for the project to be opened. */
async function reviveLent(tabId: Id): Promise<void> {
  if (!pendingRevive.has(tabId)) return
  for (const projectId of Object.keys(useTabsStore.getState().tabsByProject)) {
    const tab = tabsOf(projectId).find((t) => t.id === tabId)
    if (!tab) continue
    // Claimed synchronously, like `reviveProject`: the project opened meanwhile finds nothing to do.
    await claimRevive(projectId, [tab])
    return
  }
}

/** S-068 — true while `tabId`, a tab of an earlier run, waits to come back: its project is not opened
 *  yet, no popup has shown it and no resume has asked for its session. No agent runs in it. */
export function waitsToComeBack(tabId: Id): boolean {
  return pendingRevive.has(tabId)
}

/** E-033 — true for a term this run created (a launch, relaunch or revive): its agent tab is live
 *  from the start. A restored tab whose term is from an earlier run has no agent process yet. */
export function isRunTerm(termId: string): boolean {
  return sessionTermIds.has(termId)
}

/** T-395 — what a resume call names for the agent it brings back: a roster mode id, a model, an effort. */
export interface ResumeChoice {
  mode?: string
  model?: string
  effort?: string
}

/** T-385, S-071 — bring back, where it is, a tab of an earlier run that holds `sessionId` and waits to
 *  come back (its project not opened yet), or wait for its revive when one is already under way (its
 *  project was just opened): a second tab on that session would leave two agents on one transcript. Its
 *  id and project, or null: no such tab, or it did not come back. A revive under way runs with what it
 *  was started with, not `choice`. */
export async function reviveSessionTab(
  agentId: string,
  sessionId: string,
  choice: ResumeChoice = {}
): Promise<{ tabId: Id; projectId: Id } | null> {
  for (const [projectId, tabs] of Object.entries(useTabsStore.getState().tabsByProject)) {
    const tab = tabs.find(
      (t): t is TerminalTab =>
        t.kind === 'agent' &&
        t.agentId === agentId &&
        t.resumeSessionId === sessionId &&
        t.bindState !== 'unbound' &&
        (pendingRevive.has(t.id) || reviving.has(t.id))
    )
    if (!tab) continue
    const underway = reviving.get(tab.id)
    await (underway ?? claimRevive(projectId, [tab], choice))
    return tabsOf(projectId).some((t) => t.id === tab.id && t.status === 'live') ? { tabId: tab.id, projectId } : null
  }
  return null
}

/** T-382 — true while the tab may be on another session than the one it is bound to: the user cleared,
 *  forked or resumed in it, or its bind window is open. */
export function isSessionUnsure(tabId: Id): boolean {
  return bindPhase.has(tabId) || windowTrigger.has(tabId)
}

interface TerminalsState {
  /** Open a plain interactive-zsh terminal at the project root. T-036: `opts.afterTabId`
   * inserts the new tab immediately right of that tab (Cmd+T) instead of appending. */
  newTerminal: (project: Project, opts?: { afterTabId?: Id }) => Promise<Id>
  /** E-030 — a plain terminal in `cwd` (workspace-relative) that types and runs `command` once
   *  the shell is ready (Relaunch re-runs it). Opens right of the active tab; titled `title`,
   *  else the command, else the shell's numbered title. */
  newCommandTerminal: (
    projectId: Id,
    opts: { cwd: string; command?: string; title?: string; startedByApp?: string }
  ) => Promise<Id>
  /** Start an agent (pty.create with the agent command); optionally resuming a session. E-033 —
   *  `opts.cwd` (workspace-relative; default the project's folder), a roster `mode` (default
   *  normal; a resume runs with no mode's args unless one is named), a `model` and an `effort` (T-395:
   *  `--model <model>`, the CLI's effort flag; a resume takes them too), and a first `prompt` submitted
   *  once the agent's input box is on screen.
   *  T-385 — `background`: the tab opens without coming to the front (`background-start.ts`), at
   *  `place` in its row (`takeBackgroundPlace`, taken where the call arrived; default: taken now,
   *  before the PTY is awaited). Resolves with the new tab's id. */
  startAgent: (
    project: Project,
    agent: AgentInfo,
    resumeSessionId?: string,
    opts?: {
      cwd?: string
      mode?: string
      model?: string
      effort?: string
      prompt?: string
      background?: boolean
      place?: number
      startedByApp?: string
      crewmate?: boolean
    }
  ) => Promise<Id>
  /** E-001 (T-010/T-011) — start an agent, then submit a file-context instruction and,
   *  optionally, type `typeText` into its input WITHOUT submitting it. */
  startAgentWithContext: (
    project: Project,
    agent: AgentInfo,
    opts: { instruction?: string; typeText?: string }
  ) => Promise<void>
  /** Re-run a dead tab's shell/agent command in a fresh PTY, in place. */
  relaunch: (projectId: Id, tabId: Id) => Promise<void>
  /** Bulk: kill + close every plain terminal in the project. When any of them is busy it asks
   *  first instead (T-299): sets `bulkClose` and closes nothing until `confirmBulkClose`. */
  stopAllTerminals: (projectId: Id) => Promise<void>
  /** Bulk: /exit every live agent in the project (closes each when its process ends). When any
   *  of them is mid-turn it asks first instead (T-299), like `stopAllTerminals`. */
  exitAllAgents: (projectId: Id) => Promise<void>
  /** T-299 — the bulk close the confirm is asking about; null when none is pending. */
  bulkClose: BulkCloseRequest | null
  /** T-299 — run the pending bulk close (re-reading the project's tabs now) and clear it. */
  confirmBulkClose: () => Promise<void>
  /** T-299 — drop the pending bulk close; nothing closes. */
  cancelBulkClose: () => void
  /** A tab's PTY exited: mark it dead, and close it if it was a pending /exit. */
  handlePtyExit: (projectId: Id, tabId: Id, termId: string) => void
  /** T-024 — the agent CLI exited back to the (still-live) host shell: downgrade the tab
   * to a plain terminal, restoring shell naming unless the user renamed it. */
  handleAgentExit: (projectId: Id, tabId: Id) => void
  /** T-024, both ways — a roster agent command was typed into the tab's (shimmed) shell:
   * upgrade the tab back to an agent tab, keeping a user-set title ([[T-021]] flag).
   * E-025 — the payload's `cwd` (the shell's directory at the exec marker = the CLI's
   * cwd-AT-LAUNCH) is persisted as `cwdAtLaunch` on BOTH launch paths: the event fires for a
   * button-launched agent tab too (previously a pure no-op there) and stamps the triple. */
  handleAgentStart: (
    projectId: Id,
    tabId: Id,
    agent: { agentId: string; agentName: string; command: string; cwd: string }
  ) => void
  /** T-113 (E-022) — main captured the LIVE session id of the agent running in this tab's pty.
   * E-025: this is now the BIND outcome of a prompt-gated window (or an explicit resume/claim)
   * — never a recency guess. Stamps `resumeSessionId` + `bindState: 'bound'`. */
  handleSessionId: (projectId: Id, tabId: Id, sessionId: string, forkedFrom?: string | null) => void
  /** E-025 — a bind window for this tab closed with NO uniquely-attributable id (nothing
   * appeared, or a submit-order tie forced a refusal). Marks the tab `bindState: 'unbound'`
   * (the ⚠️ affordance); the tab keeps working and rebinds on the next (re)bind cycle. */
  handleSessionUnbound: (projectId: Id, tabId: Id) => void
  /** E-025 — a first-prompt SUBMIT in this tab (genuine-input signal: xterm onKey Enter on a
   * non-empty since-last-submit line, NEVER onData/pty output — T-123). The load-bearing
   * signal of the whole attribution design: it names the tab AND bounds the id search. Opens
   * the tab's bind window when one is due; recognizes the per-agent rebind commands. */
  handleSubmit: (projectId: Id, tabId: Id, line: string) => void
  /** E-025 slice 5 — the ⚠️ popover's MANUAL bind: validate `sessionId` against the tab's
   * expected store (cwd-at-launch keyed) and bind ONLY if the transcript exists there — a
   * nonexistent id is refused (resolves false), never bound (its resume would fail). On
   * success the id is claimed in main (ownership) and the tab becomes Bound. */
  bindSessionManually: (projectId: Id, tabId: Id, sessionId: string) => Promise<boolean>
  /** E-025 slice 5 — the ⚠️ popover's "Ignore": silence the mark for THIS unbound session
   * only. The tab STAYS in the state machine (a later /clear / exit-restart / retry submit
   * rebinds it); the only consequence of staying unbound is no auto-resume after a restart. */
  silenceUnbound: (projectId: Id, tabId: Id) => void
  /** T-114 (E-022) — the shell in this tab's pty reported a NEW working directory (a `cd`, or its
   *  very first prompt). Persists it onto the tab so a revive after a reload starts where the user
   *  left off. Live tabs only, and only on an actual change — like `handleSessionId`, this is a
   *  LIVE-PTY signal, the only kind allowed to overwrite a restore payload (sticky invariant). */
  handleCwd: (projectId: Id, tabId: Id, cwd: string) => void
  /** T-115 (E-022) — the shell in this tab's pty EXECUTED a command (the shim's preexec marker).
   *  Stamps it as `lastExec` so the next revive pre-types it, unsubmitted. PLAIN TERMINAL tabs
   *  only, and never the agent-launch command itself (`agentLaunch` is main's roster verdict —
   *  see the guard). A live-PTY signal, the only class allowed to overwrite a restore payload. */
  handleExec: (projectId: Id, tabId: Id, payload: { command: string; agentLaunch: boolean }) => void
  /** T-056 / T-151 — this tab's pty raised an attention event (turn-end bell / OSC-9·99·777
   *  notification, or a natural pty exit). Sets the tab's unread dot (persisted via updateTab),
   *  which the Projects panel tallies live. The dot is NOT set on the active tab of the active project,
   *  and a repeat on an already-dotted tab stays a single unread (the dot IS the count). */
  handleAttention: (projectId: Id, tabId: Id) => void
  /** On (re)mount of a supposedly-live tab, verify its PTY still exists; if it's gone the tab
   *  becomes a REVIVE CANDIDATE (T-114) instead of being flipped to a persisted 'dead'. */
  reconcile: (projectId: Id, tab: TerminalTab) => Promise<void>
  /** T-114 (E-022) — the revive engine, triggered by a PROJECT OPEN (the boot-time active project
   *  counts as opened at boot). Brings every pending tab of `projectId` back: an agent with a
   *  captured session id re-enters its conversation via the provider's resume command, a terminal
   *  gets a fresh shell at its last known cwd, and an agent without an id (or a failed spawn)
   *  becomes an honest dead pane. Idempotent — the pending marks are CLAIMED synchronously, so
   *  re-opening the project later is a no-op and a concurrent reconcile can never double-spawn. */
  reviveProject: (projectId: Id) => Promise<void>
  /** T-149 — reopen the most-recently closed tab of `projectId` (undo-close). Pops the reopen
   *  stack, re-inserting the tab at its ORIGINAL index (clamped) and making it active, and brings
   *  it back with the SAME app-restart revive semantics — reusing `reviveTab` unchanged:
   *    • doc     — re-added from disk (mode/richView/color kept). An OUTSIDE-workspace doc whose
   *                file has vanished is silently DROPPED and the next entry is tried, matching
   *                hydration's prune; an in-workspace doc is always re-added (the editor shows its
   *                own "no longer exists" notice, as hydration leaves it).
   *    • terminal — a fresh shell at the old cwd, scrollback REPLAYED (snapshotKey = tab.id), the
   *                last command pre-typed.
   *    • agent   — `--resume` via the roster + `resumeSessionId` + `validateSession`; on failure an
   *                honest dead pane, tab kept (exactly `reviveTab`'s markDead).
   *  A no-op when the stack is empty. The reopened tab keeps its original id (the snapshot key),
   *  which is the answer; undefined when nothing was reopened. */
  reopenClosedTab: (projectId: Id) => Promise<Id | undefined>
}

export const useTerminalsStore = create<TerminalsState>((set, get) => ({
  newTerminal: async (project, opts) => {
    const seq = tabsOf(project.id).filter((t) => t.kind === 'terminal').length + 1
    // T-116 (E-022) — the tab id is minted BEFORE the pty so it can be handed over as the
    // `snapshotKey`: scrollback is persisted per TAB (stable across relaunches and revives),
    // never per termId (which changes every time a shell is respawned). No `replaySnapshot` — a
    // brand-new tab has no history, and its id cannot collide with a forgotten one.
    const tabId = nanoid()
    const { termId } = await window.pomade.pty.create({
      cwd: project.rootPath,
      tabId,
      projectId: project.id,
      snapshotKey: tabId
    })
    sessionTermIds.add(termId)
    const tab: TerminalTab = {
      id: tabId,
      projectId: project.id,
      kind: 'terminal',
      title: `zsh ${seq}`,
      termId,
      cwd: project.rootPath,
      status: 'live'
    }
    useTabsStore.getState().openTab(tab, opts)
    return tabId
  },

  newCommandTerminal: async (projectId, { cwd, command, title, startedByApp }) => {
    const seq = tabsOf(projectId).filter((t) => t.kind === 'terminal').length + 1
    const tabId = nanoid()
    const { termId } = await window.pomade.pty.create({
      cwd,
      tabId,
      projectId,
      ...(command ? { command } : {}),
      snapshotKey: tabId
    })
    sessionTermIds.add(termId)
    const tab: TerminalTab = {
      id: tabId,
      projectId,
      kind: 'terminal',
      title: title ?? command ?? `zsh ${seq}`,
      termId,
      cwd,
      status: 'live',
      ...(command ? { lastCommand: command } : {}),
      ...(title ? { renamed: true } : {}),
      ...(startedByApp ? { startedByApp } : {})
    }
    useTabsStore.getState().openTab(tab)
    return tabId
  },

  startAgent: async (project, agent, resumeSessionId, opts = {}) => {
    const mode = agent.modes.find((m) => m.id === (opts.mode ?? DEFAULT_AGENT_MODE))
    // A resume runs with no mode's args unless the call names a mode (T-395).
    const modeArgs = resumeSessionId && opts.mode === undefined ? [] : (mode?.args ?? [])
    const command = buildAgentCommand(agent, resumeSessionId, modeArgs, opts.model, opts.effort)
    const cwd = opts.cwd ?? project.rootPath
    const place = opts.background ? (opts.place ?? takeBackgroundPlace()) : undefined
    // T-128 — a BUTTON-launched agent tab hands over its `snapshotKey` too (tab id minted first,
    // exactly as `newTerminal` does). It does NOT snapshot while the agent runs — main starts a
    // term spawned with a launch `command` non-snapshotting — but the `/exit` downgrade's
    // `resumeSnapshot` now has a key to work with, so the farewell + post-exit shell era survive a
    // reload just like a typed-launch tab's do. `replaySnapshot` is deliberately NOT passed: a
    // brand-new tab has no history to replay (and an AGENT tab never replays at all — the CLI owns
    // its own restore). Before this, `startAgent` passed no key and the T-116 "documented limit"
    // silently ate the farewell line E-025 made the manual-recovery copy source.
    const tabId = nanoid()
    const { termId } = await window.pomade.pty.create({
      cwd,
      tabId,
      projectId: publicProjectId(project.id),
      command,
      snapshotKey: tabId
    })
    sessionTermIds.add(termId)
    const tab: TerminalTab = {
      id: tabId,
      projectId: project.id,
      kind: 'agent',
      title: agent.name,
      termId,
      agentId: agent.id,
      cwd,
      status: 'live',
      lastCommand: command,
      ...(opts.model !== undefined ? { model: opts.model } : {}),
      ...(opts.effort !== undefined ? { effort: opts.effort } : {}),
      // T-395 — the mode it runs in, for a revive: a launch's (default normal), a resume's when named.
      ...(mode && (!resumeSessionId || opts.mode !== undefined) ? { agentMode: mode.id } : {}),
      // E-025 — a resume launch is Bound by construction (main claims the id at the exec
      // marker); a fresh launch enters the (re)bind cycle when its exec marker fires.
      ...(resumeSessionId ? { resumeSessionId, bindState: 'bound' as const } : {}),
      ...(opts.startedByApp ? { startedByApp: opts.startedByApp } : {}),
      ...(opts.crewmate ? { crewmate: true } : {})
    }
    // T-403 — a group's session is in no strip: it is never the active tab, nor placed among others.
    if (groupOfTabsKey(project.id) !== null) useTabsStore.getState().openTab(tab, { background: true })
    else if (place !== undefined) openTabInBackground(tab, place)
    else useTabsStore.getState().openTab(tab)
    // E-033 — a launch prompt is submitted once the agent's input box takes it, as the tab's first prompt.
    const { prompt } = opts
    if (prompt && opts.background) {
      void submitInBackground(termId, () => submitFirst(tabId, prompt)).then((end) => {
        const now = end === 'late' ? agentTabOf(termId) : null
        if (now) tellPromptDropped(now)
      })
    }
    else if (prompt) void handOver(termId, { send: prompt })
    return tabId
  },

  startAgentWithContext: async (project, agent, opts) => {
    const command = buildAgentCommand(agent)
    // T-128 — same as `startAgent`: a key so the post-`/exit` shell era can be persisted.
    const tabId = nanoid()
    const { termId } = await window.pomade.pty.create({
      cwd: project.rootPath,
      tabId,
      projectId: project.id,
      command,
      snapshotKey: tabId
    })
    sessionTermIds.add(termId)
    const tab: TerminalTab = {
      id: tabId,
      projectId: project.id,
      kind: 'agent',
      title: agent.name,
      termId,
      agentId: agent.id,
      cwd: project.rootPath,
      status: 'live',
      lastCommand: command
    }
    useTabsStore.getState().openTab(tab)
    void handOver(termId, { send: opts.instruction, type: opts.typeText })
  },

  relaunch: async (projectId, tabId) => {
    const tab = tabsOf(projectId).find((t) => t.id === tabId)
    if (!tab) return
    // T-116 — a relaunched PLAIN terminal keeps snapshotting under the same tab key, but it does
    // NOT replay: Relaunch is "start this shell over", and its snapshot therefore starts over
    // too (T-116 restores across app RESTARTS, not across an in-run relaunch). Agent tabs never
    // snapshot at all.
    const { termId } = await window.pomade.pty.create({
      cwd: tab.cwd,
      tabId: tab.id,
      projectId,
      ...(tab.lastCommand ? { command: tab.lastCommand } : {}),
      ...(tab.kind === 'terminal' ? { snapshotKey: tab.id } : {})
    })
    sessionTermIds.add(termId)
    useTabsStore.getState().updateTab(projectId, tabId, { termId, status: 'live' })
  },

  stopAllTerminals: async (projectId) => {
    const { tabs: busy } = await busyTargets(projectId, 'stop-terminals')
    if (busy.length > 0) set({ bulkClose: { action: 'stop-terminals', projectId, busyTitles: busy.map((t) => t.title) } })
    else await killAllTerminals(projectId)
  },

  exitAllAgents: async (projectId) => {
    const { tabs: busy, ...only } = await busyTargets(projectId, 'exit-agents')
    if (busy.length > 0) set({ bulkClose: { action: 'exit-agents', projectId, busyTitles: busy.map((t) => t.title), ...only } })
    else await exitLiveAgents(projectId)
  },

  bulkClose: null,

  confirmBulkClose: async () => {
    const pending = get().bulkClose
    if (!pending) return
    set({ bulkClose: null })
    await runBulkClose(pending.action, pending.projectId)
  },

  cancelBulkClose: () => set({ bulkClose: null }),

  handlePtyExit: (projectId, tabId, termId) => {
    // T-403 — a group's session has no strip to show a dead pane in: it closes.
    if (groupOfTabsKey(projectId) !== null) {
      closeOnExit.delete(termId)
      useTabsStore.getState().closeTab(projectId, tabId)
      return
    }
    useTabsStore.getState().updateTab(projectId, tabId, { status: 'dead' })
    if (closeOnExit.has(termId)) {
      closeOnExit.delete(termId)
      useTabsStore.getState().closeTab(projectId, tabId)
    }
  },

  handleAgentExit: (projectId, tabId) => {
    const tab = tabsOf(projectId).find((t) => t.id === tabId)
    if (!tab || tab.kind !== 'agent' || tab.status !== 'live') return
    const seq = tabsOf(projectId).filter((t) => t.kind === 'terminal').length + 1
    // T-115 — `lastExec` is deliberately NOT cleared here (unlike `lastCommand`/`resumeSessionId`).
    // Those two are AGENT facts, meaningless once the agent is gone. `lastExec` is a SHELL fact —
    // the last command this very zsh process ran, from before the agent was launched — and the shell
    // is the same process throughout the agent's life. Clearing it would delete the user's own last
    // command on `/exit` for no gain; keeping it is also what the epic's sticky rule says (only a
    // real preexec overwrites it). So after a downgrade the tab still pre-types the pre-agent
    // command on the next revive, until something new actually runs.
    // E-025 — session end via process lifecycle: the tab reverts to a plain terminal and its
    // agent TRIPLE is cleared (`cwdAtLaunch`/`bindState` alongside the pre-existing clears).
    bindPhase.delete(tabId)
    windowTrigger.delete(tabId)
    forgetSessionCause(tabId)
    useUnboundStore.getState().unsilence(tabId)
    // T-403 — a group's session is its agent: when the agent hands the shell back, the tab closes.
    if (groupOfTabsKey(projectId) !== null) {
      useTabsStore.getState().closeTab(projectId, tabId)
      return
    }
    useTabsStore.getState().updateTab(projectId, tabId, {
      kind: 'terminal',
      agentId: undefined,
      lastCommand: undefined, // a relaunch of what is now a shell must open a shell
      resumeSessionId: undefined,
      cwdAtLaunch: undefined,
      bindState: undefined,
      // E-033 — the session's title and unnamed mark belong to the agent, not the shell.
      launchedAt: undefined,
      appTitled: undefined,
      unnamed: undefined,
      startedByApp: undefined,
      model: undefined,
      effort: undefined,
      agentMode: undefined,
      crewmate: undefined,
      turnUnseen: undefined,
      ...(tab.renamed ? {} : { title: `zsh ${seq}` })
    })
  },

  handleAgentStart: (projectId, tabId, { agentId, agentName, command, cwd }) => {
    const tab = tabsOf(projectId).find((t) => t.id === tabId)
    if (!tab || tab.status !== 'live') return
    const resumeId = parseResumeId(command)
    // E-025 — a launch WITHOUT a resume id enters the (re)bind cycle: the next first-prompt
    // submit opens this tab's bind window. A resume launch is Bound by construction (main
    // claimed the id at the exec marker — deterministic, no window).
    if (resumeId) bindPhase.delete(tabId)
    else bindPhase.set(tabId, { kind: 'await-new', trigger: 'launch' })
    if (tab.kind === 'agent') {
      // A resume launch in an agent tab (a revive, a relaunch) binds the session it names.
      if (resumeId) noteSessionCause(tabId, resumeId, 'resume')
      // The initial typed launch of an agent tab's own command (button launch, relaunch,
      // revive). Pre-E-025 this was a pure no-op; now it stamps the launch leg of the triple:
      // `cwdAtLaunch` (the store key — the shell's PHYSICAL cwd, which is what the CLI encodes)
      // and, for a resume launch, `bindState: 'bound'`. A live-PTY signal — allowed to write.
      useTabsStore.getState().updateTab(projectId, tabId, {
        cwdAtLaunch: cwd,
        launchedAt: new Date().toISOString(),
        ...(resumeId || tab.resumeSessionId ? { bindState: 'bound' as const } : {})
      })
      return
    }
    // A live plain terminal upgrades to an agent tab (hand-typed launch).
    useTabsStore.getState().updateTab(projectId, tabId, {
      kind: 'agent',
      agentId,
      lastCommand: command,
      cwdAtLaunch: cwd,
      launchedAt: new Date().toISOString(),
      ...(resumeId ? { resumeSessionId: resumeId, bindState: 'bound' as const } : {}),
      ...(tab.renamed ? {} : { title: agentName })
    })
    // T-395 — a hand-typed launch keeps the mode its args name, for a revive.
    void window.pomade.agents.roster().then((roster) => {
      const agent = roster.find((a) => a.id === agentId)
      const agentMode = agent ? modeOfCommand(agent, command) : undefined
      const now = tabsOf(projectId).find((t) => t.id === tabId)
      if (agentMode !== undefined && now?.kind === 'agent' && now.agentId === agentId && now.lastCommand === command) {
        useTabsStore.getState().updateTab(projectId, tabId, { agentMode })
      }
    }, () => {
      /* no roster now: the tab keeps no mode, and a revive brings none of a mode's args */
    })
  },

  handleSessionId: (projectId, tabId, sessionId, forkedFrom = null) => {
    const tab = tabsOf(projectId).find((t) => t.id === tabId)
    // Only a LIVE agent tab carries a resume id: a plain terminal has no session, and a dead
    // tab's field is FROZEN. E-022's sticky invariant — `resumeSessionId` is written by exactly
    // two things, this live signal and handleAgentExit's downgrade (which clears it) — is what
    // lets a restored, never-revived tab round-trip the field untouched.
    if (!tab || tab.kind !== 'agent' || tab.status !== 'live') return
    // E-025 — a bind resolves the cycle: the runtime phase is consumed and a silenced ⚠️ is
    // re-armed (a LATER unbound is a new unbound session and must surface again).
    bindPhase.delete(tabId)
    const trigger = windowTrigger.get(tabId) ?? 'retry'
    windowTrigger.delete(tabId)
    useUnboundStore.getState().unsilence(tabId)
    if (tab.resumeSessionId === sessionId && tab.bindState === 'bound') return // re-confirmation
    noteSessionCause(tabId, sessionId, bindCause(trigger, forkedFrom, !!tab.resumeSessionId))
    useTabsStore
      .getState()
      .updateTab(projectId, tabId, { resumeSessionId: sessionId, bindState: 'bound' })
  },

  handleSessionUnbound: (projectId, tabId) => {
    const tab = tabsOf(projectId).find((t) => t.id === tabId)
    if (!tab || tab.kind !== 'agent' || tab.status !== 'live') return
    // The last-known id is deliberately KEPT (the Owner 2026-08-19: "if we closed before finding
    // the new session id — keep the last known"); only a successful rebind overwrites it. The
    // 'unbound' state is what withholds auto-resume trust and shows the ⚠️ mark.
    if (tab.bindState === 'unbound') return
    useTabsStore.getState().updateTab(projectId, tabId, { bindState: 'unbound' })
  },

  handleSubmit: (projectId, tabId, line) => {
    const tab = tabsOf(projectId).find((t) => t.id === tabId)
    if (!tab || tab.kind !== 'agent' || tab.status !== 'live') return
    // E-025 slice 3 — the per-agent command vocabulary (data table; built-in codex is the only
    // codex-family agent, folder agents are Claude Code under a pinned config dir).
    const command = matchSessionCommand(AGENT_SESSION_COMMANDS[tab.agentId === 'codex' ? 'codex' : 'claude'], line)
    if (command === 'clear' || command === 'fork') {
      // A clear or a fork — "a new session is being created in this tab": re-enter AwaitingId
      // at the NEXT first-prompt submit. The last-known id is deliberately KEPT until the
      // rebind succeeds (ratified post-/clear-gap semantics — an app restart in the gap
      // resumes the pre-clear session, which is the best-known state).
      // Main notes the moment: the new transcript may be written now, long before that submit.
      bindPhase.set(tabId, { kind: 'await-new', trigger: command })
      void window.pomade.pty.expectNewSession(tab.termId, Date.now())
      return
    }
    if (command === 'resume') {
      // In-session `/resume` — its OWN handler (never a flag on rebind): the tab does not hunt
      // for a new id, it ADOPTS an existing one. With an explicit `<id>` argument the switch
      // happens on THIS submit — arm immediately (main validates the id on disk; a nonexistent
      // id is never bound and the window resolves to Unbound). Bare `/resume` opens the
      // interactive picker: the adopted transcript starts GROWING at the next real submit, so
      // the adopt-existing window is deferred to it.
      const arg = line.includes(' ') ? line.slice(line.indexOf(' ') + 1).trim() : ''
      bindPhase.delete(tabId)
      if (arg) {
        windowTrigger.set(tabId, 'resume')
        void window.pomade.pty.armSessionWindow(tab.termId, {
          mode: 'adopt-existing',
          submitAt: Date.now(),
          resumeId: arg
        })
      } else {
        bindPhase.set(tabId, { kind: 'adopt-existing' })
      }
      return
    }
    const phase = bindPhase.get(tabId)
    // A bind window is due when the (re)bind cycle asked for one (fresh launch, a clear, a fork,
    // `/resume`) — or as a RETRY while the tab has no trusted id (an earlier window expired
    // Unbound, or nothing ever bound): re-entering AwaitingId on a later submit costs nothing (a
    // false window is harmless — nothing qualifying appears) and raises the capture rate the
    // spec's ±window exists for.
    const needsBind = phase !== undefined || !tab.resumeSessionId || tab.bindState === 'unbound'
    if (!needsBind) return
    bindPhase.delete(tabId)
    // A retry after a clear or a fork still looks for the session that command started.
    const last = windowTrigger.get(tabId)
    const again = last === 'clear' || last === 'fork' ? last : 'retry'
    windowTrigger.set(tabId, phase === undefined ? again : phase.kind === 'adopt-existing' ? 'resume' : phase.trigger)
    void window.pomade.pty.armSessionWindow(tab.termId, {
      mode: phase?.kind === 'adopt-existing' ? 'adopt-existing' : 'await-new',
      submitAt: Date.now(),
      ...(phase?.kind === 'adopt-existing' && phase.resumeId ? { resumeId: phase.resumeId } : {})
    })
  },

  bindSessionManually: async (projectId, tabId, sessionId) => {
    const id = sessionId.trim()
    const tab = tabsOf(projectId).find((t) => t.id === tabId)
    if (!id || !tab || tab.kind !== 'agent' || tab.status !== 'live' || !tab.agentId) return false
    // Validate against the tab's EXPECTED store — the same cwd-at-launch key the revive gate
    // uses. Never bind an id the disk can't back: its resume would fail.
    const project = useWorkspaceStore.getState().projectById(projectId)
    const cwdKey = await agentReviveCwd(tab, project)
    let exists = false
    try {
      exists = await window.pomade.agents.validateSession(tab.agentId, cwdKey, id)
    } catch {
      exists = false
    }
    if (!exists) return false
    // Claim ownership in main FIRST (an owned id is never a bind candidate for any other tab),
    // then stamp the tab. handleSessionId's bookkeeping is mirrored here (phase + silence).
    void window.pomade.pty.claimSession(tab.termId, id)
    bindPhase.delete(tabId)
    windowTrigger.delete(tabId)
    forgetSessionCause(tabId) // the user names the session; Pomade cannot say why it changed
    useUnboundStore.getState().unsilence(tabId)
    useTabsStore.getState().updateTab(projectId, tabId, { resumeSessionId: id, bindState: 'bound' })
    return true
  },

  silenceUnbound: (projectId, tabId) => {
    const tab = tabsOf(projectId).find((t) => t.id === tabId)
    if (!tab || tab.kind !== 'agent') return
    useUnboundStore.getState().silence(tabId)
  },

  handleCwd: (projectId, tabId, cwd) => {
    const tab = tabsOf(projectId).find((t) => t.id === tabId)
    // A dead tab's cwd is FROZEN (it is the directory to revive/relaunch INTO). An empty report is
    // ignored rather than blanking a known directory — same rule main applies to `term.cwd`.
    if (!tab || tab.status !== 'live' || !cwd) return
    if (tab.cwd === cwd) return
    useTabsStore.getState().updateTab(projectId, tabId, { cwd })
  },

  handleExec: (projectId, tabId, { command, agentLaunch }) => {
    // The AGENT-LAUNCH GUARD, and why it lives in the payload rather than in a kind check: the exec
    // that starts an agent (`claude`, a folder agent's script) fires this event AND upgrades the tab
    // — and it fires FIRST, while the tab is still `kind: 'terminal'`. So `kind` alone would happily
    // record `claude --resume <id>` as the terminal's last command, and the very next revive would
    // pre-type an agent launch into a plain shell. Main already computed the roster match for the
    // upgrade, so it simply tells us: `agentLaunch` ⇒ not a terminal command, ignore it.
    if (agentLaunch || !command) return
    const tab = tabsOf(projectId).find((t) => t.id === tabId)
    // Plain terminals only (an agent tab's shell belongs to the CLI — a command run "inside" it is
    // the agent's business, not a shell command to restore), live only (a dead tab's field is
    // FROZEN: it is the text to pre-type when it comes back).
    if (!tab || tab.kind !== 'terminal' || tab.status !== 'live') return
    if (tab.lastExec === command) return // re-running the same command changes nothing
    useTabsStore.getState().updateTab(projectId, tabId, { lastExec: command })
  },

  handleAttention: (projectId, tabId) => {
    // The dot is not set on the active tab of the active project (the active tab never accumulates
    // a dot; opening a project alone doesn't set it), and a repeat on an already-dotted tab stays
    // a single unread. Guarded here (not in a pane effect) so a hidden — or, under an invariant
    // violation, never-mounted — project's terminal still records its attention.
    // T-403 — a group's session is in no strip: no dot to read, none to count.
    if (groupOfTabsKey(projectId) !== null) return
    const tabs = useTabsStore.getState()
    const current = (tabs.tabsByProject[projectId] ?? []).find((t) => t.id === tabId)
    const already = current && current.kind !== 'doc' ? current.attention : false
    if (!isTabInFront(projectId, tabId) && !already) {
      tabs.updateTab(projectId, tabId, { attention: true })
    }
  },

  reconcile: async (projectId, tab) => {
    if (tab.status !== 'live' || sessionTermIds.has(tab.termId)) return
    const alive = (await livenessList()).some((t) => t.termId === tab.termId && t.alive)
    if (alive) return
    // Brought back while the check ran (its revive under way, or done: a term of this run).
    const current = tabsOf(projectId).find((t) => t.id === tab.id)
    if (reviving.has(tab.id) || (current && sessionTermIds.has(current.termId))) return
    // T-114 — this used to write `status: 'dead'` (persisted). It now records a RUNTIME-ONLY
    // revive candidate and leaves every persisted payload — including `status: 'live'` — exactly
    // as the previous run left it. The flip to 'dead' happens (if at all) inside revive.
    pendingRevive.add(tab.id)
    // The project may ALREADY be open — at boot the active project's panes mount while it is
    // active, and a project opened before its panes mounted takes this path too. The activation
    // subscription at the bottom of this file covers the opposite order. T-403 — a group's session
    // has no project to wait for: it comes back at once.
    if (useWorkspaceStore.getState().activeProjectId === projectId || groupOfTabsKey(projectId) !== null) {
      await useTerminalsStore.getState().reviveProject(projectId)
    } else if (usePaneLendStore.getState().hosts[tab.id]) {
      // S-065 — a popup took it before its check ended; the subscription below saw no mark yet.
      await reviveLent(tab.id)
    }
  },

  reviveProject: async (projectId) => {
    if (pendingRevive.size === 0) return
    const targets = tabsOf(projectId).filter((t) => pendingRevive.has(t.id))
    if (targets.length === 0) return
    // Claim the marks SYNCHRONOUSLY (before the first await): a reconcile racing an activation,
    // or two reconciles landing in the same tick, must never spawn two PTYs for one tab — and
    // re-opening the project later must find nothing left to do.
    await claimRevive(projectId, targets)
  },

  reopenClosedTab: async (projectId) => {
    // Pop-loop over the top of the stack: skip an entry only when it is an OUTSIDE-workspace doc
    // whose file has vanished (the one case hydration prunes). The single yield point is the fs
    // stat for such a doc; everything else runs synchronously.
    for (;;) {
      const stack = useTabsStore.getState().reopenStackFor(projectId)
      const entry = stack[stack.length - 1]
      if (!entry) return undefined
      const tab = entry.tab
      if (tab.kind === 'doc' && typeof tab.path === 'string' && tab.path.startsWith('/')) {
        let exists = false
        try {
          await window.pomade.fs.statOutside(tab.path)
          exists = true
        } catch {
          exists = false
        }
        if (!exists) {
          useTabsStore.getState().dropReopenEntry(projectId, entry)
          continue
        }
      }
      // Re-insert at the original index (clamped) and activate; the entry leaves the stack. The
      // tab keeps its id — so its snapshot key is unchanged and, for a terminal, replay just works.
      useTabsStore.getState().restoreClosedTab(projectId, entry)
      // A live terminal/agent revives through the SAME machinery as an app restart: mark it a
      // revive candidate and run the project's revive. `reviveProject` claims the mark
      // synchronously, so the pane's own reconcile-on-mount can never double-spawn. A doc needs
      // nothing (its EditorPane loads from disk); a persisted-DEAD terminal/agent comes back as a
      // dead pane (dead-at-close stays dead, like a restore), so it is not marked for revive.
      if ((tab.kind === 'terminal' || tab.kind === 'agent') && tab.status === 'live') {
        pendingRevive.add(tab.id)
        await useTerminalsStore.getState().reviveProject(projectId)
      }
      return tab.id
    }
  }
}))

// T-168 — STORE-OWNED per-terminal event subscriptions (the state-transition leg of the pty
// event routing). The STATE-TRANSITION pty events — agent start/exit, session-id/unbound, exec,
// cwd persistence, attention — used to be subscribed from each TerminalPane's mount effect, so a
// transition landed only while that pane was mounted. Correctness rode entirely on the
// hidden-not-unmounted invariant (PaneHost keeps every project's panes mounted, display:none), and
// any violation of it was INVISIBLE data loss — e.g. a session-id bind silently skipped for a tab
// whose pane wasn't there to hear it.
//
// They now live HERE, keyed by termId and diffed off tabsByProject exactly like the reaper above:
// a term's handlers attach when its tab enters the store (creation / hydration / a relaunch or
// revive termId swap) and dispose when it leaves (any close path, or the old termId of a swap).
// Panes keep ONLY xterm-facing wiring (data / exit / fit / replay, the link-base `cwdRef`, and the
// close-guard `busyRef`).
//
// Each handler re-resolves termId → the tab's CURRENT { projectId, tabId } at fire time: a tab's
// projectId can change under a cross-project move (T-097) while its termId is stable for the pty's
// life and globally unique, so this matches the pane effects' fresh-projectId behaviour (their
// deps re-subscribed on a projectId change). The store methods own every guard (kind / status /
// bind phase), so attaching for EVERY live termId — plain terminals included — is a no-op wherever
// it doesn't apply, exactly as the panes' per-kind subscribe conditions were.
function tabLocByTermId(termId: string): { projectId: Id; tabId: Id } | null {
  for (const [projectId, tabs] of Object.entries(useTabsStore.getState().tabsByProject)) {
    for (const t of tabs) {
      if ((t.kind === 'terminal' || t.kind === 'agent') && t.termId === termId) {
        return { projectId, tabId: t.id }
      }
    }
  }
  return null
}

function subscribeTermEvents(termId: string): () => void {
  const s = (): TerminalsState => useTerminalsStore.getState()
  const offs: (() => void)[] = [
    // T-024 — the agent CLI exited back to its (still-live) host shell: downgrade the tab.
    window.pomade.pty.onAgentExit(termId, () => {
      const loc = tabLocByTermId(termId)
      if (loc) s().handleAgentExit(loc.projectId, loc.tabId)
    }),
    // T-024, both ways — a roster agent command ran in this shell: upgrade the tab (and stamp the
    // E-025 launch leg on a button-launched agent tab too).
    window.pomade.pty.onAgentStart(termId, (payload) => {
      const loc = tabLocByTermId(termId)
      if (loc) s().handleAgentStart(loc.projectId, loc.tabId, payload)
    }),
    // T-113 (E-022) / E-025 — the prompt-gated bind outcome: the LIVE session id of this pty's agent.
    window.pomade.pty.onSessionId(termId, (sessionId, forkedFrom) => {
      const loc = tabLocByTermId(termId)
      if (loc) s().handleSessionId(loc.projectId, loc.tabId, sessionId, forkedFrom)
    }),
    // E-025 — a bind window closed with no uniquely-attributable id (the ⚠️ affordance).
    window.pomade.pty.onSessionUnbound(termId, () => {
      const loc = tabLocByTermId(termId)
      if (loc) s().handleSessionUnbound(loc.projectId, loc.tabId)
    }),
    // T-115 (E-022) — a command executed at this pty's shell; persisted as `lastExec`.
    window.pomade.pty.onExec(termId, (payload) => {
      const loc = tabLocByTermId(termId)
      if (loc) s().handleExec(loc.projectId, loc.tabId, payload)
    }),
    // T-114 (E-022) — this pty reported a new working directory; PERSISTED onto the tab (the pane
    // keeps its own onCwd for the link-resolution `cwdRef`, an xterm-facing concern).
    window.pomade.pty.onCwd(termId, (cwd) => {
      const loc = tabLocByTermId(termId)
      if (loc) s().handleCwd(loc.projectId, loc.tabId, cwd)
    }),
    // T-056 / T-151 — a turn-end / notification attention event; sets the tab's unread dot.
    window.pomade.pty.onAttention(termId, () => {
      const loc = tabLocByTermId(termId)
      if (loc) s().handleAttention(loc.projectId, loc.tabId)
    })
  ]
  return () => {
    for (const off of offs) off()
  }
}

// The tab-lifecycle subscription diff, twin of the PTY reaper: attach on a termId's first
// appearance, dispose on its departure. A workspace switch clears tabsByProject wholesale, so
// every term's handlers are disposed with it — no special case.
const subscribedTermIds = new Map<string, () => void>()
useTabsStore.subscribe((state) => {
  const now = new Set<string>()
  for (const tabs of Object.values(state.tabsByProject)) {
    for (const t of tabs) {
      if (t.kind === 'terminal' || t.kind === 'agent') now.add(t.termId)
    }
  }
  for (const termId of now) {
    if (!subscribedTermIds.has(termId)) subscribedTermIds.set(termId, subscribeTermEvents(termId))
  }
  for (const [termId, off] of subscribedTermIds) {
    if (!now.has(termId)) {
      off()
      subscribedTermIds.delete(termId)
    }
  }
})

// T-114 (E-022) — revive trigger: PROJECT OPEN.
//
// The boot-time active project is handled by `reconcile` itself (it fires the revive when the tab's
// project is already the active one), which also covers "opened before its panes mounted". This
// subscription covers the other direction: a project opened LATER, whose pending marks were
// recorded at boot. Opening it again is a no-op (the marks are consumed).
//
// A WORKSPACE SWITCH (`root` changes) drops every pending mark: those tabIds belong to the old
// workspace, whose ptys were disposed and whose tab caches workspace-store clears. The new
// workspace's restored tabs are then marked afresh by their own pane mounts and follow the same
// rules from the new boot-active project onwards.
let lastActiveProjectId = useWorkspaceStore.getState().activeProjectId
let lastWorkspaceRoot = useWorkspaceStore.getState().root
useWorkspaceStore.subscribe((state) => {
  if (state.root !== lastWorkspaceRoot) {
    lastWorkspaceRoot = state.root
    pendingRevive.clear()
  }
  if (state.activeProjectId !== lastActiveProjectId) {
    lastActiveProjectId = state.activeProjectId
    void useTerminalsStore.getState().reviveProject(state.activeProjectId)
  }
})

// S-065 — revive trigger: SHOWN IN A POPUP. A popup over an app's screen lends a tab's pane into its
// box (`pane-lend-store.ts`); a pending tab it shows comes back at once, alone — its project need not
// be opened. A tab lent before its pane's check marked it is covered by `reconcile` itself.
usePaneLendStore.subscribe((state, prev) => {
  if (pendingRevive.size === 0 || state.hosts === prev.hosts) return
  for (const tabId of Object.keys(state.hosts)) {
    if (!prev.hosts[tabId]) void reviveLent(tabId)
  }
})
