// Pomade — E-034 attached terminals, main's half (docs/modules/terminal/attached-terminals.md).
//
// An attached tab shows a session an app's keeper holds. Main follows the session for the tab
// (`followSession`, pomade-kit/node): it connects to the owning app's keeper at its fixed socket,
// `<userData>/run/keepers/<appId>.sock`, attaches, and reconnects after a keeper update or restart
// — resuming from what it saw when the keeper still holds it. Pomade never calls the owner to
// attach (PLATFORM rule 4): the reference `{ app, session }` and the socket are enough. What the
// keeper sends reaches the tab's pane as `EV.attachedEvent`; the session's live output also runs
// through the kit's attention scanner, like a PTY's.
//
// The keeper is the terminal of record: it answers the program's terminal queries, so the pane
// forwards only what the user did (keystrokes, mouse, focus) and pastes as `paste`.

import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { app, type IpcMain } from 'electron'

import { checkSessionRef, keeperSocketPath, type SessionRef } from 'pomade-kit/protocol'
import { followSession, type Follower } from 'pomade-kit/node'
import { AttentionScanner } from 'pomade-kit/scanners'

import { CH, EV } from '@shared/ipc-api'
import type { AttachedEvent, AttachedEventPayload, AttachedState } from '@shared/types'
import { appsScanned, isDisabled, knownAppIds, onAppsChanged } from './app-registry'
import { publishPlatformEventTo } from './event-bus'
import { defineHandler } from './ipc'
import { safeBroadcast } from './windows'

/** How Pomade introduces itself to a keeper. */
const CALLER = 'pomade'

interface Attachment {
  ref: SessionRef
  follower: Follower
  scanner: AttentionScanner
  /** The session on screen has ended already (attached after its end, or its exit was seen). */
  ended: boolean
  /** The tab's size, last asked for. */
  cols: number
  rows: number
}

const attachments = new Map<string, Attachment>()

/** `appId`'s keeper socket in this Pomade's user data. */
export function keeperSocketFor(appId: string): string {
  return keeperSocketPath(app.getPath('userData'), appId)
}

/** Make the keepers' socket folder (0700) — before a backend that binds there starts. */
export function ensureKeeperSocketDir(): void {
  const dir = dirname(keeperSocketFor('x'))
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
}

function emit(tabId: string, event: AttachedEvent): void {
  const payload: AttachedEventPayload = { tabId, event }
  safeBroadcast(EV.attachedEvent, payload)
}

/** An exit the user did not cause wants attention, like a terminal's natural exit; a stop (from
 *  this tab, or the owner's own) does not. */
function exitWantsAttention(reason: string): boolean {
  return reason !== 'stopped' && reason !== 'stopped-by-you'
}

type Away = Extract<AttachedState['kind'], 'app-removed' | 'app-disabled'>

/** Why no keeper of the app runs: the registry does not know it (it was removed — also while Pomade was
 *  closed), or the user disabled it. Null for any other app. */
function awayReason(appId: string): Away | null {
  if (!knownAppIds().includes(appId)) return 'app-removed'
  return isDisabled(appId) ? 'app-disabled' : null
}

/** Tabs that say their app is removed or disabled, with what they would follow: the app coming back
 *  (installed, linked or enabled again) attaches them. */
const away = new Map<string, { ref: SessionRef; cols: number; rows: number; why: Away }>()

/** The tab says so and follows nothing: the keeper ended with the app. */
function appAway(tabId: string, why: Away, ref: SessionRef, cols: number, rows: number): void {
  away.set(tabId, { ref, cols, rows, why })
  emit(tabId, { type: 'state', state: { kind: why } })
}

/** Opens waiting for the registry's first scan, by tab: a close meanwhile cancels the open. */
const pendingOpens = new Map<string, symbol>()

async function open(tabId: string, ref: SessionRef, cols: number, rows: number): Promise<void> {
  const token = Symbol(tabId)
  pendingOpens.set(tabId, token)
  await appsScanned()
  if (pendingOpens.get(tabId) !== token) return
  pendingOpens.delete(tabId)
  away.delete(tabId)
  const why = awayReason(ref.app)
  if (why) {
    close(tabId)
    appAway(tabId, why, ref, cols, rows)
    return
  }
  const existing = attachments.get(tabId)
  if (existing && existing.ref.app === ref.app && existing.ref.session === ref.session) {
    existing.cols = cols
    existing.rows = rows
    existing.follower.resize(cols, rows)
    existing.follower.resync()
    return
  }
  existing?.follower.close()
  const scanner = new AttentionScanner(() => emit(tabId, { type: 'attention' }))
  const a: Attachment = {
    ref,
    scanner,
    ended: false,
    cols,
    rows,
    follower: followSession(
      { socketPath: keeperSocketFor(ref.app), app: CALLER, role: 'viewer', session: ref.session, cols, rows },
      {
        onState: (state) => emit(tabId, { type: 'state', state }),
        onSnapshot: (data, info, resync) => {
          a.ended = info.state === 'exited'
          emit(tabId, { type: 'snapshot', data, info, resync })
        },
        onDelta: (data, info) => {
          a.ended = info.state === 'exited'
          scanner.push(data)
          emit(tabId, { type: 'delta', data, info })
        },
        onOutput: (data) => {
          scanner.push(data)
          emit(tabId, { type: 'output', data })
        },
        onResized: (c, r) => emit(tabId, { type: 'resized', cols: c, rows: r }),
        onExit: (exit) => {
          emit(tabId, { type: 'exit', exit })
          if (!a.ended && exitWantsAttention(exit.reason)) emit(tabId, { type: 'attention' })
          a.ended = true
        },
        onInfo: (info) => emit(tabId, { type: 'info', info })
      }
    )
  }
  attachments.set(tabId, a)
}

function close(tabId: string): void {
  pendingOpens.delete(tabId)
  away.delete(tabId)
  attachments.get(tabId)?.follower.close()
  attachments.delete(tabId)
}

/** The registry changed: tabs on a removed or disabled app's sessions stop following them; tabs on an
 *  app that is back follow their session again. */
function followRegistry(): void {
  for (const [tabId, a] of [...attachments]) {
    const why = awayReason(a.ref.app)
    if (!why) continue
    close(tabId)
    appAway(tabId, why, a.ref, a.cols, a.rows)
  }
  for (const [tabId, r] of [...away]) {
    const why = awayReason(r.ref.app)
    if (!why) void open(tabId, r.ref, r.cols, r.rows)
    else if (why !== r.why) appAway(tabId, why, r.ref, r.cols, r.rows)
  }
}

/** Stop following every session (the workspace closes or Pomade quits); the sessions run on. */
export function closeAllAttachments(): void {
  for (const tabId of [...attachments.keys()]) close(tabId)
}

export function registerAttachedTerminals(ipc: IpcMain): void {
  onAppsChanged(followRegistry)
  defineHandler(ipc, CH.attached.open, async (_e, tabId, session, cols, rows) => {
    const ref = checkSessionRef(session)
    if (!ref.ok) throw new Error(ref.message)
    await open(tabId, ref.value, cols, rows)
  })
  defineHandler(ipc, CH.attached.close, (_e, tabId) => close(tabId))
  defineHandler(ipc, CH.attached.input, (_e, tabId, data) => attachments.get(tabId)?.follower.input(data))
  defineHandler(ipc, CH.attached.paste, (_e, tabId, text) => attachments.get(tabId)?.follower.paste(text))
  defineHandler(ipc, CH.attached.resize, (_e, tabId, cols, rows) => {
    const a = attachments.get(tabId)
    if (!a) return
    a.cols = cols
    a.rows = rows
    a.follower.resize(cols, rows)
  })
  defineHandler(ipc, CH.attached.stop, async (_e, tabId) => {
    await attachments.get(tabId)?.follower.stop()
  })
  defineHandler(ipc, CH.attached.action, (_e, session, action, projectId) => {
    const ref = checkSessionRef(session)
    if (!ref.ok) throw new Error(ref.message)
    publishPlatformEventTo(ref.value.app, 'attachedTab.action', { session: ref.value, action, projectId })
  })
}
