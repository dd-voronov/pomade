// Pomade e2e — the gestures of commenting on a page in a browser tab (T-390): a real mouse selection inside
// the page, a click at a text, and what the marks cover. The marks are the page's CSS highlights, which its
// own scripts can see too.

import { expect, type ElectronApplication, type Page } from '@playwright/test'

import { guestId, runInPage } from './browser-pages'

/** Pomade's isolated world (`POMADE_WORLD` in main/page-questions.ts). */
const POMADE_WORLD = 1054

interface Place {
  left: number
  right: number
  top: number
  bottom: number
  /** Window pixels per CSS pixel of the page. */
  zoom: number
}

/** Where `words`, one run of text on one line, are in the page's view; in its CSS pixels. */
export async function placeInPage(app: ElectronApplication, page: Page, tabId: string, words: string): Promise<Place> {
  const deviceScale = await app.evaluate(
    ({ screen, BrowserWindow }) => screen.getDisplayMatching(BrowserWindow.getAllWindows()[0].getBounds()).scaleFactor
  )
  const at = await runInPage<Place | null>(
    app,
    page,
    tabId,
    `(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.data.indexOf(${JSON.stringify(words)})
        if (at < 0 || !node.parentElement.checkVisibility()) continue
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + ${words.length})
        const { left, right, top, bottom } = range.getBoundingClientRect()
        return { left, right, top, bottom, zoom: devicePixelRatio / ${deviceScale} }
      }
      return null
    })()`
  )
  if (!at) throw new Error(`placeInPage: no single run of text holds ${JSON.stringify(words)}`)
  return at
}

/** Drag the mouse over `words` in the page of tab `tabId`. */
export async function selectInPage(app: ElectronApplication, page: Page, tabId: string, words: string): Promise<void> {
  const id = await guestId(page, tabId)
  // A page that has only just come on screen takes the mouse in the wrong place.
  await expect(async () => {
    const { left, right, top, bottom, zoom } = await placeInPage(app, page, tabId, words)
    const y = Math.round(((top + bottom) / 2) * zoom)
    const xs = [left + 1, (left + right) / 2, right - 1].map((x) => Math.round(x * zoom))
    await app.evaluate(
      ({ webContents }, { id, xs, y }) => {
        const wc = webContents.fromId(id)!
        const held: { button: 'left'; modifiers: 'leftbuttondown'[] } = { button: 'left', modifiers: ['leftbuttondown'] }
        wc.sendInputEvent({ type: 'mouseMove', x: xs[0], y })
        wc.sendInputEvent({ type: 'mouseDown', x: xs[0], y, button: 'left', clickCount: 1 })
        wc.sendInputEvent({ type: 'mouseMove', x: xs[1], y, ...held })
        wc.sendInputEvent({ type: 'mouseMove', x: xs[2], y, ...held })
        wc.sendInputEvent({ type: 'mouseUp', x: xs[2], y, button: 'left', clickCount: 1 })
      },
      { id, xs, y }
    )
    await expect.poll(() => selectionInPage(app, page, tabId), { timeout: 1000 }).toBe(words)
  }).toPass()
}

export const selectionInPage = (app: ElectronApplication, page: Page, tabId: string): Promise<string> =>
  runInPage<string>(app, page, tabId, 'String(getSelection())')

/** Click the middle of `words` in the page of tab `tabId`. */
export async function clickWordsInPage(app: ElectronApplication, page: Page, tabId: string, words: string): Promise<void> {
  const { left, right, top, bottom, zoom } = await placeInPage(app, page, tabId, words)
  const at = { x: Math.round(((left + right) / 2) * zoom), y: Math.round(((top + bottom) / 2) * zoom) }
  await app.evaluate(
    ({ webContents }, { id, at }) => {
      const wc = webContents.fromId(id)!
      wc.sendInputEvent({ type: 'mouseDown', ...at, button: 'left', clickCount: 1 })
      wc.sendInputEvent({ type: 'mouseUp', ...at, button: 'left', clickCount: 1 })
    },
    { id: await guestId(page, tabId), at }
  )
}

/** Select `words` in the page and comment on them with the button beside the selection. */
export async function commentInPage(app: ElectronApplication, page: Page, tabId: string, words: string, text: string): Promise<void> {
  await selectInPage(app, page, tabId, words)
  await page.getByTestId('comment-selection').click()
  await page.getByTestId('comment-text').fill(text)
  await page.getByTestId('comment-text').press('Enter')
  await expect(page.getByTestId('comment-box')).toHaveCount(0)
}

/** The words under the page's marks, in the page's order, by look. */
export function marksInPage(
  app: ElectronApplication,
  page: Page,
  tabId: string,
  look: 'any' | 'active' | 'draft' = 'any'
): Promise<string[]> {
  const names = { any: ['pomade-comment', 'pomade-comment-active'], active: ['pomade-comment-active'], draft: ['pomade-comment-draft'] }[look]
  return runInPage<string[]>(
    app,
    page,
    tabId,
    `${JSON.stringify(names)}.flatMap((name) => [...(CSS.highlights.get(name) ?? [])]).map((mark) => {
      const range = document.createRange()
      range.setStart(mark.startContainer, mark.startOffset)
      range.setEnd(mark.endContainer, mark.endOffset)
      return range
    }).sort((a, b) => a.compareBoundaryPoints(Range.START_TO_START, b)).map((range) => String(range))`
  )
}

/** Whether the comment script runs in the page of tab `tabId`. */
export async function hasCommentScript(app: ElectronApplication, page: Page, tabId: string): Promise<boolean> {
  return app.evaluate(
    async ({ webContents }, { id, world }) =>
      (await webContents.fromId(id)!.executeJavaScriptInIsolatedWorld(world, [{ code: "'pomadeComments' in globalThis" }])) as boolean,
    { id: await guestId(page, tabId), world: POMADE_WORLD }
  )
}

/** Serve every website from the server at `port`, whatever its name: no request leaves the Mac. Its pages are
 *  `WebServer.extra['http://name/path']`. Sites on this Mac are reached as always. */
export async function standInWebsites(app: ElectronApplication, port: number): Promise<void> {
  await app.evaluate(
    ({ session }, rules) => session.fromPartition('persist:browser').setProxy({ proxyRules: rules }),
    `http=localhost:${port};https=localhost:${port}`
  )
}

/** Where the element `selector` is in the page's view, in the pixels a mouse event takes. */
export async function boxInPage(
  app: ElectronApplication,
  page: Page,
  tabId: string,
  selector: string
): Promise<{ x: number; y: number; width: number; height: number }> {
  const deviceScale = await app.evaluate(
    ({ screen, BrowserWindow }) => screen.getDisplayMatching(BrowserWindow.getAllWindows()[0].getBounds()).scaleFactor
  )
  return runInPage(
    app,
    page,
    tabId,
    `(() => { const { x, y, width, height } = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
      const z = devicePixelRatio / ${deviceScale}
      return { x: x * z, y: y * z, width: width * z, height: height * z } })()`
  )
}

/** Drag the mouse in the page of tab `tabId` through `points`, in the pixels of `boxInPage`; one point is a click. */
export async function dragInPage(app: ElectronApplication, page: Page, tabId: string, points: { x: number; y: number }[]): Promise<void> {
  await app.evaluate(
    ({ webContents }, { id, points }) => {
      const wc = webContents.fromId(id)!
      const at = points.map(({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }))
      wc.sendInputEvent({ type: 'mouseMove', ...at[0] })
      wc.sendInputEvent({ type: 'mouseDown', ...at[0], button: 'left', clickCount: 1 })
      for (const to of at.slice(1)) wc.sendInputEvent({ type: 'mouseMove', ...to, button: 'left', modifiers: ['leftbuttondown'] })
      wc.sendInputEvent({ type: 'mouseUp', ...at.at(-1)!, button: 'left', clickCount: 1 })
    },
    { id: await guestId(page, tabId), points }
  )
}

/** Whether the script has something over the page: an outline of a block or an area, or comment mode. */
export const hasOutlines = (app: ElectronApplication, page: Page, tabId: string): Promise<boolean> =>
  runInPage<boolean>(app, page, tabId, "document.querySelector('pomade-comments') !== null")
