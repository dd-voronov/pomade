// modules: core
// T-078 e2e — a test instance's window stays out of the Owner's way and still renders live. macOS
// can never make the app the active one (its activation policy, read from macOS, is `prohibited`):
// switching Spaces activates the app whose window is in front on the new Space, and an active test
// app would take the Owner's keystrokes. Its window is never the key window (not focusable), is
// transparent and shown, and keeps rendering: rAF ticks and the page reads as visible. Playwright's
// input, sent over CDP, still reaches the page. Window lifecycle only → light pass.

import { execFileSync } from 'node:child_process'

import { test, expect, type ElectronApplication, type Page } from '@playwright/test'

import { launchApp, firstAppWindow } from './fixtures/app'
import { createFixtureWorkspace, type Fixture } from './fixtures/workspace'

/** The activation policy macOS holds for `pid` (NSApplicationActivationPolicy) and whether it is active. */
function activation(pid: number): { policy: string; active: boolean } {
  const script =
    'ObjC.import("AppKit");' +
    `const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid});` +
    'JSON.stringify({ policy: ["regular", "accessory", "prohibited"][app.activationPolicy], active: app.active })'
  return JSON.parse(execFileSync('osascript', ['-l', 'JavaScript', '-e', script], { encoding: 'utf8' })) as { policy: string; active: boolean }
}

test.describe('T-078 test windows', () => {
  let fixture: Fixture
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async () => {
    fixture = await createFixtureWorkspace()
    app = await launchApp(fixture)
    page = await firstAppWindow(app)
    await expect(page.getByTestId('app-shell')).toBeVisible()
  })

  test.afterAll(async () => {
    await app?.close()
    await fixture?.cleanup()
  })

  test('macOS can never make the app active, and its window never takes the keyboard', async () => {
    expect(activation(app.process().pid!)).toEqual({ policy: 'prohibited', active: false })
    const windows = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => ({ focusable: w.isFocusable(), focused: w.isFocused(), visible: w.isVisible(), opacity: w.getOpacity() }))
    )
    expect(windows).toEqual([{ focusable: false, focused: false, visible: true, opacity: 0 }])
  })

  test('the window renders live and takes input', async () => {
    expect(await page.evaluate(() => document.visibilityState)).toBe('visible')
    const frames = await page.evaluate(
      () =>
        new Promise<number>((done) => {
          let n = 0
          const tick = (): void => void (++n < 10 ? requestAnimationFrame(tick) : done(n))
          requestAnimationFrame(tick)
        })
    )
    expect(frames).toBe(10)
    await page.getByTestId(`project-${fixture.projects.alpha}`).click()
    await expect(page.getByTestId('panehost')).toHaveAttribute('data-active-project', fixture.projects.alpha)
  })
})
