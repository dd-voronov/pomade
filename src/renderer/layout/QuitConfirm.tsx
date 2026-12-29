// Pomade — T-098 / T-187 quit confirmation. Main intercepts EVERY quit path (Cmd+Q, app-menu Quit,
// the red traffic light, Cmd+Shift+W) and asks here; nothing exits until `app.confirmQuit()`
// is called. Deliberate friction, per spec — up to three SEQUENTIAL stages (one scrim at a time):
//   1. always → "Quit Pomade?" (Cancel / Quit). When crewmates are at work and no session would be
//      lost (below), it says where they are and that they can be continued (S-066).
//   2. when a live session would be LOST → a stronger confirm with the REAL counts (Cancel / Quit
//      anyway); crewmates at work are named there too.
//   3. (T-187) when ≥1 doc tab is dirty in ANY project (hidden panes included — panes are never
//      unmounted) → a data-loss confirm: Save all docs / Discard all changes / Cancel.
// Stages 2 and 3 each appear only when their condition holds, always AFTER the ones before them
// (docs is last). Cancel · Esc · scrim-click · × at any stage aborts the whole quit; the next quit
// attempt re-runs the flow from stage one.
//
// What a quit loses (S-066). A live agent tab whose session is bound (`resumeSessionId`, and not
// `bindState: 'unbound'`) comes back on that session after the next start — the revive runs the
// agent's resume command (terminals-store `reviveTab`) — so its context is kept, crewmate or not. A
// live agent tab with no bound session comes back as a dead pane, and a live terminal's processes
// end: those are the sessions stage 2 warns about. Of the kept ones, the crewmates (agent tabs an app
// launched with `crewmate`, T-404) and the group sessions (T-403) that are on a turn (`working`) are
// cut off mid-turn while nobody watches them, so the dialog names them by project, and a group's
// session as "the Group Leader of <group>", counted apart from the crewmates. T-411 — the agents an app's
// backend runs itself and reports to be in the middle of work (`work.report`) count with them, under the
// words the app gives: the same words are the same kind.
//
// The stages are SEQUENTIAL (one scrim at a time), not stacked: stacking full-viewport scrims buys
// nothing and only invites z-index/Esc-ordering bugs. The escalation is carried by the copy and the
// danger-variant button.
//
// T-187 "Save all docs": every dirty doc is saved through its pane's NORMAL save pipeline (T-142
// conflict guard, T-095 refusal guard) via the tabs-store save-guard registry. A doc that CANNOT be
// saved unattended (untitled, refused, unconfirmed outside-workspace, on-disk conflict) is surfaced
// by name and the quit is ABORTED — never silently discarded.

import { useEffect, useState } from 'react'

import type { WorkingAgent } from 'pomade-kit/protocol'

import type { QuitRequest } from '@shared/ipc-api'
import { groupOfTabsKey } from '@shared/group-sessions'
import { Modal } from '../components/Modal'
import { Button } from '../components/fields'
import { useAgentLiveStore } from '../stores/agent-live-store'
import { useTabsStore } from '../stores/tabs-store'
import { useWorkspaceStore, WORKSPACE_PROJECT } from '../stores/workspace-store'
import { atWorkPhrase, CREWMATE, GROUP_LEADER, groupAtWork, keepsSession, runningPhrase, type LiveCounts } from './quit-model'

/** Cross main's authoritative live-pty set with the tab kinds only the renderer knows.
 *  A session counts when the tab is a terminal/agent tab, its own status is 'live', AND main
 *  still has that pty alive — so restored-dead tabs (T-023) and a stale live flag can never
 *  inflate the number. Counted per termId across ALL projects and groups (a quit takes the whole
 *  app down, not just the active project). An agent that is in a tab and in an app's report too counts
 *  twice: a report is of agents that run in no tab. */
function countLive({ liveTermIds, reported }: QuitRequest): LiveCounts {
  const live = new Set(liveTermIds)
  const counted = new Set<string>()
  const states = useAgentLiveStore.getState().states
  const { projects, groups } = useWorkspaceStore.getState()
  const crewmates: WorkingAgent[] = []
  const groupLeaders: WorkingAgent[] = []
  let agents = 0
  let terminals = 0
  for (const [key, tabs] of Object.entries(useTabsStore.getState().tabsByProject)) {
    const groupId = groupOfTabsKey(key)
    for (const tab of tabs) {
      if (tab.kind !== 'terminal' && tab.kind !== 'agent') continue
      if (tab.status !== 'live' || !live.has(tab.termId) || counted.has(tab.termId)) continue
      counted.add(tab.termId)
      if (tab.kind === 'terminal') terminals += 1
      else if (!keepsSession(tab)) agents += 1
      else if (states[tab.termId] !== 'working') continue
      else if (groupId !== null) groupLeaders.push({ place: { group: groupId }, ...GROUP_LEADER })
      else if (tab.crewmate) crewmates.push({ place: { project: key }, ...CREWMATE })
    }
  }
  return {
    agents,
    terminals,
    atWork: groupAtWork([...crewmates, ...groupLeaders, ...reported], [WORKSPACE_PROJECT, ...projects], groups)
  }
}

type Stage = 'quit' | 'sessions' | 'docs' | 'docs-blocked'
type Flow = { stage: Stage; counts: LiveCounts; blocked?: string[] } | null

/** How many doc tabs are dirty right now, across ALL projects (hidden panes included). Read live
 *  from the store at decision time — the quit flow is modal, so nothing edits a doc meanwhile. */
function hasDirtyDocs(): boolean {
  return useTabsStore.getState().dirtyDocs().length > 0
}

export function QuitConfirm(): React.JSX.Element | null {
  const [flow, setFlow] = useState<Flow>(null)
  // T-187 — guards the async "Save all docs" so a double-click can't re-run the sweep.
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    return window.pomade.app.onConfirmQuit((req: QuitRequest) => {
      // Main re-sends on every further quit attempt while the flow is open (it keeps no dialog
      // state), so a repeat must be a complete no-op: never a second dialog, never a bounce
      // back to stage one. The counts are main's snapshot from the moment the quit was
      // attempted — the moment that semantically matters ("were sessions running when you hit
      // Cmd+Q?") — so stage two never has to re-query.
      setFlow((current) => current ?? { stage: 'quit', counts: countLive(req) })
    })
  }, [])

  if (!flow) return null

  const abort = (): void => {
    setFlow(null)
    setSaving(false)
  }
  const quitNow = (): void => void window.pomade.app.confirmQuit()
  const { agents, terminals } = flow.counts
  const crewmates = atWorkPhrase(flow.counts.atWork)
  const losing = agents + terminals > 0

  // Advance from the "Quit Pomade?" stage: sessions (if any would be lost) → docs (if dirty) → quit.
  const afterQuitStage = (): void => {
    if (losing) setFlow({ ...flow, stage: 'sessions' })
    else if (hasDirtyDocs()) setFlow({ ...flow, stage: 'docs' })
    else quitNow()
  }
  // Advance from the "Sessions still running" stage: docs (if dirty) → quit.
  const afterSessionsStage = (): void => {
    if (hasDirtyDocs()) setFlow({ ...flow, stage: 'docs' })
    else quitNow()
  }
  // T-187 — save every dirty doc through the normal pipeline. If any can't be saved unattended,
  // surface them by name and ABORT the quit; otherwise continue quitting.
  const saveAll = (): void => {
    if (saving) return
    setSaving(true)
    void (async () => {
      const blocked = await useTabsStore.getState().saveAllDirtyDocs()
      if (blocked.length > 0) {
        setSaving(false)
        setFlow({ stage: 'docs-blocked', counts: flow.counts, blocked: blocked.map((b) => b.title) })
      } else {
        quitNow()
      }
    })()
  }

  // E-035 — Discard all keeps every dirty doc's unsaved state as a discarded draft (7 days, user
  // data) before the quit continues.
  const discardAll = (): void => {
    if (saving) return
    setSaving(true)
    void useTabsStore
      .getState()
      .discardAllDirtyDocs()
      .finally(quitNow)
  }

  if (flow.stage === 'quit') {
    return (
      <Modal
        title="Quit Pomade?"
        onClose={abort}
        testId="quit-confirm"
        width={420}
        footer={
          <>
            <Button data-testid="quit-cancel" onClick={abort}>
              Cancel
            </Button>
            <Button variant="primary" data-testid="quit-ok" onClick={afterQuitStage}>
              Quit
            </Button>
          </>
        }
      >
        {crewmates && !losing ? (
          <p style={{ margin: 0, lineHeight: 'var(--lh)' }} data-testid="quit-crewmates-message">
            {crewmates}
          </p>
        ) : (
          <p style={{ margin: 0, lineHeight: 'var(--lh)' }}>Cancel keeps every tab and session exactly as it is.</p>
        )}
      </Modal>
    )
  }

  if (flow.stage === 'sessions') {
    return (
      <Modal
        title="Sessions still running"
        onClose={abort}
        testId="quit-confirm-sessions"
        width={420}
        footer={
          <>
            <Button data-testid="quit-sessions-cancel" onClick={abort}>
              Cancel
            </Button>
            <Button variant="danger" data-testid="quit-sessions-ok" onClick={afterSessionsStage}>
              Quit anyway
            </Button>
          </>
        }
      >
        <p style={{ margin: 0, lineHeight: 'var(--lh)' }} data-testid="quit-sessions-message">
          {runningPhrase(flow.counts)}
        </p>
        {crewmates && (
          <p style={{ margin: 'var(--space-3) 0 0', lineHeight: 'var(--lh)' }} data-testid="quit-crewmates-message">
            {crewmates}
          </p>
        )}
      </Modal>
    )
  }

  if (flow.stage === 'docs') {
    const count = useTabsStore.getState().dirtyDocs().length
    const phrase =
      count === 1 ? '1 document has unsaved changes.' : `${count} documents have unsaved changes.`
    return (
      <Modal
        title="Unsaved documents"
        onClose={abort}
        testId="quit-confirm-docs"
        width={440}
        footer={
          <>
            <Button data-testid="quit-docs-cancel" onClick={abort}>
              Cancel
            </Button>
            <Button variant="danger" data-testid="quit-docs-discard" disabled={saving} onClick={discardAll}>
              Discard all changes
            </Button>
            <Button
              variant="primary"
              data-testid="quit-docs-save-all"
              disabled={saving}
              onClick={saveAll}
            >
              Save all docs
            </Button>
          </>
        }
      >
        <p style={{ margin: 0, lineHeight: 'var(--lh)' }} data-testid="quit-docs-message">
          {phrase} Save all before quitting, or discard them.
        </p>
      </Modal>
    )
  }

  // stage === 'docs-blocked' — a mid-save-all doc couldn't be saved unattended; the quit was
  // aborted so nothing is lost. Name the offenders; a single OK dismisses (the app stays).
  return (
    <Modal
      title="Couldn't save some documents"
      onClose={abort}
      testId="quit-confirm-docs-blocked"
      width={460}
      footer={
        <Button variant="primary" data-testid="quit-docs-blocked-ok" onClick={abort}>
          OK
        </Button>
      }
    >
      <p style={{ margin: 0, lineHeight: 'var(--lh)' }} data-testid="quit-docs-blocked-message">
        These documents couldn’t be saved automatically: {(flow.blocked ?? []).join(', ')}. Quitting
        was cancelled so nothing is lost — save or resolve them, then quit again.
      </p>
    </Modal>
  )
}
