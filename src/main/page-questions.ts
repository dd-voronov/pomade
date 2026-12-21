// Pomade — E-054: the questions a page has for the Owner, asked and settled in one place: the use of the
// camera, microphone, location and notifications, the read and change of a picked file, the page's own
// messages (`alert`, `confirm`, `prompt`) and its wish not to be left.
//
// **A question belongs to its page.** Main holds it and sends it to the window (`EV.browserQuestion`),
// which shows it in the page's own tab and nowhere else; nothing native opens and Pomade is never blocked
// — only the page waits, as it would in any browser. It goes (`EV.browserQuestionGone`) when it is
// answered, when the page leaves and when the tab closes. A page in a window of its own
// (`page-windows.ts`) has no Pomade UI: its questions are native alerts on that window.
//
// **Permissions.** A request is asked about once per site and the answer kept (`site-permissions.ts`); a
// check is only ever answered from the kept answers. The site is the one the tab shows, also when a frame
// inside it asks, as in Chrome.
//
// **Messages.** Electron shows a page's messages as native alerts and refuses `prompt`; its listener for
// them (`-run-dialog`, an event Electron leaves out of its types) is replaced. From a site's second message
// on the Owner can stop the rest, until the tab goes to another site.
//
// **Leaving.** Electron asks main whether to leave at once (`will-prevent-unload`), and a question takes
// time. So the page stays, and on Leave main sets out again to where the page was going (`PageTrip`).
// Closing a tab asks the page first (`mayClose`): a load that never starts makes Chromium run the page's
// `beforeunload`, and is stopped. A page that does not answer in a second is closed.

import type { BaseWindow, Session, WebContents, WebFrameMain } from 'electron'

import { isBrowsableUrl } from '@shared/browser'
import { EV } from '@shared/ipc-api'
import {
  clipMessage,
  permissionWish,
  siteKey,
  siteName,
  type PageAnswer,
  type PageAsk,
  type PageQuestion,
  type SiteAnswer,
  type SiteAnswers,
  type SitePermission,
  type SitePermissions
} from '@shared/page-questions'
import { FileGrants } from './file-grants'
import { fileQuestion, mendPages, type PageTrip } from './page-script'
import { macAllows, siteAnswers } from './site-permissions'
import { safeBroadcast, showAlert } from './windows'

/** The isolated world Pomade's own scripts run in, out of the page's sight. */
export const POMADE_WORLD = 1054

/** An address that never answers: setting out to it only runs the page's `beforeunload`. */
const NOWHERE_SCHEME = 'pomade-nowhere'
const NOWHERE = `${NOWHERE_SCHEME}://leave/`

/** How long a closing page may take to say whether it minds. */
const CLOSE_ANSWER_MS = 1000

/** How long after Leave the page may set out without another question. */
const LEAVE_MS = 10_000

/** What Electron tells of a page's message. */
interface DialogInfo {
  frame: WebFrameMain | null
  dialogType: 'alert' | 'confirm' | 'prompt'
  messageText: string
  defaultPromptText: string
}

interface OpenQuestion {
  question: PageQuestion
  /** The key a permission question is remembered under. */
  key: string | null
  settle: (answer: PageAnswer | null) => void
}

interface AskingPage {
  contents: WebContents
  /** The window of its own the page is in; null for a tab. */
  window: BaseWindow | null
  /** The messages the tab's site has shown, those of its frames too, and whether the rest are stopped. */
  messages: { site: string; shown: number; stopped: boolean }
  trip: PageTrip | null
  /** Pomade is taking the page elsewhere (the bar, the menu): its messages no longer wait for the Owner,
   *  or the page could not go. */
  departing: boolean
  /** The Owner said Leave: no question until then. */
  leavesUntil: number
  /** The page is being asked whether its tab may close. */
  closing: { answer: Promise<boolean>; minds: () => void; agrees: () => void } | null
}

const pages = new Map<number, AskingPage>()
const open = new Map<number, OpenQuestion>()
const grants = new FileGrants()
let nextId = 1

// ─── Asking ───────────────────────────────────────────────────────────────────

/** Ask the Owner; null when the question went unanswered, because the page left or closed. */
function ask(page: AskingPage, site: string, what: PageAsk, key: string | null = null): Promise<PageAnswer | null> {
  const question: PageQuestion = { id: nextId++, webContentsId: page.contents.id, site, ask: what }
  return new Promise((resolve) => {
    const gone = new AbortController()
    open.set(question.id, {
      question,
      key,
      settle: (answer) => {
        if (!open.delete(question.id)) return
        gone.abort()
        if (!page.window) safeBroadcast(EV.browserQuestionGone, question.id)
        resolve(answer)
      }
    })
    if (page.window) void askNatively(page.window, question, gone.signal).then((answer) => answerQuestion(question.id, answer))
    else safeBroadcast(EV.browserQuestion, question)
  })
}

/** The Owner's answer to the question `id`; one that is gone is ignored. */
export function answerQuestion(id: number, answer: PageAnswer): void {
  open.get(id)?.settle(answer)
}

function questionsOf(pageId: number): OpenQuestion[] {
  return [...open.values()].filter((o) => o.question.webContentsId === pageId)
}

function dropQuestions(pageId: number, which: (ask: PageAsk) => boolean = () => true): void {
  for (const o of questionsOf(pageId)) if (which(o.question.ask)) o.settle(null)
}

/** The question of a page in a window of its own. It cannot take text: `prompt` is answered with none. */
async function askNatively(window: BaseWindow, { site, ask: what }: PageQuestion, signal: AbortSignal): Promise<PageAnswer> {
  const alert = async (message: string, detail: string, buttons: string[], cancelId: number): Promise<number> =>
    window.isDestroyed() ? cancelId : showAlert({ message, detail, buttons, cancelId, defaultId: 0, signal }, window)
  if (what.kind === 'permission') {
    return { ok: (await alert(`${site} wants to ${permissionWish(what.permissions)}.`, '', ['Allow', "Don't allow"], 1)) === 0 }
  }
  if (what.kind === 'file') {
    const name = what.path.slice(what.path.lastIndexOf('/') + 1)
    if (what.access === 'change') {
      return { ok: (await alert(`Let ${site} change ${name}?`, what.path, ['Allow changes', "Don't allow"], 1)) === 0, access: 'change' }
    }
    const chosen = await alert(`Let ${site} read ${name}?`, what.path, ['Read only', 'Read and change', "Don't allow"], 2)
    return { ok: chosen !== 2, access: chosen === 1 ? 'change' : 'read' }
  }
  if (what.kind === 'dialog' && what.dialog !== 'prompt') {
    const buttons = [...(what.dialog === 'confirm' ? ['OK', 'Cancel'] : ['OK']), ...(what.again ? ['Stop messages'] : [])]
    const chosen = await alert(`${site} says`, what.message, buttons, what.dialog === 'confirm' ? 1 : 0)
    return { ok: chosen === 0, mute: buttons[chosen] === 'Stop messages' }
  }
  return { ok: false }
}

// ─── Permissions ──────────────────────────────────────────────────────────────

/** The remembered name of the site a page shows; null when it has none. */
function keyOf(contents: WebContents): string | null {
  try {
    return siteKey(contents.mainFrame.origin, contents.getURL())
  } catch {
    return null // the page is going
  }
}

const siteOf = (contents: WebContents): string => {
  const key = keyOf(contents)
  return key === null ? 'This page' : siteName(key)
}

/** What Pomade asks about, in the words of a request; [] for whatever is refused unasked. */
function requested(permission: string, mediaTypes: readonly string[] = []): SitePermission[] {
  if (permission === 'geolocation') return ['location']
  if (permission === 'notifications') return ['notifications']
  if (permission !== 'media') return []
  return [
    ...(mediaTypes.includes('video') ? (['camera'] as const) : []),
    ...(mediaTypes.includes('audio') ? (['microphone'] as const) : [])
  ]
}

/** A frame of another site may use what its page passes on to it, which Chromium checks; notifications
 *  cannot be passed on. */
function foreignFrame(contents: WebContents, frameUrl: string | undefined): boolean {
  try {
    return !frameUrl || new URL(frameUrl).origin !== new URL(contents.mainFrame.origin).origin
  } catch {
    return true
  }
}

async function requestPermission(contents: WebContents, permissions: SitePermission[]): Promise<boolean> {
  const page = pages.get(contents.id)
  const key = keyOf(contents)
  if (!page || key === null || permissions.length === 0) return false
  const book = siteAnswers()
  const known = book.answers(key)
  if (permissions.some((p) => known[p] === 'block')) return false
  const unknown = permissions.filter((p) => !known[p])
  if (unknown.length > 0 && !(await askPermission(page, key, unknown))) return false
  if (await macAllows(permissions)) return true
  tellMacRefused(permissions)
  return false
}

/** One question per site and set of permissions, however often the page asks meanwhile. */
const pending = new Map<string, Promise<boolean>>()

function askPermission(page: AskingPage, key: string, permissions: SitePermission[]): Promise<boolean> {
  const same = `${page.contents.id} ${key} ${permissions.join()}`
  let answer = pending.get(same)
  if (!answer) {
    answer = ask(page, siteName(key), { kind: 'permission', permissions }, key)
      .then((given) => {
        // Unanswered: the site asks again next time.
        if (given) rememberAnswer(key, permissions, given.ok ? 'allow' : 'block')
        return given?.ok ?? false
      })
      .finally(() => pending.delete(same))
    pending.set(same, answer)
  }
  return answer
}

/** Keep an answer, and settle by it whatever other pages of the site are asking right now. */
function rememberAnswer(key: string, permissions: readonly SitePermission[], answer: SiteAnswer | null): void {
  const book = siteAnswers()
  book.set(key, permissions, answer)
  const known = book.answers(key)
  for (const o of open.values()) {
    if (o.key !== key || o.question.ask.kind !== 'permission') continue
    const asked = o.question.ask.permissions
    if (asked.some((p) => known[p] === 'block')) o.settle({ ok: false })
    else if (asked.every((p) => known[p] === 'allow')) o.settle({ ok: true })
  }
}

const toldMac = new Set<string>()

/** macOS itself keeps the device from Pomade: say where to change that, once per run. */
function tellMacRefused(permissions: SitePermission[]): void {
  const what = permissions.filter((p) => p === 'camera' || p === 'microphone').join(' and ')
  if (toldMac.has(what)) return
  toldMac.add(what)
  safeBroadcast(EV.noticesQueued, [
    {
      title: `macOS keeps the ${what} from Pomade`,
      body: 'Allow Pomade in System Settings > Privacy & Security, then try again.',
      source: 'pomade',
      postedAt: new Date().toISOString()
    }
  ])
}

/** Answer the permission requests and checks of the browser's session. A page writing to the clipboard
 *  (a "Copy" button) is allowed; what is not named here is refused. */
export function answerPermissions(session: Session): void {
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission === 'clipboard-sanitized-write') return callback(true)
    if (permission === 'notifications' && foreignFrame(contents, details.requestingUrl)) return callback(false)
    const wanted = requested(permission, 'mediaTypes' in details ? details.mediaTypes : undefined)
    void requestPermission(contents, wanted)
      .catch(() => false)
      .then((allowed) => {
        if (!contents.isDestroyed()) callback(allowed)
      })
  })
  session.setPermissionCheckHandler((contents, permission, origin, details) => {
    if (permission === 'clipboard-sanitized-write') return true
    if (permission === 'fileSystem') {
      const access = details.fileAccessType === 'writable' ? 'change' : 'read'
      return !!details.filePath && grants.check(origin, details.filePath, access, details.isDirectory === true)
    }
    const [wanted] = requested(permission, details.mediaType ? [details.mediaType] : [])
    if (!wanted) return false
    if (contents && wanted === 'notifications' && foreignFrame(contents, origin)) return false
    // A service worker's check comes without a page.
    return siteAnswers().allowed(contents ? keyOf(contents) : siteKey(origin, ''), wanted)
  })
  session.protocol.handle(NOWHERE_SCHEME, () => new Promise<Response>(() => {}))
}

/** The remembered answers of the site in the page `id`; null when it shows none. */
export function sitePermissionsOf(id: number): SitePermissions | null {
  const contents = pages.get(id)?.contents
  const key = contents ? keyOf(contents) : null
  return key === null ? null : { key, site: siteName(key), answers: siteAnswers().answers(key) }
}

/** Change a remembered answer of the site `key` (null = ask again), and return its answers. The site is
 *  named, not the page: the page may have gone elsewhere while the Owner was choosing. */
export function setSitePermission(key: string, permission: SitePermission, answer: SiteAnswer | null): SiteAnswers {
  rememberAnswer(key, [permission], answer)
  return siteAnswers().answers(key)
}

// ─── Messages and files ───────────────────────────────────────────────────────

/** A question the page's script waits for. */
const stopsPage = (what: PageAsk): boolean => what.kind === 'dialog' || what.kind === 'file'

async function runDialog(page: AskingPage, info: DialogInfo): Promise<PageAnswer> {
  if (page.departing) return { ok: false }
  const origin = info.frame?.origin ?? ''
  const file = fileQuestion(info.messageText)
  if (file) return askFile(page, origin, file)

  const key = siteKey(origin, page.contents.getURL())
  const site = key === null ? siteOf(page.contents) : siteName(key)
  const top = siteOf(page.contents)
  if (page.messages.site !== top) page.messages = { site: top, shown: 0, stopped: false }
  const { messages } = page
  if (messages.stopped) return { ok: false }
  const answer = await ask(page, site, {
    kind: 'dialog',
    dialog: info.dialogType,
    message: clipMessage(info.messageText),
    defaultText: info.defaultPromptText,
    again: messages.shown++ > 0
  })
  if (answer?.mute) messages.stopped = true
  return answer ?? { ok: false }
}

async function askFile(page: AskingPage, origin: string, wanted: { name: string; access: 'read' | 'change' }): Promise<PageAnswer> {
  const { id } = page.contents
  // The site that gets the file, which in a frame is not the tab's; one without a name gets none.
  const key = siteKey(origin, page.contents.getURL())
  const path = key === null ? null : grants.toAsk(id, origin, wanted.name)
  if (key === null || path === null) return { ok: false }
  const answer = await ask(page, siteName(key), { kind: 'file', path, access: wanted.access })
  if (!answer) return { ok: false }
  const access = wanted.access === 'change' ? 'change' : (answer.access ?? 'read')
  grants.answer(id, origin, path, answer.ok ? access : 'none')
  return answer
}

// ─── Leaving ──────────────────────────────────────────────────────────────────

async function askToLeave(page: AskingPage, trip: PageTrip | null): Promise<void> {
  if (questionsOf(page.contents.id).some((o) => o.question.ask.kind === 'leave')) return
  const answer = await ask(page, siteOf(page.contents), { kind: 'leave', closing: false, form: trip?.kind === 'form' })
  if (!answer?.ok || !trip || page.contents.isDestroyed()) return
  page.leavesUntil = Date.now() + LEAVE_MS
  setOut(page.contents, trip)
}

/** Go where the page was going. */
function setOut(contents: WebContents, trip: PageTrip): void {
  if (trip.kind === 'form') return // sent again by the Owner
  if (trip.kind === 'reload') return contents.reload()
  if (trip.kind === 'history') {
    const { navigationHistory: history } = contents
    const at = history.getActiveIndex()
    const steps = history
      .getAllEntries()
      .map((entry, i) => ({ i, url: entry.url }))
      .filter((e) => e.i !== at && e.url === trip.url)
      .sort((a, b) => Math.abs(a.i - at) - Math.abs(b.i - at))
    if (steps[0]) return history.goToIndex(steps[0].i)
  }
  if (trip.by === 'page') {
    // From the page itself, so that it passes the guards of a page's own links (`browser.ts`).
    const code = `location.href = ${JSON.stringify(trip.url)}`
    void contents.executeJavaScriptInIsolatedWorld(POMADE_WORLD, [{ code }]).catch(() => undefined)
    return
  }
  if (isBrowsableUrl(trip.url)) void contents.loadURL(trip.url).catch(() => undefined) // reported to the page's tab
}

/** Whether the tab of the page `id` may close: the page is asked, and the Owner when it minds. A page
 *  that is waiting for an answer already, does not respond or was never used closes at once. */
export function mayClose(id: number): Promise<boolean> {
  const page = pages.get(id)
  if (!page || page.contents.isDestroyed()) return Promise.resolve(true)
  if (page.closing) return page.closing.answer
  if (questionsOf(id).some((o) => o.question.ask.kind !== 'permission')) return Promise.resolve(true)

  const { contents } = page
  let settle: (closes: boolean) => void = () => {}
  const answer = new Promise<boolean>((resolve) => {
    settle = resolve
  }).finally(() => {
    page.closing = null
  })
  const agrees = (): void => settle(true)
  let silent = setTimeout(agrees, CLOSE_ANSWER_MS)
  page.closing = {
    answer,
    agrees,
    minds: () => {
      clearTimeout(silent)
      void ask(page, siteOf(contents), { kind: 'leave', closing: true, form: false }).then((a) => settle(a?.ok ?? true))
    }
  }
  void contents
    .executeJavaScriptInIsolatedWorld(POMADE_WORLD, [{ code: 'navigator.userActivation.hasBeenActive' }])
    .then((used) => {
      if (!used) return agrees()
      clearTimeout(silent)
      silent = setTimeout(agrees, CLOSE_ANSWER_MS)
      return contents.loadURL(NOWHERE).catch(() => undefined) // stopped or refused by the page
    })
    .catch(agrees)
  return answer
}

// ─── Pages ────────────────────────────────────────────────────────────────────

/** Take the questions of `contents` from now on, a page in a tab or in the `window` of its own. */
export function watchQuestions(contents: WebContents, window: BaseWindow | null): void {
  const { id } = contents
  const page: AskingPage = {
    contents,
    window,
    messages: { site: '', shown: 0, stopped: false },
    trip: null,
    departing: false,
    leavesUntil: 0,
    closing: null
  }
  pages.set(id, page)
  mendPages(contents, (trip) => {
    // The page's own wish is reported once more when it starts.
    const again = trip.by === 'pomade' && page.trip?.by === 'page' && page.trip.url === trip.url
    if (again || trip.url === NOWHERE) return
    page.trip = trip
    if (trip.by !== 'pomade') return
    page.departing = true
    dropQuestions(id, stopsPage)
  })
  contents.on('did-stop-loading', () => {
    page.departing = false
  })

  // Events Electron leaves out of its types; its own listener opens a native alert.
  const internal = contents as unknown as NodeJS.EventEmitter
  internal.removeAllListeners('-run-dialog')
  internal.on('-run-dialog', (info: DialogInfo, callback: (ok: boolean, text: string) => void) => {
    void runDialog(page, info)
      .catch((): PageAnswer => ({ ok: false }))
      .then((answer) => callback(answer.ok, answer.text ?? ''))
  })
  internal.on('-cancel-dialogs', () => dropQuestions(id, stopsPage))

  contents.on('will-prevent-unload', (event) => {
    if (page.window || Date.now() < page.leavesUntil) return event.preventDefault()
    if (page.closing) return page.closing.minds()
    void askToLeave(page, page.trip)
  })
  contents.on('did-start-navigation', (event) => {
    if (event.url !== NOWHERE || !page.closing) return
    const { agrees } = page.closing
    // Not from inside the event: Chromium is in the middle of starting it.
    setImmediate(() => {
      if (!contents.isDestroyed()) contents.stop()
      agrees()
    })
  })
  contents.on('did-navigate', () => {
    page.departing = false
    page.leavesUntil = 0
    grants.leave(id)
    dropQuestions(id)
  })
  contents.on('render-process-gone', () => dropQuestions(id))
  contents.once('destroyed', () => {
    pages.delete(id)
    grants.leave(id)
    dropQuestions(id)
  })
}
