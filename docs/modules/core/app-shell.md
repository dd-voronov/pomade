---
doc: docs/modules/core/app-shell.md
audience: engineers, product
holds: the window and app shell — layout columns, application menu and shortcuts, quit protection, theme tokens, context-menu clamping, shell-level reliability; how it is built
kind: reference
---

# Window & app shell — layout, menu, quit, theming

**Module:** `core` · **Code:** `src/main/index.ts` (window, app menu, quit gate, boot order),
`src/main/window-shortcuts.ts`, `src/main/windows.ts`, `src/main/theme.ts`, `src/renderer/App.tsx`
(layout), `src/renderer/layout/` (`ColumnDivider`, `QuitConfirm` with `quit-model.ts`, `WorkspacePicker`),
`src/renderer/tokens.css`, `src/renderer/hooks/use-clamped-position.ts` · **e2e:** `smoke.spec.ts`,
`layout.spec.ts`, `side-panel-resize-over-app.spec.ts`, `layout-scrollbar-gutter.spec.ts`, `tab-hotkeys.spec.ts`, `quit-confirm.spec.ts`,
`quit-dirty-docs.spec.ts`, `app-agent-crewmates.spec.ts` (the quit question for crewmates), `window-recreate.spec.ts`, `density.spec.ts`, `menu-clamp.spec.ts`,
`app-version-spellcheck.spec.ts`, `app-screen.spec.ts` (the screen over the columns), `app-popups.spec.ts` (a pane shown in a popup over a screen) · **unit:** `quit-model.unit.test.ts`

## What it does

Pomade is a single window (1360×900, minimum 900×600, hidden-inset title bar) whose look comes from
**one token file**, whose keyboard shortcuts are **application-menu items or main-process chords**
(so a terminal never receives them), whose every quit path is **confirmed** before anything dies, and
whose context menus all clamp to the viewport through **one shared hook**. The Projects panel footer shows
the running app version.

## Layout

Without a workspace root the window shows the first-run picker ([workspaces and
persistence](./workspaces-and-persistence.md)); with one it shows four regions side by side:

| Region | Width | Notes |
|---|---|---|
| Projects panel | 160–480 px, default 240; collapsed = a 52 px rail | `Cmd+B`; collapse and width persist |
| Icon strip and side panel | 44 px icon strip + side panel 160–560 px, default 240; collapsed = the strip only | `Cmd+Shift+B`; see [side panels](./side-panels.md) |
| Main | the rest, never below 320 px | tab strip above, pane host below |

A 30 px title bar above the body (a window drag region) carries only the word "Pomade". The two
`ColumnDivider`s (`role="separator"`) resize by pointer drag (live, committed once at the drag's end) or by
`←`/`→` in 16 px steps while focused. Each divider clamps against its own limits **and** against the
other columns so the main area keeps its 320 px (`clampProjectsPanel` / `clampFileTree` in `App.tsx`).
Widths change through CSS variables only, so a resize never remounts a pane.

**An app's screen covers the columns beside the Projects panel.** The icon strip, the side panel, the
divider between them and the main area sit in one box (`project-columns`); an app's screen
(`ScreenHost`, [app hosting](./app-hosting.md) "An app's screen") lies exactly over that box. While a
screen is in front the columns are hidden with `visibility: hidden` — laid out, sized and mounted as
before — so a project brought forward shows them exactly as they were, with no jump. The Projects panel
and the divider beside it stay.

**A pane may be shown in a popup.** Each pane's content lives in a body element of its own, portalled
from its `PaneSlot`; while a popup over an app's screen holds the tab ([app hosting](./app-hosting.md)
"Popups over a screen"), the body is moved into the popup, and moved back after — the same terminal,
editor or page, never mounted twice, and counted as visible while it shows there.

**A column drag holds the pointer.** A press of the main mouse button on a divider captures the pointer
on it (`setPointerCapture`), so the drag's moves and its release reach the divider wherever the pointer
goes, outside the window too; a press of another button does nothing. A capture does not reach into an
app's `<iframe>` — a document of its own — so while a drag runs `data-column-resizing` is set on the
`body` and `ColumnDivider.module.css` turns `pointer-events` off on every `iframe`: an app panel, an app
tab or the overlay under the pointer never swallows the drag. The drag ends in `lostpointercapture` —
a release or a cancel alike — which clears the attribute and commits the width once. A divider that
unmounts mid-drag (its column collapses under Cmd+B or Cmd+Shift+B) gets no such event, so its unmount
clears the attribute, the cursor and the text-selection lock itself and commits nothing: the collapse
persists the layout, the dragged width included. Every divider shares
this, so the Projects panel's edge and the side panel's edge resize the same way in both directions in
one drag. Widths and both
collapse flags live in `.pomade/state/view.json` (`layout`) ([settings](./settings.md)).

The app-level overlays — settings modal, startup prompt, git overlays, quit dialogs, toast host —
are mounted once beside the layout. The quit dialog and toast host are also mounted in the picker
branch: main blocks a quit as soon as the page has loaded, so a window with no answering dialog
would be unquittable.

## Application menu & shortcuts

Pomade replaces Electron's default menu, so accelerators are handled **at the menu level**: they fire
whatever has focus and never leak into a terminal pty. Each custom item sends one `EV.*` event to the
focused (else first) window; the renderer acts on it.

- **File:** `Settings…` Cmd+, · `Change Workspace…` · `New Terminal Tab` Cmd+T (inserted right of the
  active tab, focused) · `Close Tab` Cmd+W (the renderer's close flow: dirty-doc guard, PTY reaper; no
  active tab = no-op, the window stays; when a page's developer tools have the focus it closes them instead) · `Reopen Closed Tab` Cmd+Shift+T (the active project's
  most recently closed tab; no-op when its reopen stack is empty) · `Find in Document…` Cmd+F (the
  focused editor pane, or the find panel of a page when the active tab shows one; a no-op for any other tab) · `Close Window` Cmd+Shift+W.
- **View:** `Toggle Projects Panel` Cmd+B · `Toggle Side Panel` Cmd+Shift+B, `Capture Performance Profile` ([performance-log](./performance-log.md)), `Reload` Cmd+R, `Toggle Developer Tools` Cmd+Alt+I, `Actual Size` Cmd+0, `Zoom In` Cmd+Plus, `Zoom Out` Cmd+- and the
  full-screen role. Reload, Toggle Developer Tools and the three zoom items act on the page of a browser tab (or of an html file shown as its
  page) while that page has keyboard focus, and on Pomade's own window otherwise (`reloadFocusedPage`,
  `toggleFocusedPageDevTools`, `zoomFocusedPage` and `zoomWindow` in `src/main/browser.ts`); the renderer reports which
  page has focus (`browser.pageFocus`). A page's zoom is its own: zooming Pomade's window puts each page's factor
  back. See [browser tabs](../browser/browser-tabs.md).
- The macOS app menu, Edit and Window submenus are Electron's role menus (Quit Cmd+Q, Copy/Paste,
  Minimize …).

**Keys a focused page does not get first.** A page's own use of a menu accelerator (Cmd+B for bold in a web
editor, Cmd+F) comes first; the menu item runs once the page has left the key unhandled. A few chords never reach the
page: Cmd+L focuses the address field, Cmd+T / Cmd+W / Cmd+Shift+T run their menu items (new terminal, close, reopen
a tab), Cmd+Shift+G and Cmd+Shift+H run as Pomade's own chords, as do the apps' shortcuts, and on an html file's page
Cmd+S saves the file (`pageKeyAction` in `src/shared/browser.ts`).

**Chords main takes before the page** (`window-shortcuts.ts`, wired to `before-input-event`): Cmd+Shift+B
(Ctrl+Shift+B off macOS), matched on the physical `KeyB`, so it holds under any keyboard layout —
macOS fails to match Shift+letter menu accelerators under non-US layouts. It has exactly one handler
whatever has focus, an app frame included; the page never sees the keystroke; a held chord's
auto-repeats are swallowed. The View-menu item keeps the accelerator for display and serves the click.

**App-declared shortcuts** (manifest `shortcuts`, [app hosting](./app-hosting.md)) are matched by one
capture-phase window listener (`useAppShortcuts`), before any pane sees the key.

OS keystroke → menu dispatch is untestable in e2e; specs click the real menu items programmatically
(`menu-close-tab`, `menu-settings`, `menu-toggle-projects-panel`, …), which exercises everything below the
keystroke.

## Quit protection

Every quit path — Cmd+Q, the app-menu Quit, the red traffic light, `Close Window` (Cmd+Shift+W, the
same window `close` event) — is intercepted in main and handed to the renderer, which owns the
dialogs. Nothing exits until the renderer's final confirmation calls `app.confirmQuit`, which flips
`quitConfirmed` and re-enters the normal quit. Closing the window therefore quits the whole app: a
windowless process holding live PTYs would be a zombie the user can neither see nor reach.

Main sends `EV.confirmQuit` with the live PTY count and ids. A minimized or hidden window is restored
and focused first (never in unobtrusive test mode). Main keeps no dialog state: a second quit attempt
while a dialog is open just re-sends, and the renderer ignores the repeat. If nobody can answer (no
window, page not yet loaded, renderer crashed) the quit proceeds, because an unanswerable
confirmation would make the app unquittable.

`QuitConfirm` runs up to three **sequential** stages (one scrim at a time):

1. **Quit Pomade?** — always; `Cancel` / `Quit`. "Cancel keeps every tab and session exactly as it is."
   When crewmates are at work and no session would be lost, it names them instead: "2 crewmates are in
   the middle of work: 2 in QuizLab. So is the Group Leader of Tools. They are cut off, and you can continue
   them after the next start." — and the plain `Quit` is the whole question.
2. **Sessions still running** — only when a live session the quit would **lose** exists: the real counts
   ("2 agents and 3 terminals are still running. Quitting ends them and loses their context."; counted
   across all projects and groups, a session counts only when its tab is `live` **and** main still has
   the pty). When crewmates are at work too, their sentence follows. `Cancel` / `Quit anyway` (danger).

What a quit loses (`quit-model.ts`): a live **terminal** (its processes end) and a live **agent with no
bound session** — no `resumeSessionId`, or `bindState: 'unbound'` — which comes back as a dead pane. An
agent on a bound session is revived on it after the next start (`reviveTab` runs the resume command), so
it is not counted, whoever started it. Of those kept, the ones on a turn (`working`) that the person is
not watching are named: crewmates (`crewmate`, counted per project, in workspace order) and group sessions
(the Group Leaders, counted apart: "So is the Group Leader of Tools." after the crewmates' sentence, "So are the
Group Leaders of Tools and Notes." for several, in workspace order; with no crewmate at work, "The Group Leader
of Tools is in the middle of work."). Agents that apps' backends run themselves and report to be at work
(HOST-API §4 `work`) count with them: the same words are one count, other words get a sentence of the same
shape ("So are 2 reviewers: 2 in Notes."), and an agent whose project or group is gone is counted without a
place. The sentence is the same in both stages.
3. **Unsaved documents** — only when a doc tab is dirty in any project (hidden panes included):
   `Cancel` / `Discard all changes` / `Save all docs`. Save-all runs each doc's normal save pipeline
   (on-disk conflict guard, refusal guard); a doc that cannot be saved unattended (untitled, refused,
   unconfirmed outside the workspace, conflict) aborts the quit with **Couldn't save some documents**
   naming them. Discard keeps each buffer as a 7-day discarded draft ([unsaved
   recovery](../editor/unsaved-recovery.md)).

Cancel, Esc, a scrim click or × at any stage aborts the whole quit; the next attempt starts again at
stage 1. In test mode the gate is bypassed unless a spec sets `POMADE_TEST_QUIT_CONFIRM=1`; there a
closed window leaves the process running (macOS) and a dock click (`activate`) recreates the window.

After confirmation the shutdown pipeline runs: `before-quit` asks each window to flush its in-flight
saves (acks, 1 s timeout), then `will-quit` marks the workspace lock as quitting, writes the terminals' scrollback snapshots, closes the
host socket to new clients, and drains the config write queue while killing PTYs and stopping app backends
([app backends](./app-backends.md) "Stopping"), then closes the socket and calls `app.exit(0)` ([workspaces and persistence](./workspaces-and-persistence.md) "Write discipline").
Chromium's own teardown after `app.exit(0)` has the exit deadline (`exit-deadline.ts`): a
watchdog started with the quit kills Pomade and its helper processes if it is still alive 3 s later
— a helper starved of CPU on a heavily loaded Mac otherwise holds the quit for 30 s and more. Asked to open during the quit
(`activate`: the Dock icon, `open -a`, an app that needs it), Pomade starts again once it has ended, the watchdog
starting it (`quit-reopen.ts`; [ipc-app](../../contracts/ipc-app.md) "Quit pipeline"); never in a logout, restart or shutdown.

## Boot order

Main's own inputs (`main-inputs.ts#takeInputs`: `POMADE_MAIN_*` taken out of the environment, every
other inherited `POMADE_*` but the test hooks dropped, the other flavor's command folder off `PATH`;
an input that is the other flavor's home or user data → exit 1) → `registerAppScheme` (before
`ready`) → user-data path (`POMADE_MAIN_USER_DATA`, else `pomade-dev` when unpackaged; in a test run a
value naming the Owner's real folders is refused, `owner-paths.ts`) → `resolveRoot` (a dev Pomade
handed the installed Pomade's workspace → exit 1) → application menu → service registration → host socket →
`reapLeftoverBackends` → `installBundledApps` → `startAppRegistry` → `refreshCommands` → `createWindow`
→ name-index warm-up, scrollback-snapshot GC, discarded-draft prune, local-history start. The window's
first Host-API `apps.list` therefore already sees every app. The window's `context-menu` event ships
the spell context (misspelled word, up to 5 suggestions) to the renderer, which merges it into its own
menu ([spellcheck](../editor/spellcheck.md)).

## Theme tokens

`src/renderer/tokens.css` is the single source for every color, size and motion value — semantic
variables (`--accent`, `--bg`, `--text-muted`, `--danger`, …) plus layout metrics. Styling:
CSS modules and token variables only, no inline hex (`renderer/colours.unit.test.ts` names the few files
that have colours of their own), no UI framework. Tab tints are tokens too (`--tab-tint-<color>` / `-active`).

`tokens.css` has the colours of the default theme, Diamond light. The other 13 are worked out from a few
seed colours in `src/shared/themes.ts` and put over them on the page's root; how a theme and its background
reach the window, the apps and the terminals: [ARCHITECTURE](../../ARCHITECTURE.md). Which token to take:

- **A status as text** — `--danger-text`, `--warning-text`, `--ok-text`: they read on every surface and on
  their own soft fill. `--danger`, `--warning` and `--ok` are for dots, lines and borders.
- **A control filled with the accent that carries a label** — `--accent-button`, hovered
  `--accent-button-hover`, its label `--accent-contrast`.
- **A label on any other fill** (`--danger-text`, `--accent-active`, `--text-muted`) — `--panel-raised`.
- **Small grey text on a wash of colour** (a selected row, a soft fill) — `--text-on-wash` (`global.css`,
  mixed from the theme's own text colours); a selected row sets `--text-muted` and `--text-faint` to it.
- **Git's names and counts** — `--git-*`, readable over a theme's background too.

`src/shared/themes.unit.test.ts` holds the contrast of all of these in every theme, and that no accent
looks like a status. Apps receive the same tokens from `pomade-kit/tokens.css`, generated by
`scripts/kit-tokens.mjs`; a unit test fails while the pinned kit copy differs.

## Density

Any interactive control is at least `--hit-target: 24px`; icon-only buttons are the `--icon-btn: 24px`
square with a `--control-icon: 16px` glyph and a tooltip on every one; tree rows are
`--tree-row-h: 24px`. Nothing in the chrome is a pinpoint target.

## Context-menu clamping

Every pointer-positioned overlay clamps to the viewport with an 8 px margin through
`use-clamped-position.ts`: the shared `ContextMenu` primitive (every renderer-built menu), the Live
editor's link popup, and — via `useClampedTooltip` — every tooltip. The hook measures the overlay
parked at the viewport origin (measuring at the pointer would report a wrapped min-width and
under-clamp) inside a layout effect, so the corrected position is the first paint. Vertical overflow
flips the menu **up** (bottom anchored at the click, native-menu behavior); a tooltip flips above its
anchor; a submenu flyout, positioned `fixed`, flips to the left of its parent at the right edge and
shifts up at the bottom. A new overlay must use the hook, never raw `style={{ left, top }}`.

## App version label

The Projects panel footer shows `v<version>` (`app-version`) next to the Settings button; the collapsed
rail stays gear-only. The version is `pomadeVersion()` in `config-store.ts`: it reads the app's own
`package.json` two levels above the main bundle (correct in dev, e2e and inside `app.asar`), because
`app.getVersion()` reports Electron's version in unpackaged runs. The same value is the Host API's
`pomadeVersion`.

## Shell-level reliability

- `backgroundThrottling: false` — the renderer is never rAF/timer-throttled while occluded or
  asleep; xterm renders via rAF and a throttled renderer woke with stale rows.
- On `powerMonitor` `resume` / `unlock-screen`, main broadcasts `EV.appWake` and every visible terminal
  re-fits and repaints from the authoritative buffer.
- `safeBroadcast` (`windows.ts`) is the one path to every renderer window; it is a no-op once the app
  is shutting down and tolerates a webContents torn down mid-send, so a late event (pty exit, fs tick,
  wake) can never throw during a quit. `showDialog` anchors native pickers on the focused (else first)
  window.
- **Unobtrusive test windows.** The e2e suite runs several app instances in parallel. Under
  `NODE_ENV=test` (unless `POMADE_TEST_ACTIVATE=1`) a window never activates: it is revealed with
  `showInactive()`, made transparent and parked 1 px inside the far screen corner (after the show —
  Cocoa re-constrains a frame at show time), its windows are not focusable, the app's macOS activation
  policy is `prohibited` (no Dock icon, never the active app, not even when the Owner switches to a Space
  where a test window is in front), the taskbar entry is suppressed, and
  Chromium's background throttling switches are disabled. The window is still genuinely shown, because
  a never-shown window reports `visibilityState: hidden` and pauses rAF, which breaks xterm and
  CodeMirror measurement. Test-only env hooks (`POMADE_MAIN_WORKSPACE`, `POMADE_MAIN_USER_DATA`,
  `POMADE_PICK_ROOT`, `POMADE_TEST_*`; intervals resolve through `tunedMs` in `test-tuning.ts`) are
  listed in [contracts/test-hooks](../../contracts/test-hooks.md).

## Boundaries worth knowing

- One light theme; the token structure allows another, no setting selects it.
- Window close and quit are one action: there is no "keep running without a window" state in real use.

Tickets: T-312, T-313, T-341, T-370, T-424.
