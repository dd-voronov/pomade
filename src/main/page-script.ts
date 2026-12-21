// Pomade — E-054: Pomade's own script in every page, run before the page's first one. It mends what
// Electron leaves broken for a site, and gives no page anything it could not do without it: main checks
// every permission and file access itself (`site-permissions.ts`, `file-grants.ts`).
//
// - `prompt()`: Electron replaces it with one that throws; the script puts the browser's own back, whose
//   dialog main shows (`page-questions.ts`).
// - Unanswered permissions: Electron reports every permission that is not granted as denied, and many
//   sites then never ask. The script reports them as not asked yet, until a request is refused.
// - File edits: a file access main refuses is asked about and tried again. The question travels as a
//   `confirm()` whose text starts with `FILE_QUESTION`; it waits like any dialog of the page.
// - The folder picker and the save picker are taken away. A folder is never allowed. The save picker
//   empties the chosen file before main hears of it; without it a site saves by a download, which has
//   its own Save window (`downloads.ts`).
// - `file:` links: Chromium refuses one in any page that is not a file itself, before main hears of it. In
//   a local page the link gets the page's own kind of address as it is clicked, and goes on as a link to
//   that file: main judges it like any other (`browser.ts`).
//
// It is added through the DevTools protocol (`webContents.debugger`), the one way to run before a page's
// scripts without giving the page a preload. The same connection tells main where a page is about to go
// (`Page.frameRequestedNavigation`, `Page.frameStartedNavigating`), which the leave question needs.
// Developer tools open beside it as usual. The protocol's `Page` domain is all it uses.

import { randomBytes } from 'node:crypto'

import type { WebContents } from 'electron'

import { LOCAL_PAGE_SCHEME } from '@shared/local-pages'

/** Starts the text of a file question; random per run, so no page's own message is taken for one. */
export const FILE_QUESTION = `pomade-file-${randomBytes(16).toString('hex')}:`

/** The file name in a file question's text; null for a page's own message. */
export function fileQuestion(message: string): { name: string; access: 'read' | 'change' } | null {
  if (!message.startsWith(FILE_QUESTION)) return null
  const text = message.slice(FILE_QUESTION.length)
  const cut = text.indexOf(':')
  return { access: text.slice(0, cut) === 'readwrite' ? 'change' : 'read', name: text.slice(cut + 1) }
}

/** Runs in the page's own world. */
export const PAGE_SCRIPT = `(() => {
  const { apply } = Reflect
  const put = (on, name, value) =>
    Object.defineProperty(on, name, { value, writable: true, configurable: true, enumerable: true })

  if (window === window.top) {
    // A frame made for a moment has the browser's own prompt; it is asked for this window.
    put(window, 'prompt', function prompt(...args) {
      const frame = document.createElement('iframe')
      document.documentElement.append(frame)
      const own = frame.contentWindow.prompt
      frame.remove()
      return apply(own, window, args)
    })

    if (location.protocol === '${LOCAL_PAGE_SCHEME}:') {
      const [, key] = location.pathname.split('/')
      for (const type of ['click', 'auxclick']) addEventListener(type, (e) => {
        const link = e.composedPath().find((n) => n instanceof HTMLAnchorElement || n instanceof HTMLAreaElement)
        if (link && link.protocol === 'file:' && (!link.host || link.host === 'localhost'))
          link.href = location.origin + '/' + key + link.pathname + link.search + link.hash
      }, true)
    }
  }

  const refused = new Set()
  const ASKED = ['camera', 'microphone', 'geolocation', 'notifications']
  if (window.Permissions) {
    const { query } = Permissions.prototype
    put(Permissions.prototype, 'query', async function (...args) {
      const status = await apply(query, this, args)
      const name = args[0]?.name
      if (status.state === 'denied' && ASKED.includes(name) && !refused.has(name)) {
        Object.defineProperty(status, 'state', { value: 'prompt', configurable: true })
      }
      return status
    })
  }
  if (window.MediaDevices) {
    const { getUserMedia } = MediaDevices.prototype
    put(MediaDevices.prototype, 'getUserMedia', async function (...args) {
      try {
        return await apply(getUserMedia, this, args)
      } catch (err) {
        if (err.name === 'NotAllowedError') {
          if (args[0]?.video) refused.add('camera')
          if (args[0]?.audio) refused.add('microphone')
        }
        throw err
      }
    })
  }
  if (window.Notification) {
    const native = Object.getOwnPropertyDescriptor(Notification, 'permission').get
    const { requestPermission } = Notification
    Object.defineProperty(Notification, 'permission', {
      get() {
        const now = apply(native, Notification, [])
        return now === 'granted' || refused.has('notifications') ? now : 'default'
      },
      configurable: true,
      enumerable: true
    })
    put(Notification, 'requestPermission', async (done) => {
      const answer = await apply(requestPermission, Notification, [])
      if (answer === 'denied') refused.add('notifications')
      done?.(answer)
      return answer
    })
  }

  delete window.showDirectoryPicker
  delete window.showSaveFilePicker
  if (window.FileSystemHandle) {
    const handles = FileSystemHandle.prototype
    const files = FileSystemFileHandle.prototype
    const { queryPermission } = handles
    const { getFile, createWritable } = files
    const { confirm } = window
    const modeOf = (how) => (how?.mode === 'readwrite' ? 'readwrite' : 'read')
    /** Ask for the file when main refuses it. */
    const ensure = async (handle, mode) => {
      if (handle.kind !== 'file' || (await apply(queryPermission, handle, [{ mode }])) === 'granted') return
      apply(confirm, window, ['${FILE_QUESTION}' + mode + ':' + handle.name])
    }
    put(files, 'getFile', async function () {
      await ensure(this, 'read')
      return apply(getFile, this, [])
    })
    put(files, 'createWritable', async function (...args) {
      await ensure(this, 'readwrite')
      return apply(createWritable, this, args)
    })
    put(handles, 'requestPermission', async function (how) {
      await ensure(this, modeOf(how))
      return apply(queryPermission, this, [{ mode: modeOf(how) }])
    })
    put(handles, 'queryPermission', async function (how) {
      const now = await apply(queryPermission, this, [{ mode: modeOf(how) }])
      return now === 'denied' && this.kind === 'file' ? 'prompt' : now
    })
  }
})()`

/** What a page set out to do before it was asked to stay. */
export interface PageTrip {
  url: string
  /** The page's own doing (a link, a form, its script) or Pomade's (the bar, the menu, History). */
  by: 'page' | 'pomade'
  /** `form`: sends a form, which cannot be sent again from outside the page. */
  kind: 'open' | 'reload' | 'form' | 'history'
}

/** Read a protocol message about the page's main frame; null for any other. */
export function tripOf(method: string, params: Record<string, unknown>, mainFrame: string | null): PageTrip | null {
  const url = String(params['url'] ?? '')
  if (params['frameId'] !== mainFrame || !url) return null
  if (method === 'Page.frameRequestedNavigation') {
    if (params['disposition'] !== 'currentTab') return null
    const reason = String(params['reason'])
    return { url, by: 'page', kind: reason === 'reload' ? 'reload' : reason === 'formSubmissionPost' ? 'form' : 'open' }
  }
  if (method === 'Page.frameStartedNavigating') {
    const type = String(params['navigationType'])
    // Within the document (a `#` link, `pushState`): the page stays.
    if (/sameDocument$/i.test(type)) return null
    const kind = type.startsWith('reload') ? 'reload' : type.startsWith('history') ? 'history' : 'open'
    return { url, by: 'pomade', kind }
  }
  return null
}

/** Put Pomade's script into every document `page` loads from now on, and report where it sets out to. */
export function mendPages(page: WebContents, onTrip: (trip: PageTrip) => void): void {
  let mainFrame: string | null = null
  const connect = (): void => {
    if (page.isDestroyed()) return
    try {
      page.debugger.attach('1.3')
    } catch (err) {
      console.warn('[browser] a page runs without Pomade’s script:', err)
      return
    }
    const send = (method: string, params?: object): Promise<unknown> => page.debugger.sendCommand(method, params)
    void Promise.all([
      send('Page.enable'),
      send('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_SCRIPT, runImmediately: true }),
      send('Page.getFrameTree').then((tree) => {
        mainFrame = (tree as { frameTree: { frame: { id: string } } }).frameTree.frame.id
      })
    ]).catch(() => undefined) // the page is gone
  }
  page.debugger.on('message', (_e, method: string, params: Record<string, unknown>) => {
    const trip = tripOf(method, params, mainFrame)
    if (trip) onTrip(trip)
  })
  page.debugger.on('detach', () => setImmediate(connect))
  connect()
}
