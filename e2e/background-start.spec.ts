// modules: core
// T-348 e2e — a background start (POMADE_MAIN_BACKGROUND=1): an agent starts the test build while
// the Owner works in another app. The window is shown at its normal place and opacity but Pomade is
// never activated: the app in front stays the frontmost app and keeps its windows over Pomade's,
// Pomade's window is not focused, and it renders and screenshots as in the foreground. The quit
// confirmation, which surfaces and focuses the window in a normal start, shows inside it without
// bringing Pomade forward.
//
// The window is real here, not test mode's unobtrusive one (POMADE_TEST_ACTIVATE=1 turns that off),
// so the frontmost app and the window order are read from macOS itself (`lsappinfo`, the window
// server's list). Window lifecycle only (no terminal/agent) → light pass.

import { execFileSync } from 'node:child_process'

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'

import { launchApp, firstAppWindow } from './fixtures/app'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

/** The pid of the frontmost (active) app. */
function frontmostPid(): number {
  const asn = execFileSync('lsappinfo', ['front'], { encoding: 'utf8' }).trim()
  const info = execFileSync('lsappinfo', ['info', '-only', 'pid', asn], { encoding: 'utf8' })
  return Number(/=(\d+)/.exec(info)?.[1] ?? NaN)
}

/** The owner pid of every on-screen normal-level window, front to back (the window server's order). */
function windowOwnersFrontToBack(): number[] {
  const script =
    'ObjC.import("CoreGraphics");' +
    // kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements
    'const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0)));' +
    'JSON.stringify(all.filter((w) => w.kCGWindowLayer === 0).map((w) => w.kCGWindowOwnerPID))'
  return JSON.parse(execFileSync('osascript', ['-l', 'JavaScript', '-e', script], { encoding: 'utf8' })) as number[]
}

/** Pomade's window state, as main sees it. */
function windowState(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const bounds = win.getBounds()
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
    const workArea = screen.getDisplayNearestPoint(center).workArea
    return {
      visible: win.isVisible(),
      focused: win.isFocused(),
      minimized: win.isMinimized(),
      opacity: win.getOpacity(),
      onScreen:
        bounds.x >= workArea.x &&
        bounds.y >= workArea.y &&
        bounds.x + bounds.width <= workArea.x + workArea.width &&
        bounds.y + bounds.height <= workArea.y + workArea.height
    }
  })
}

/** Pomade is not the active app, and the active app's windows are in front of Pomade's. */
function expectInBackground(pid: number): void {
  const front = frontmostPid()
  expect(front, 'the app in front stays in front').not.toBe(pid)
  const owners = windowOwnersFrontToBack()
  const ours = owners.indexOf(pid)
  expect(ours, "Pomade's window is on screen").toBeGreaterThanOrEqual(0)
  const theirs = owners.indexOf(front)
  // An app in front with no window on screen (Finder on a bare desktop) has nothing to stay over.
  if (theirs >= 0) expect(ours, "the app in front keeps its windows over Pomade's").toBeGreaterThan(theirs)
}

test.describe('T-348 background start', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page
  let pid: number
  let closed = false

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    app = await launchApp(fixture, {
      POMADE_TEST_ACTIVATE: '1',
      POMADE_TEST_QUIT_CONFIRM: '1',
      POMADE_MAIN_BACKGROUND: '1'
    })
    pid = app.process().pid ?? NaN
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
  })

  test.afterAll(async () => {
    if (!closed) {
      // Opted into the quit confirmation: answer it, or `close()` would raise it again.
      const exited = app?.waitForEvent('close')
      await page?.evaluate(() => window.pomade.app.confirmQuit()).catch(() => undefined)
      await exited
    }
    await fixture?.cleanup()
  })

  test('the window shows at its normal place and opacity, behind the app in front, without activating Pomade', async () => {
    expect(await windowState(app)).toEqual({ visible: true, focused: false, minimized: false, opacity: 1, onScreen: true })
    // `document.hasFocus()` says nothing here: Playwright emulates page focus.
    expect(await page.evaluate(() => document.visibilityState)).toBe('visible')
    expectInBackground(pid)
  })

  test('it works and screenshots as in the foreground', async () => {
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', fixture.projects.alpha)
    const png = await page.screenshot({ path: test.info().outputPath('background-window.png') })
    // PNG header: width and height (big-endian) at bytes 16 and 20, in device pixels.
    const size = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
    const viewport = await page.evaluate(() => ({ w: window.innerWidth * devicePixelRatio, h: window.innerHeight * devicePixelRatio }))
    expect(size).toEqual({ width: viewport.w, height: viewport.h })
    expect((await windowState(app)).focused).toBe(false)
    expectInBackground(pid)
  })

  test('the quit confirmation shows in the window without bringing Pomade forward', async () => {
    await app.evaluate(({ app: electronApp }) => electronApp.quit())
    await expect(page.getByTestId('quit-confirm')).toBeVisible()
    expect(await windowState(app)).toMatchObject({ visible: true, focused: false })
    expectInBackground(pid)

    const exited = app.waitForEvent('close')
    await page.getByTestId('quit-ok').click()
    await exited
    closed = true
  })
})
