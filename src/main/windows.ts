// Pomade — shared BrowserWindow helpers: the one broadcast path and the one focused-window
// picker, so every module that talks to "all renderer windows" or "the window to anchor a
// native dialog on" goes through the same, hardened idiom instead of a hand-rolled copy.

import {
  BrowserWindow,
  dialog,
  type BaseWindow,
  type MessageBoxOptions,
  type OpenDialogOptions,
  type OpenDialogReturnValue
} from 'electron'

import { isAgentPageWindow } from './agent-pages/window-mark'

// T-037 — set once the app is quitting for good. Suppresses every broadcast (the windows are
// being torn down), so a late event (pty exit, fs-watch tick, git sync report, wake notice)
// racing the quit can't send into a webContents Electron is disposing.
let shuttingDown = false

/** Flip the shutdown flag. Idempotent, never reset — the app only quits once. */
export function setShuttingDown(): void {
  shuttingDown = true
}

/** True once `setShuttingDown()` has been called. */
export function isShuttingDown(): boolean {
  return shuttingDown
}

/** Pomade's own windows: every `BrowserWindow` but the hidden ones agents' pages live in, which take no
 *  message of Pomade's, answer none, and are no place for a dialog. */
export function appWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((win) => !isAgentPageWindow(win))
}

/** Send `channel`/`payload` to every live renderer window. Dropped entirely once the app is
 *  quitting (see `setShuttingDown`), and wrapped per-window so a webContents torn down between
 *  the `isDestroyed()` check and the `send` (a real race, not hypothetical — T-037) can't throw
 *  out of the loop and stop the remaining windows from receiving it. */
export function safeBroadcast(channel: string, payload?: unknown): void {
  if (shuttingDown) return
  for (const win of appWindows()) {
    if (win.isDestroyed()) continue
    try {
      win.webContents.send(channel, payload)
    } catch {
      /* window/webContents torn down between the check and the send */
    }
  }
}

/** The focused window, falling back to the first live one — the shared anchor for a native
 *  dialog (a picker with no anchor still works, just without window-modal behavior). In test
 *  mode (T-078) the window is deliberately never activated, so `getFocusedWindow()` is null
 *  there and this always falls through to the first live window. */
export function focusedOrFirstWindow(): BrowserWindow | undefined {
  return (
    BrowserWindow.getFocusedWindow() ?? appWindows().find((w) => !w.isDestroyed())
  )
}

/** `dialog.showOpenDialog`, anchored to the focused (or first live) window when one exists —
 *  same idiom as `focusedOrFirstWindow`, just applied to the one dialog call every native
 *  picker in main makes. A window-modal dialog when possible, an unanchored one when not
 *  (e.g. no window yet, or test mode's deliberately-unfocused window). */
export function showDialog(opts: OpenDialogOptions): Promise<OpenDialogReturnValue> {
  const win = focusedOrFirstWindow()
  return win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts)
}

/** Testing hook (NODE_ENV=test only, docs/contracts/test-hooks.md): a spec queues the button
 *  labels to answer with — seeded from `POMADE_TEST_ALERT_ANSWERS` (a JSON array) for alerts shown
 *  before a spec can reach main — and reads every alert shown. With no answer queued (or an unknown
 *  label) the alert takes its cancel button; a real alert never opens under test. */
interface AlertHook {
  answers: string[]
  shown: { message: string; detail?: string; buttons: string[] }[]
}

function alertHook(): AlertHook {
  const g = globalThis as { __pomadeAlerts?: AlertHook }
  if (!g.__pomadeAlerts) {
    let answers: string[] = []
    try {
      const raw: unknown = JSON.parse(process.env['POMADE_TEST_ALERT_ANSWERS'] ?? '[]')
      if (Array.isArray(raw)) answers = raw.filter((a): a is string => typeof a === 'string')
    } catch {
      /* not JSON — no answers */
    }
    g.__pomadeAlerts = { answers, shown: [] }
  }
  return g.__pomadeAlerts
}

/** A native alert (`dialog.showMessageBox`), anchored like `showDialog` unless it belongs to the window
 *  `on` (and goes when `signal` aborts); resolves to the index of
 *  the button chosen. `cancelId` is required: it is the answer to Esc and, under test, to an
 *  alert no spec answered. */
export async function showAlert(
  opts: MessageBoxOptions & { buttons: string[]; cancelId: number },
  on?: BaseWindow
): Promise<number> {
  if (process.env.NODE_ENV === 'test') {
    const hook = alertHook()
    hook.shown.push({ message: opts.message, detail: opts.detail, buttons: [...opts.buttons] })
    const i = opts.buttons.indexOf(hook.answers.shift() ?? '')
    return i >= 0 ? i : opts.cancelId
  }
  const win = on ?? focusedOrFirstWindow()
  const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
  return r.response
}

export interface PickRequest {
  /** Absolute folder the picker opens in. */
  defaultPath: string
  message: string
  /** A file picker's extensions (lowercase, no dot); absent for a folder picker or any file. */
  extensions?: string[]
}

/** Testing hook (NODE_ENV=test only, docs/contracts/test-hooks.md): a spec queues the user's
 *  choices — absolute paths, or null to cancel; seeded from `POMADE_TEST_PICK_ANSWERS` (a JSON
 *  array) for a picker shown before a spec can reach main — and reads every request. With no
 *  answer queued the picker is cancelled; a real dialog never opens under test. */
interface PickHook {
  answers: (string | null)[]
  requests: PickRequest[]
}

/** Under test, the answer a picker gives `req` (see `PickHook`). */
export function testPickAnswer(req: PickRequest): string | null {
  const g = globalThis as { __pomadePick?: PickHook }
  if (!g.__pomadePick) {
    let answers: (string | null)[] = []
    try {
      const raw: unknown = JSON.parse(process.env['POMADE_TEST_PICK_ANSWERS'] ?? '[]')
      if (Array.isArray(raw)) answers = raw.filter((a): a is string | null => a === null || typeof a === 'string')
    } catch {
      /* not JSON — no answers */
    }
    g.__pomadePick = { answers, requests: [] }
  }
  g.__pomadePick.requests.push(req)
  return g.__pomadePick.answers.shift() ?? null
}
