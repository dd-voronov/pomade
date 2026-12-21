// Pomade e2e — a browser tab's page from outside it. A page is a `<webview>` guest with its own web
// contents, not a Playwright page: its script runs through main (`runInPage`), and a key meant for it
// goes through Electron's input pipeline (`pressInPage`), where main takes Pomade's chords first.

import { expect, type ElectronApplication, type Page } from '@playwright/test'

import type { TabSnap } from './stores'
import { present } from './assert'
import { activeIdOf, tabsOf } from './stores'

/** Run `script` in the page of browser tab `tabId`, as a user's gesture (Back skips pages left
 *  without one), and return its (JSON-able) value. */
export async function runInPage<T>(app: ElectronApplication, page: Page, tabId: string, script: string): Promise<T> {
  const guest = await guestId(page, tabId)
  return (await app.evaluate(({ webContents }, { guest, script }) => webContents.fromId(guest)!.executeJavaScript(script, true), {
    guest,
    script
  })) as T
}

/** Press a key in the page of browser tab `tabId` (`keyCode` as in Electron accelerators). */
export async function pressInPage(
  app: ElectronApplication,
  page: Page,
  tabId: string,
  keyCode: string,
  modifiers: ('meta' | 'shift' | 'alt' | 'control')[]
): Promise<void> {
  const guest = await guestId(page, tabId)
  await app.evaluate(
    ({ webContents }, { guest, keyCode, modifiers }) => {
      const wc = webContents.fromId(guest)!
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
    },
    { guest, keyCode, modifiers }
  )
}

/** The web contents id of browser tab `tabId`'s page. */
export function guestId(page: Page, tabId: string): Promise<number> {
  return page
    .getByTestId(`browser-page-${tabId}`)
    .evaluate((el) => (el as unknown as { getWebContentsId(): number }).getWebContentsId())
}

/** Open a browser tab from the New tab menu; its tab id. */
export async function newBrowserTab(page: Page, projectId: string): Promise<string> {
  const before = new Set((await tabsOf(page, projectId)).map((t) => t.id))
  await page.getByTestId('tab-add').click()
  await page.getByTestId('tab-add-browser').click()
  await expect.poll(async () => before.has((await activeIdOf(page, projectId)) ?? '')).toBe(false)
  return (await activeIdOf(page, projectId))!
}

/** Type `address` into the visible browser tab's address field and press Enter. The key is dispatched in
 *  the document: Enter gives the page keyboard focus at once, and an input-pipeline key whose focus goes
 *  to another process midway is sometimes never answered, which leaves `press` waiting. */
export async function goTo(page: Page, address: string): Promise<void> {
  const field = addressField(page)
  await field.fill(address)
  await field.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
}

/** The visible browser tab's address field. */
export function addressField(page: Page) {
  return page.getByTestId('browser-address').locator('visible=true')
}

/** A browser tab as the store holds it. */
export async function browserTab(page: Page, projectId: string, tabId: string): Promise<TabSnap | undefined> {
  return (await tabsOf(page, projectId)).find((t) => t.id === tabId)
}

/** Right-click near the start of the element `selector` of tab `tabId`'s page, or of the page in its frame
 *  `frame`; the names of the menu's items. */
export async function rightClickInPage(
  app: ElectronApplication,
  page: Page,
  tabId: string,
  selector: string,
  frame?: string
): Promise<string[]> {
  const deviceScale = await app.evaluate(
    ({ screen, BrowserWindow }) => screen.getDisplayMatching(BrowserWindow.getAllWindows()[0].getBounds()).scaleFactor
  )
  const at = await runInPage<{ x: number; y: number }>(
    app,
    page,
    tabId,
    `(() => { const frame = ${frame ? `document.querySelector(${JSON.stringify(frame)})` : 'null'}
      const from = frame ? frame.getBoundingClientRect() : { left: 0, top: 0 }
      const r = (frame ? frame.contentDocument : document).querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
      const z = window.outerWidth && devicePixelRatio / ${deviceScale}
      return { x: Math.round((from.left + r.left + Math.min(r.width / 2, 30)) * z), y: Math.round((from.top + r.top + r.height / 2) * z) } })()`
  )
  const id = await guestId(page, tabId)
  // The menu opens at the pointer. A page that has only just come on screen reports the place wrong:
  // Chromium learns where the page is with its next frame.
  await expect(async () => {
    if (await page.getByTestId('page-menu').isVisible()) await closePageMenu(page)
    await app.evaluate(
      ({ webContents }, { id, x, y }) => {
        const wc = webContents.fromId(id)!
        wc.sendInputEvent({ type: 'mouseDown', button: 'right', x, y, clickCount: 1 })
        wc.sendInputEvent({ type: 'mouseUp', button: 'right', x, y, clickCount: 1 })
      },
      { id, ...at }
    )
    await expect(page.getByTestId('page-menu')).toBeVisible({ timeout: 2000 })
    const menu = present(await page.getByTestId('page-menu').boundingBox(), 'the menu')
    const box = present(await page.getByTestId(`browser-page-${tabId}`).boundingBox(), 'the page')
    const zoom = await page.evaluate(() => window.pomade.browser.windowZoom())
    expect(Math.abs(menu.x - (box.x + at.x / zoom))).toBeLessThan(3)
    expect(Math.abs(menu.y - (box.y + at.y / zoom))).toBeLessThan(3)
  }).toPass()
  const items = await page.getByTestId('page-menu').getByRole('menuitem').allInnerTexts()
  return items.map((text) => text.replace(/\s*›$/, ''))
}

export async function closePageMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('page-menu')).toHaveCount(0)
}

/** Click the element `selector` in the page of browser tab `tabId` with the mouse: the page has then been
 *  used, as `beforeunload` and a window of its own need. */
export async function clickInPage(app: ElectronApplication, page: Page, tabId: string, selector: string): Promise<void> {
  const at = await runInPage<{ x: number; y: number }>(
    app,
    page,
    tabId,
    `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`
  )
  const guest = await guestId(page, tabId)
  await app.evaluate(
    ({ webContents }, { guest, at }) => {
      const wc = webContents.fromId(guest)!
      wc.sendInputEvent({ type: 'mouseDown', ...at, button: 'left', clickCount: 1 })
      wc.sendInputEvent({ type: 'mouseUp', ...at, button: 'left', clickCount: 1 })
    },
    { guest, at }
  )
}

/** Start `script` in the page of browser tab `tabId` without waiting for it: its value, or its error as
 *  text, lands in the page's `window.result`. For what waits for an answer. */
export async function startInPage(app: ElectronApplication, page: Page, tabId: string, script: string): Promise<void> {
  const guest = await guestId(page, tabId)
  await app.evaluate(
    ({ webContents }, { guest, script }) => {
      void webContents
        .fromId(guest)!
        .executeJavaScript(`window.result = 'waiting'; setTimeout(async () => { try { window.result = await (${script}) } catch (e) { window.result = String(e) } })`, true)
    },
    { guest, script }
  )
}
