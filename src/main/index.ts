// Pomade — main process entry.
// Registers one service per line; leaves explicit anchors for later waves.

import { app, BrowserWindow, ipcMain, Menu, powerMonitor, screen } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import type { ZoomStep } from '@shared/browser'
import { CH, EV } from '@shared/ipc-api'
import {
  configStore,
  registerConfigStore,
  flushPendingWrites,
  onWorkspaceTeardown,
  onWorkspaceReady,
  onQuitChosen
} from './config-store'
import { registerFsService, stopAllWatchers, warmNameIndex, resetNameIndex } from './fs-service'
// WAVE2B: pty + agents services.
import { registerPtyManager, ptyManager } from './pty-manager'
import { registerAgentService } from './agent-service'
import { registerAgentSessions } from './agent-sessions'
// WAVE3: git service.
import { registerGitRuns } from './git-runs'
import { registerGitService } from './git-service'
import { refusedUnderTest } from './owner-paths'
import { defineHandler } from './ipc'
import { registerLocalHistory, startLocalHistory } from './local-history'
import { pruneDrafts, registerRecoveryStore } from './recovery-store'
import { stopDocWatch } from './doc-watch'
import { appWindows, focusedOrFirstWindow, safeBroadcast } from './windows'
// E-027: app hosting — the app registry (pomade-app:// + discovery) and the Host API.
import { registerAppScheme, startAppRegistry } from './app-registry'
import { registerHostApi } from './host-api'
import { registerEventBus } from './event-bus'
import { readTheme, registerTheme, windowColour } from './theme'
import { registerThemeRotation, takeThemeTurn } from './theme-rotation'
import { registerNoticeQueue } from './notice-queue'
// E-028: app backends and commands — the Host API socket.
import { closeHostSocketToNewClients, registerHostSocket, startHostSocket, stopHostSocket } from './host-socket'
import { reapLeftoverBackends, registerAppBackends, stopAllBackends } from './app-backends'
import { registerPowerEvents } from './power'
import { workReports } from './work-reports'
import { registerAttachedTerminals } from './attached-terminals'
import { refreshCommands, registerAppCommands } from './app-commands'
import { launchSpec, rendererProblem } from './app-commands-core'
import { registerAppLaunchd } from './app-launchd'
import { registerAppScopeFolders, sweepRemovedApps } from './app-scope-folders'
// T-420 — the pages apps' agents work on.
import { closeAgentPages, registerAgentPages } from './agent-pages'
import { registerAgentPagesIpc } from './agent-pages/ipc'
import { installBundledApps } from './bundled-apps'
import { registerAppKeepers } from './app-keepers'
import { registerAppDisabling } from './app-disable'
import { registerAppQuickActions } from './app-quick-actions'
import { followWindowFocused } from './window-focused'
import { followWindowVisible } from './window-visible'
import { isToggleSidePanel } from './window-shortcuts'
// T-334 — the performance log and profile capture.
import { captureProfile, finishPerfLog, registerPerfLog, startPerfLog } from './perf-log'
// T-134 — the per-workspace lock.
import { QUIT, markLocksQuitting, releaseAllLocks } from './workspace-lock'
// T-253 — the exit deadline: a bound on Chromium's teardown after app.exit.
import { armExitDeadline, startExitDeadline } from './exit-deadline'
// T-424 — asked to open while it quits, Pomade starts again.
import { reopenCommand, startsAgain } from './quit-reopen'
// T-346 — main's own inputs, taken out of the environment first.
import { REFUSED, mainEnv, takeInputs } from './main-inputs'
import { MAIN_ENV } from './main-inputs-core'
// E-054 — the browser: each <webview> locked as it attaches, its session, the focused page.
import {
  attachBrowser,
  closeFocusedPageDevTools,
  registerBrowser,
  reloadFocusedPage,
  toggleFocusedPageDevTools,
  zoomFocusedPage,
  zoomWindow
} from './browser'
import { LOCAL_PAGE_SCHEME_PRIVILEGES } from './local-pages'
// E-055 — pictures: their scheme and the zoom of the one that has the keyboard.
import { PICTURE_SCHEME_PRIVILEGES, registerPictures, startPictures, zoomPicture } from './pictures'

/** The built renderer, next to the main bundle. */
const RENDERER_INDEX = join(__dirname, '../renderer/index.html')

takeInputs()

// T-287 — a dev Pomade started without its dev server (as `host.json`'s launch starts it) shows the
// built renderer; with none built it quits at once, so a launch fails fast instead of opening an
// empty window.
const noRenderer = rendererProblem(app.isPackaged, process.env['ELECTRON_RENDERER_URL'], RENDERER_INDEX, existsSync)
if (noRenderer) {
  console.error(noRenderer)
  process.exit(1)
}

// E-027 — the pomade-app:// scheme's privileges can only be declared before app `ready`, and E-054's
// local-page:// and E-055's pomade-picture:// with them.
registerAppScheme([LOCAL_PAGE_SCHEME_PRIVILEGES, PICTURE_SCHEME_PRIVILEGES])

// Redirect all app-level storage (incl. app.json) when POMADE_MAIN_USER_DATA names a folder.
// Must run before app is ready. A test run has only its own user data folder: without one, or
// handed the Owner's real one (`owner-paths.ts`), it quits before writing anything.
const userDataOverride = mainEnv()[MAIN_ENV.userData]
if (
  process.env['NODE_ENV'] === 'test' &&
  !(userDataOverride?.trim() && !refusedUnderTest(mainEnv(), MAIN_ENV.userData, userDataOverride, homedir()))
) {
  console.error(`Pomade (test run): no test user data folder (${MAIN_ENV.userData}) — quitting.`)
  process.exit(1)
}
if (userDataOverride && userDataOverride.trim()) {
  app.setPath('userData', userDataOverride)
} else if (!app.isPackaged) {
  // T-007 — dev/stable isolation. A `npm run dev` instance must never share app-level
  // storage with the INSTALLED Pomade.app: the dev app name ("pomade") and the packaged
  // productName ("Pomade") collide into one dir on case-insensitive APFS, so a dev
  // experiment could corrupt the stable app's app.json (or hold conflicting schema).
  // Dev gets its own home; the packaged app keeps the default.
  app.setPath('userData', join(app.getPath('appData'), 'pomade-dev'))
}

let mainWindow: BrowserWindow | null = null

// T-078 — unobtrusive e2e windows. The suite runs 4 app instances in parallel; by default
// each one would activate itself, stealing keyboard focus, yanking macOS to the Space it
// was created on and bouncing 4 dock icons. In test mode the window therefore NEVER
// activates: it is revealed with `showInactive()` (never `show()`/`focus()`/`moveTop()` —
// those all activate the app), parked in the far screen corner and made transparent, and
// the dock icon is suppressed.
// Nor can macOS activate it on its own: switching Spaces activates the app whose window is in
// front on the new Space, which a test window shown with `showInactive()` often is, and the active
// app takes the Owner's keystrokes. So the app's activation policy is `prohibited` (no Dock icon,
// never the active app) and its windows are not focusable (never key or main).
// It is still genuinely *shown*, on purpose: a window that is never shown reports
// `document.visibilityState === 'hidden'`, which pauses requestAnimationFrame and breaks
// xterm/CodeMirror measurement. Inactive-but-visible keeps rendering fully live while
// Playwright drives input over CDP (which does not need an active window).
// Escape hatch for a spec that genuinely needs real OS activation: POMADE_TEST_ACTIVATE=1
// (none today — every opt-in reintroduces the disturbance, so justify it in the spec).
// Bracket-notation env reads so no bundler can statically inline them.
const testMode = process.env['NODE_ENV'] === 'test'
const unobtrusive = testMode && process.env['POMADE_TEST_ACTIVATE'] !== '1'

// T-348 — a background start (POMADE_MAIN_BACKGROUND=1): an agent starts the test build while the
// Owner works in another app. Pomade never activates itself — the window is revealed with
// `showInactive()` behind the other apps' windows, at its normal place and opacity, and nothing
// Pomade does by itself later calls `show()` / `focus()` / `restore()` (each activates the app or
// pulls the window forward). The Owner brings it forward by clicking its Dock icon or window; a
// window the Owner reopens from the Dock shows as usual, the app being active by then. Everything
// else is the normal build's. In test mode the window stays test mode's unobtrusive one
// (transparent, parked off-screen); only the reveal is the background start's.
const background = mainEnv()[MAIN_ENV.background] === '1'

// T-098 — quit confirmation. ON for real use (Pomade is an operating hub with agents running;
// an accidental Cmd+Q used to kill it with zero friction). BYPASSED in test mode unless a spec
// opts in with POMADE_TEST_QUIT_CONFIRM=1: every spec's teardown calls app.close(), and a
// blocking dialog would hang all of them. Same env-switch pattern as POMADE_TEST_ACTIVATE.
const quitConfirmEnabled = !testMode || process.env['POMADE_TEST_QUIT_CONFIRM'] === '1'
// Flipped by the renderer's final confirmation (CH.app.confirmQuit), the workspace lock's Quit
// and a stop signal (`quitOnStopSignals`). Until then every quit path is bounced back to the
// dialogs; afterwards the existing shutdown pipeline runs exactly as before.
let quitConfirmed = false
// The renderer can only answer once its page has actually loaded. Before that (and after a
// crash) an unconfirmed quit must proceed — otherwise a wedged renderer makes the app
// unquittable, which is worse than the accident T-098 guards against.
let rendererLoaded = false

// An off-screen, fully transparent window reads as "occluded" to macOS, which lets Chromium
// throttle rendering and timers to a crawl (xterm/CodeMirror measure via rAF). Test mode
// opts out of every backgrounding heuristic so an unobtrusive window renders like a normal
// foreground one. Switches must be appended before the app is ready.
if (unobtrusive) {
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
}

// E-054 — a spec whose page uses the camera or microphone gets Chromium's made-up devices, never the
// Mac's own (which would raise macOS's permission window).
if (testMode && process.env['POMADE_TEST_FAKE_MEDIA'] === '1') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
}

/** Park a test window in the far corner of the primary display, all but 1px off-screen.
 *  Two constraints learned the hard way:
 *   - macOS clamps a frame that is *fully* off-screen back into view, so 1px must stay on
 *     screen (that column is invisible anyway because the window's opacity is 0).
 *   - Cocoa re-constrains the frame into the work area when the window is *shown*, so this
 *     must run AFTER showInactive(); parking first silently snaps the window back on-screen.
 *  Never resize — specs depend on the 1360x900 viewport. */
function parkOffScreen(win: BrowserWindow): void {
  const { bounds, workArea } = screen.getPrimaryDisplay()
  win.setPosition(bounds.x + bounds.width - 1, workArea.y, false)
}

/** T-098 — hand a quit attempt to the renderer, which owns the confirmation dialogs (E-001
 *  doctrine: no native dialogs). Returns true when a renderer was actually asked — only then
 *  may the caller preventDefault. Returns false when nobody can answer (no window, page not
 *  loaded yet, renderer crashed), in which case the quit MUST proceed: an unanswerable
 *  confirmation would leave the app impossible to quit. Main keeps no dialog state — a second
 *  Cmd+Q while the dialog is open just re-sends, and the renderer ignores the repeat. */
function requestQuitConfirm(): boolean {
  // In test mode the window is deliberately never activated (T-078), so getFocusedWindow()
  // is null there — the first live window is the fallback.
  const win = focusedOrFirstWindow()
  if (!win || win.isDestroyed()) return false
  const wc = win.webContents
  if (!rendererLoaded || wc.isDestroyed() || wc.isCrashed()) return false
  // A dialog inside a minimized/hidden window is invisible — the app would just look like it
  // refuses to quit. Surface the window first. Never in unobtrusive test mode: T-078 forbids
  // show()/focus() there (they steal the machine's focus), and no spec minimizes. Never in a
  // background start either (T-348): the dialog waits in the window until the Owner clicks Pomade
  // (a Dock click also brings a minimized window back).
  if (!unobtrusive && !background) {
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.show()
    win.focus()
  }
  const liveTermIds = ptyManager
    .list()
    .filter((t) => t.alive)
    .map((t) => t.termId)
  wc.send(EV.confirmQuit, { liveTerms: liveTermIds.length, liveTermIds, reported: workReports.agents() })
  return true
}

/** T-415 — whether the main window can be seen (window-visible.ts). */
let windowVisible = (): boolean => true
/** T-068 — whether the main window has the focus (window-focused.ts). */
let windowFocused = (): boolean => true

/** Create the main window. `ownerAsked`: the Owner reopened it (a Dock click), so the app is
 *  active already and the window shows as usual, background start or not. */
function createWindow(ownerAsked = false): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: windowColour(),
    titleBarStyle: 'hiddenInset',
    show: false,
    // Never the key window, and out of the Windows/Linux taskbar (T-078).
    ...(unobtrusive ? { focusable: false, skipTaskbar: true } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // T-081 — never throttle rAF/timers while occluded or asleep: xterm.js renders via
      // rAF, and a throttled renderer waking up left stale rows on screen (VS Code ships
      // the same setting for its terminal). The test-mode command-line switches above
      // cover only the e2e case; this covers real use (overnight sleep, covered window).
      backgroundThrottling: false,
      // E-054 — the browser tab's pages; main locks each one as it attaches (browser.ts).
      webviewTag: true
    }
  })
  attachBrowser(mainWindow)
  const win = mainWindow
  windowVisible = followWindowVisible(win, {
    occlusion: !unobtrusive,
    changed: (visible) => {
      if (!win.isDestroyed()) win.webContents.send(EV.windowVisible, visible)
    }
  })
  windowFocused = followWindowFocused(win, {
    focused: unobtrusive || win.isFocused(),
    changed: (focused) => {
      if (!win.isDestroyed()) win.webContents.send(EV.windowFocused, focused)
      if (focused) void takeThemeTurn()
    }
  })

  // T-083 — ship the spell context of every right-click to the renderer. Chromium computes
  // misspelledWord/dictionarySuggestions only here (main), while the context MENU is renderer-
  // built (E-001 doctrine) — so main broadcasts and the open menu merges suggestions in. The
  // event fires a beat after the renderer's own `contextmenu`, hence push (not pull).
  mainWindow.webContents.on('context-menu', (_e, params) => {
    const win = mainWindow
    if (!win || win.isDestroyed()) return
    win.webContents.send(EV.spellContext, {
      misspelledWord: params.misspelledWord,
      suggestions: params.dictionarySuggestions.slice(0, 5)
    })
  })

  // Chords main takes before the page (window-shortcuts.ts): one handler whatever has focus, an
  // app frame included. A held chord's repeats are swallowed without toggling again.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (!isToggleSidePanel(input, process.platform)) return
    event.preventDefault()
    const win = mainWindow
    if (!input.isAutoRepeat && win && !win.isDestroyed()) win.webContents.send(EV.toggleFileTree)
  })

  mainWindow.webContents.on('did-finish-load', () => {
    rendererLoaded = true
  })

  // T-098 — the red traffic light (and "Close Window" / Cmd+Shift+W, which is the same window
  // `close` event) runs the SAME confirmation as Cmd+Q, and on confirmation quits the WHOLE
  // app. Pomade is a single-window hub: a windowless process still holding live PTYs is a
  // zombie the user can neither see nor reach, and "red button = I lost my hub" is exactly the
  // accident this task exists to prevent. The renderer's confirm path calls app.quit(), so this
  // listener only ever has to BLOCK the first, unconfirmed close.
  mainWindow.on('close', (event) => {
    if (quitConfirmed || !quitConfirmEnabled) return
    if (requestQuitConfirm()) event.preventDefault()
  })

  // T-424 — a confirmed quit is final: a page that wants to keep the window (`beforeunload`) is not
  // heard, or the quit would end half-way.
  mainWindow.webContents.on('will-prevent-unload', (event) => {
    if (flushingForQuit) event.preventDefault()
  })

  mainWindow.on('ready-to-show', () => {
    const win = mainWindow
    if (!win || win.isDestroyed()) return
    // Test mode: transparent before the first paint (no flash), so it is never seen even where it
    // is shown, then parked off-screen once shown.
    if (unobtrusive) win.setOpacity(0)
    if (background && !ownerAsked) {
      // `showInactive()` alone orders the window in front of every other app's windows (inactive,
      // but over the Owner's work); `blur()` then sends it behind them — on macOS an order-back,
      // the window staying shown, rendering and capturable.
      win.showInactive()
      win.blur()
    } else if (unobtrusive) {
      win.showInactive()
    } else {
      win.show()
    }
    if (unobtrusive) parkOffScreen(win)
  })

  // electron-vite injects ELECTRON_RENDERER_URL in dev; load the built file in prod.
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(RENDERER_INDEX)
  }
}

// T-036 — application menu. Replaces Electron's default so Cmd+W closes the ACTIVE TAB
// (renderer-side close flow: dirty-doc guard, PTY reaper) instead of the window, and
// Cmd+T opens a new terminal tab. Window close moves to Cmd+Shift+W (macOS convention).
// Menu accelerators are handled before the web contents sees the keystroke, so they fire
// regardless of focus (xterm included) and never leak into a pty. Standard role submenus
// (app/Edit/View/Window) are kept so copy/paste, quit, minimize etc. keep working.
function sendToWindow(win: unknown, channel: string): void {
  // Accelerator presses pass the focused window; a programmatic MenuItem.click() (e2e)
  // may not — fall back to the focused/first window. No window at all → no-op (so Cmd+W
  // with the window closed does nothing).
  const target =
    win instanceof BrowserWindow
      ? win
      : (BrowserWindow.getFocusedWindow() ?? appWindows()[0])
  if (target && !target.isDestroyed()) target.webContents.send(channel)
}

/** The window a menu item was used on, else the focused or first one. */
function windowOf(win: unknown): BrowserWindow | undefined {
  return win instanceof BrowserWindow ? win : focusedOrFirstWindow()
}

function zoomItem(id: string, label: string, accelerator: string, step: ZoomStep): MenuItemConstructorOptions {
  return {
    id,
    label,
    accelerator,
    click: (_item, win) => {
      if (zoomFocusedPage(step) || zoomPicture(step)) return
      const target = windowOf(win)
      if (target) zoomWindow(target, step)
    }
  }
}

function buildAppMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    {
      label: 'File',
      submenu: [
        {
          id: 'menu-settings',
          label: 'Settings…',
          accelerator: 'CmdOrCtrl+,',
          click: (_item, win) => sendToWindow(win, EV.openSettings)
        },
        {
          id: 'menu-change-workspace',
          label: 'Change Workspace…',
          click: (_item, win) => sendToWindow(win, EV.changeWorkspace)
        },
        { type: 'separator' },
        {
          id: 'menu-new-terminal-tab',
          label: 'New Terminal Tab',
          accelerator: 'CmdOrCtrl+T',
          click: (_item, win) => sendToWindow(win, EV.tabsNewTerminal)
        },
        { type: 'separator' },
        {
          id: 'menu-close-tab',
          label: 'Close Tab',
          accelerator: 'CmdOrCtrl+W',
          click: (_item, win) => {
            if (!closeFocusedPageDevTools()) sendToWindow(win, EV.tabsCloseActive)
          }
        },
        {
          // T-149 — Cmd+Shift+T reopens the active project's most-recently closed tab. Menu-level
          // (like Cmd+W) so it fires regardless of focus and never reaches a focused terminal.
          id: 'menu-reopen-closed-tab',
          label: 'Reopen Closed Tab',
          accelerator: 'Shift+CmdOrCtrl+T',
          click: (_item, win) => sendToWindow(win, EV.tabsReopenClosed)
        },
        { type: 'separator' },
        {
          // E-001 (T-012) — Cmd+F opens in-document find in the FOCUSED editor pane. Handled
          // at the menu level (like Cmd+W) so it never reaches xterm/terminal panes; the
          // renderer no-ops when the active tab isn't a doc.
          id: 'menu-editor-find',
          label: 'Find in Document…',
          accelerator: 'CmdOrCtrl+F',
          click: (_item, win) => sendToWindow(win, EV.editorFind)
        },
        {
          id: 'menu-close-window',
          label: 'Close Window',
          accelerator: 'Shift+CmdOrCtrl+W',
          role: 'close'
        }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        {
          // E-007 (T-030) — Cmd+B toggles the Projects panel. Handled at the menu level (like
          // Cmd+W) so it fires regardless of focus and never reaches a focused terminal.
          id: 'menu-toggle-projects-panel',
          label: 'Toggle Projects Panel',
          accelerator: 'CmdOrCtrl+B',
          click: (_item, win) => sendToWindow(win, EV.toggleProjectsPanel)
        },
        {
          // T-049 — Toggle Side Panel. The accelerator is shown here; the keystroke itself is
          // taken in `before-input-event` (window-shortcuts.ts) on the physical key, before the
          // page and the menu's own key matching see it.
          id: 'menu-toggle-filetree',
          label: 'Toggle Side Panel',
          accelerator: 'CmdOrCtrl+Shift+B',
          click: (_item, win) => sendToWindow(win, EV.toggleFileTree)
        },
        { type: 'separator' },
        {
          // E-054 — with a page focused, Reload, Toggle Developer Tools and the zoom items act on the
          // page; otherwise on Pomade's window.
          id: 'menu-reload',
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: (_item, win) => {
            if (reloadFocusedPage()) return
            const target = win instanceof BrowserWindow ? win : BrowserWindow.getFocusedWindow()
            if (target && !target.isDestroyed()) target.webContents.reload()
          }
        },
        {
          id: 'menu-toggle-devtools',
          label: 'Toggle Developer Tools',
          accelerator: process.platform === 'darwin' ? 'Alt+Command+I' : 'Ctrl+Shift+I',
          click: (_item, win) => {
            if (!toggleFocusedPageDevTools()) windowOf(win)?.webContents.toggleDevTools()
          }
        },
        {
          // T-334 — 10 s of a Chromium trace with JS samples, saved beside the performance log.
          id: 'menu-capture-profile',
          label: 'Capture Performance Profile',
          click: () => void captureProfile()
        },
        { type: 'separator' },
        zoomItem('menu-zoom-reset', 'Actual Size', 'CmdOrCtrl+0', 0),
        zoomItem('menu-zoom-in', 'Zoom In', 'CmdOrCtrl+Plus', 1),
        // The same key without Shift.
        { ...zoomItem('menu-zoom-in-unshifted', 'Zoom In', 'CmdOrCtrl+=', 1), visible: false },
        zoomItem('menu-zoom-out', 'Zoom Out', 'CmdOrCtrl+-', -1),
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function registerServices(): void {
  registerConfigStore(ipcMain)
  registerFsService(ipcMain)
  // WAVE2A: register fs watcher (fs.watch → EV.fsChanged)
  // WAVE2B: register pty + agents (pty.*, agents.*)
  registerPtyManager(ipcMain)
  registerAgentService(ipcMain)
  registerAgentSessions(ipcMain)
  // WAVE3: register git (git.*).
  registerGitService(ipcMain)
  registerGitRuns(ipcMain)
  // E-027: Host API handlers (apps.*).
  registerHostApi(ipcMain)
  // E-031 — the event bus (events.*).
  registerEventBus(ipcMain)
  // The theme: the setting, the window's colour, what apps are told.
  registerTheme(ipcMain)
  registerThemeRotation(() => windowFocused())
  // E-032 — the closed-Pomade notice queue (notices.*).
  registerNoticeQueue(ipcMain)
  // E-028: the Host API socket (backends, commands) and its window half.
  registerHostSocket(ipcMain)
  registerAppBackends()
  registerAttachedTerminals(ipcMain)
  registerAppCommands(ipcMain)
  registerAppLaunchd()
  // E-052 — a gone app's keeper is stopped, once its backend is.
  registerAppKeepers()
  registerAppDisabling(ipcMain)
  registerAppQuickActions(ipcMain)
  // E-047 (T-291) — app scope folders: a removed app's go.
  registerAppScopeFolders()
  registerAgentPages()
  registerAgentPagesIpc(ipcMain)
  // E-035 — unsaved-doc recovery copies + discarded drafts (user data only).
  registerRecoveryStore(ipcMain)
  // E-044 — local history snapshots of project files (user data only).
  registerLocalHistory(ipcMain)
  // T-334 — the performance log (perf.report).
  registerPerfLog(ipcMain)
  // E-054 — the browser's session and page icons (browser.*).
  registerBrowser(ipcMain)
  registerPictures(ipcMain)

  defineHandler(ipcMain, CH.app.windowVisible, () => windowVisible())
  defineHandler(ipcMain, CH.app.windowFocused, () => windowFocused())

  // T-098 — the renderer's final "Quit" click. Flip the gate, then re-enter the normal quit:
  // before-quit now passes straight through into flushRenderers → will-quit → exit.
  defineHandler(ipcMain, CH.app.confirmQuit, () => {
    quitConfirmed = true
    app.quit()
  })

  // E-006 (T-027) — on a workspace switch, tear down per-workspace resources: kill all
  // PTYs (they're per-workspace) and close all fs watchers so the renderer re-establishes
  // them against the new root.
  onWorkspaceTeardown(() => ptyManager.disposeAll())
  onWorkspaceTeardown(() => stopAllWatchers())
  onWorkspaceTeardown(() => stopDocWatch())
  // T-091 — the terminal name index is per-workspace and eagerly warmed: drop it (and its own
  // recursive watcher) with the old root, then rebuild it for the new one the moment the switch
  // is committed, so the first Cmd+hover in the new workspace never waits on a walk.
  onWorkspaceTeardown(() => resetNameIndex())
  onWorkspaceReady(() => warmNameIndex())
  // T-116 (E-022) — collect orphaned scrollback snapshots for the workspace we just switched
  // INTO (the boot-time GC is in `whenReady` below; this covers a switch back to a workspace
  // whose tabs changed elsewhere). Fire-and-forget: nothing waits on a housekeeping pass.
  onWorkspaceReady(() => {
    void ptyManager.gcSnapshots()
  })
}

void app.whenReady().then(async () => {
  quitOnStopSignals()
  // T-134 — "Quit" in the workspace lock's alert is itself the confirmation. Before the window
  // exists nothing is open yet: the process just ends.
  onQuitChosen(() => {
    if (!mainWindow) {
      app.exit(0)
      return
    }
    quitConfirmed = true
    app.quit()
  })
  // Resolve the workspace root up front (POMADE_MAIN_WORKSPACE wins) so the renderer
  // can skip the picker when a root is already known. Another Pomade holding it raises the lock's
  // alert first; Quit there ends this one before anything starts.
  const resolved = await configStore.resolveRoot()
  if (resolved === QUIT || resolved === REFUSED) {
    app.exit(resolved === REFUSED ? 1 : 0)
    return
  }

  buildAppMenu()
  registerServices()
  // Before the first app says hello and before the window exists: its first frame has the theme.
  await readTheme()
  // E-027 — serve pomade-app://, scan installed + dev-linked apps, and watch for changes. Awaited
  // so the first `apps.list` the renderer makes already sees every app.
  // E-028 — the Host API socket in user data, for app backends and commands. Listening before the
  // registry's first scan, which starts the with-Pomade backends (after stopping any a crashed
  // Pomade left running).
  await startHostSocket(app.getPath('userData'))
  await reapLeftoverBackends()
  // E-027 — a packaged Pomade installs the apps its release carries before the registry's first
  // scan, so they come up like any install (commands, backend, launch panel).
  await installBundledApps()
  startPictures()
  await startAppRegistry()
  // E-047 (T-291) — folders of apps removed while Pomade was closed.
  void sweepRemovedApps()
  // E-028 — the command folder, workspace pointer and host record in this Pomade's home.
  await refreshCommands()
  // Before the first window exists, so the icon never appears and never bounces, and macOS never
  // makes a test instance the active app (T-078).
  if (unobtrusive && process.platform === 'darwin') app.setActivationPolicy('prohibited')
  createWindow()

  // T-091 — build the terminal name index NOW (async, nothing waits on it) instead of on the
  // first Cmd+hover of the first terminal, which used to stall ~2 s on a real workspace. Placed
  // after createWindow so the window's own startup I/O gets the head start.
  warmNameIndex()

  // T-116 (E-022) — BOOT GC for terminal scrollback snapshots: delete every
  // `.pomade/state/scrollback/<key>` whose key owns no tab in any `state/<projectId>.json`
  // (a crash between "tab closed" and "file deleted", a hand-edited state file). Deliberately
  // reads the state DIRECTORY here in main: the renderer hydrates per project, lazily, so its
  // in-memory tabs are not a complete owner list — and doing it before the renderer creates any
  // tab means a live tab can never be mistaken for an orphan. Fire-and-forget.
  void ptyManager.gcSnapshots()

  // E-035 — discarded drafts are kept 7 days; prune the expired ones once per launch.
  void pruneDrafts()
  // E-044 — snapshot project files as they change on disk, kept 7 days.
  startLocalHistory()
  // T-334 — one line a minute in the workspace's perf folder.
  startPerfLog()

  // Dock-icon click after the window was closed (Cmd+Shift+W / red button) reopens it. While Pomade
  // quits its window is gone for good: it starts again once it has ended.
  app.on('activate', () => {
    if (flushingForQuit) {
      openAsked = true
      return
    }
    if (appWindows().length === 0) createWindow(true)
  })

  // T-081 — after a sleep/wake cycle the renderer's picture of a terminal can be stale
  // (rAF gaps, display reconfiguration on lid-open). Tell every renderer to repaint its
  // visible terminal from the authoritative xterm buffer. Harmless when nothing is stale.
  const notifyWake = (): void => {
    safeBroadcast(EV.appWake)
  }
  powerMonitor.on('resume', notifyWake)
  powerMonitor.on('unlock-screen', notifyWake)
  registerPowerEvents()
  powerMonitor.on('shutdown', () => {
    powerOffAt = Date.now()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

/** Ask every live renderer to flush its debounced state, and wait for their acks (bounded
 *  by a 1s timeout so a wedged renderer can't block the quit). Windows are still alive
 *  during `before-quit`, so this is where the renderer→main flush IPC can round-trip. */
function flushRenderers(): Promise<void> {
  const wins = appWindows().filter((w) => !w.isDestroyed())
  if (wins.length === 0) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let remaining = wins.length
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      ipcMain.removeListener(CH.app.flushed, onAck)
      resolve()
    }
    const onAck = (): void => {
      remaining -= 1
      if (remaining <= 0) finish()
    }
    ipcMain.on(CH.app.flushed, onAck)
    for (const w of wins) w.webContents.send(EV.appFlush)
    setTimeout(finish, 1000)
  })
}

let flushingForQuit = false
/** T-424 — Pomade was asked to open since its quit was confirmed (quit-reopen.ts). */
let openAsked = false
/** When macOS last announced a logout, a restart or a shutdown. */
let powerOffAt: number | null = null
app.on('before-quit', (event) => {
  // T-098 — the gate comes FIRST: an unconfirmed quit is bounced back to the renderer's
  // dialogs and never reaches the flush/reap pipeline below. Once confirmed (or bypassed in
  // test mode), this handler behaves exactly as it did before T-098.
  if (!quitConfirmed && quitConfirmEnabled && requestQuitConfirm()) {
    event.preventDefault()
    return
  }
  if (flushingForQuit) return
  flushingForQuit = true
  // Let renderers push their last-moment state into main's write queue, then let the quit
  // proceed normally (will-quit drains flushPendingWrites and reaps PTYs / the scheduler).
  event.preventDefault()
  // T-334 — the performance log's minute in progress and its `quit` line, while the window can
  // still answer (bounded like the flush).
  // T-420 — then the agents' pages go, before the windows do: their app hears no stop, and finds them
  // stopped by the quit at the next start.
  void Promise.all([flushRenderers(), finishPerfLog()]).finally(() => {
    closeAgentPages()
    app.quit()
  })
})

// T-349 — a stop by signal: Ctrl+C in the terminal Pomade was started from (SIGINT), `kill`
// (SIGTERM), the terminal closed (SIGHUP). A signal is never an accidental Cmd+Q, and nobody may be
// there to answer the confirmation (an agent stopping the test build it started), so it passes the
// gate and runs the normal quit pipeline above — renderer flush, perf log, PTY reaping, locks. A
// repeat while the quit runs is a no-op; SIGKILL stays the way to end a wedged quit. Installed once
// the app is ready: Chromium installs its own handlers for these signals (a quit through the gate)
// after the main script has run, and Node's listener takes the signal over only when installed
// after them.
function quitOnStopSignals(): void {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      quitConfirmed = true
      app.quit()
    })
  }
}

let quitting = false
app.on('will-quit', (event) => {
  // Prevented each time: a quit asked again (Cmd+Q, the Dock, a signal) while this one waits for the
  // backends would end Pomade under them. `app.exit(0)` below does not come through here.
  event.preventDefault()
  if (quitting) return
  quitting = true
  // T-424 — from here nothing stops the quit: the question is answered, no page kept its window. A
  // Pomade opened now waits for this one's end.
  markLocksQuitting()
  // Flush any debounced config/state writes (incl. what renderers just flushed) AND drain the
  // PTY children before exit. T-037 — killAll(true) suppresses further pty broadcasts and waits
  // for each node-pty child to actually exit, so app.exit() never force-terminates the process
  // while a child is still dying (whose late exit event, racing the window teardown, was the
  // source of the intermittent "error was not a part of any test" flake).
  // T-253 — the watchdog that bounds Chromium's teardown starts now, idle, so it is up by app.exit.
  armExitDeadline()
  // T-116 (E-022) — scrollback snapshots are flushed HERE, synchronously, BEFORE killAll: a
  // requested kill reaps the term entry (and with it the ring buffer we are persisting), so an
  // async write would race its own subject away. It runs before `flushPendingWrites()` too,
  // which is harmless — the two touch different files (state/<project>.json vs
  // state/scrollback/<tab>) and neither waits on the other. The T-037/T-098 ordering below is
  // untouched: this adds a synchronous step, it does not reorder the awaited pipeline.
  ptyManager.flushSnapshots()
  // T-411 — no new socket clients from here on; the backends are answered until they have exited, so
  // each can settle its work, tell another app and have its last writes land.
  closeHostSocketToNewClients()
  void (async () => {
    await Promise.allSettled([flushPendingWrites(), ptyManager.killAll(true), stopAllBackends(), finishPerfLog()])
    stopHostSocket()
    await flushPendingWrites()
  })().finally(() => {
    // T-134 — the workspace is let go only once its last state write has landed.
    releaseAllLocks()
    // T-253 — Chromium's teardown after this has no bound of its own; the exit deadline is it.
    const again = startsAgain(openAsked, powerOffAt, Date.now())
    const start = launchSpec(process.execPath, process.argv, mainEnv(), app.isPackaged, process.cwd())
    startExitDeadline(again ? reopenCommand(start, process.env, configStore.getRoot()) : null)
    app.exit(0)
  })
})
