// Pomade — E-054: small windows of their own for the pages that need the page that opened them — a
// "Sign in with…" window reports back through `window.opener`. A browser tab cannot give a page its
// opener: Chromium makes the new page itself, and a `<webview>` cannot take one over. `wantsOwnWindow`
// (shared/page-questions.ts) tells such a request from an ordinary one, which opens a tab.
//
// - **The lock is every page's**: sandbox on, Node off, context isolation on, no preload, the browser's
//   session. It loads web addresses only — never a local page, never one of Pomade's own schemes.
// - **The title is its address** and nothing the page says, so the Owner sees where they type a password.
// - It needs a click or a key in the page that opens it, one per window, and opens over Pomade's window.
// - It closes when the site closes it, with its opener's tab, and with Pomade's window.
//
// The window is a `BaseWindow`: it is not among `BrowserWindow.getAllWindows()`, so nothing Pomade sends
// to its windows ever reaches a website. Its keys are its own: only Edit, Hide, Minimize and Quit reach
// the application menu, whose other items act on Pomade's window behind it.

import {
  BaseWindow,
  screen,
  WebContentsView,
  type BrowserWindow,
  type HandlerDetails,
  type WebContents,
  type WindowOpenHandlerResponse
} from 'electron'

import { hostOf, isBrowsableUrl, loadFailure } from '@shared/browser'
import { isLocalPageUrl } from '@shared/local-pages'
import { wantsOwnWindow, windowTitle } from '@shared/page-questions'
import { watchQuestions } from './page-questions'

/** How long a click or a key allows a window (Chromium's transient activation). */
const GESTURE_MS = 5000

const SIZE = { width: 500, height: 640, minWidth: 320, minHeight: 240 }

/** The menu chords a page's window leaves to the application menu, by key. */
const MENU_KEYS = new Set(['a', 'c', 'v', 'x', 'z', 'y', 'h', 'm', 'q'])

/** The last click or key in each page that opened no window yet. */
const gestures = new WeakMap<WebContents, number>()

function noteGestures(page: WebContents): void {
  page.on('input-event', (_event, input) => {
    if (input.type === 'mouseDown' || input.type === 'rawKeyDown' || input.type === 'keyDown') gestures.set(page, Date.now())
  })
}

/** What every page of a window may load: the web and the blank page it starts on. */
const mayLoad = (url: string): boolean => isBrowsableUrl(url) && !isLocalPageUrl(url)

const isTest = process.env['NODE_ENV'] === 'test'

function createWindow(win: BrowserWindow, page: WebContents, asked: { width?: number; height?: number }): BaseWindow {
  const over = win.getBounds()
  const { workArea } = screen.getDisplayMatching(over)
  const fit = (size: number | undefined, usual: number, least: number, most: number): number =>
    Math.round(Math.min(Math.max(size || usual, least), most))
  const width = fit(asked.width, SIZE.width, SIZE.minWidth, workArea.width)
  const height = fit(asked.height, SIZE.height, SIZE.minHeight, workArea.height - 40)
  const window = new BaseWindow({
    parent: win,
    show: false,
    title: 'Blank page',
    useContentSize: true,
    width,
    height,
    minWidth: SIZE.minWidth,
    minHeight: SIZE.minHeight,
    x: Math.max(workArea.x, Math.round(over.x + (over.width - width) / 2)),
    y: Math.max(workArea.y, Math.round(over.y + (over.height - height) / 3)),
    fullscreenable: false,
    minimizable: false,
    // A test window is never the key window (as `createWindow` in index.ts).
    ...(isTest ? { focusable: false } : {}),
    backgroundColor: '#ffffff'
  })
  const view = new WebContentsView({ webContents: page })
  view.setBackgroundColor('#ffffff')
  window.contentView.addChildView(view)
  const fill = (): void => {
    const { width, height } = window.getContentBounds()
    view.setBounds({ x: 0, y: 0, width, height })
  }
  fill()
  window.on('resize', fill)
  // Test windows are never seen and never take focus (as `createWindow` in index.ts).
  if (isTest) {
    window.setOpacity(0)
    window.showInactive()
    window.setPosition(workArea.x + workArea.width - 1, workArea.y, false)
  } else {
    window.show()
    page.focus()
  }
  return window
}

function watchWindow(
  win: BrowserWindow,
  tab: WebContents,
  opener: WebContents,
  page: WebContents,
  window: BaseWindow,
  openTab: (url: string, background: boolean) => void
): void {
  const title = (text: string): void => {
    if (!window.isDestroyed()) window.setTitle(text)
  }
  const close = (): void => {
    if (!page.isDestroyed()) page.close()
    if (!window.isDestroyed()) window.destroy()
  }
  window.on('closed', close)
  page.once('destroyed', close)
  tab.once('destroyed', close)
  if (opener !== tab) opener.once('destroyed', close)
  page.on('render-process-gone', close)

  const guard = (event: { url: string; preventDefault: () => void }): void => {
    if (!mayLoad(event.url)) event.preventDefault()
  }
  page.on('will-navigate', guard)
  page.on('will-redirect', guard)
  page.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) title(windowTitle(event.url))
  })
  page.on('did-navigate', (_event, url) => title(windowTitle(url)))
  page.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame) title(windowTitle(url))
  })
  page.on('did-fail-load', (_event, code, _text, url, isMainFrame) => {
    const failure = isMainFrame ? loadFailure(code, url) : null
    if (failure) title(failure.headline.includes(hostOf(url)) ? failure.headline : `${failure.headline} — ${hostOf(url)}`)
    // A load that was cut short leaves the page it was on.
    else if (isMainFrame) title(windowTitle(page.getURL()))
  })

  page.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const chord = process.platform === 'darwin' ? input.meta : input.control
    page.setIgnoreMenuShortcuts(chord && !MENU_KEYS.has(input.key.toLowerCase()))
    if (!chord || input.alt || input.control === input.meta) return
    if (input.code === 'KeyW') {
      event.preventDefault()
      close()
    } else if (input.code === 'KeyR') {
      event.preventDefault()
      if (!input.isAutoRepeat) page.reload()
    }
  })
  allowWindows(win, tab, page, openTab)
  watchQuestions(page, window)
}

/** Answer the new-window requests of `page`: a window of its own, else `openTab`. `tab` is the page of
 *  the browser tab it all started in — `page` itself, unless that is already in a window of its own. */
export function allowWindows(
  win: BrowserWindow,
  tab: WebContents,
  page: WebContents,
  openTab: (url: string, background: boolean) => void
): void {
  noteGestures(page)
  page.setWindowOpenHandler(({ url, features, disposition }: HandlerDetails): WindowOpenHandlerResponse => {
    const used = Date.now() - (gestures.get(page) ?? 0) < GESTURE_MS
    if (!wantsOwnWindow({ url, features, disposition }, page.getURL()) || !used || win.isDestroyed()) {
      openTab(url, disposition === 'background-tab')
      return { action: 'deny' }
    }
    gestures.delete(page)
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        webPreferences: {
          sandbox: true,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          nodeIntegrationInWorker: false,
          contextIsolation: true,
          webSecurity: true,
          allowRunningInsecureContent: false,
          webviewTag: false,
          navigateOnDragDrop: false
        }
      },
      createWindow: (options) => {
        // Electron passes the page Chromium made, and leaves it out of the options' type.
        const { webContents: made } = options as typeof options & { webContents: WebContents }
        const window = createWindow(win, made, options)
        window.setTitle(windowTitle(url))
        watchWindow(win, tab, page, made, window, openTab)
        return made
      }
    }
  })
}
