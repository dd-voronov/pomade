// Pomade — T-420: the one owner of every page the hosted apps' agents work on (docs/HOST-API.md §4
// `browsers`, docs/modules/browser/agent-pages.md). An app names a browser by its own key; the rules
// (`ported/`) know it as one task among all apps'. This file keeps, per key, what the app says about it
// (title, project, folders), what it was told last, the wakes it has not heard, and who watches; the rules
// keep the page itself, who holds it and what the agent reads.
//
// The rules and the engine load with the first browser (`loadRules`): facts, wakes and stopped pages are
// served without them. Nothing here knows Electron, IPC or the Host API's transport: `index.ts` gives it
// what it needs, `api.ts` serves the apps, `ipc.ts` Pomade's own view.
//
// Everything of one app is reached through that app's id, which its caller takes from the connection or
// the frame, never from a call's params: no path leads from one app to another's browser.

import { randomUUID } from 'node:crypto'

import {
  BROWSER_CHANGED_MS,
  BROWSER_GRACE_MS,
  BROWSER_STEP_MS,
  BROWSER_STOPPED_KEPT,
  browserSiteOf,
  type BrowserAnswer,
  type BrowserFact,
  type BrowserHandle,
  type BrowsersListResult,
  type BrowsersRequestParams,
  type BrowsersRequestResult,
  type BrowsersRunParams,
  type BrowserWake,
  type PlatformEvents
} from 'pomade-kit/protocol'

import type {
  AgentPage,
  AgentPageInput,
  AgentPageInputResult,
  AgentPageRef,
  AgentPageResult,
  AgentPageReturn,
  AgentPageSignInResult,
  AgentPageSize,
  AgentPageTakeResult,
  AgentPrivateSitesResult,
  AgentSignIn
} from '@shared/agent-pages'
import {
  answerOf,
  controlOf,
  handleOf,
  isUsers,
  openFact,
  pageFact,
  sameHandle,
  stoppedFact,
  viewFact,
  type OpenRulesFact,
  type PageFact,
  type RulesFact
} from './facts'
import type { HostBrowserFrame } from './ported/core/host'
import type { KeptPage, KeptPages } from './ported/core/browser/keptPages'
import type { PrivateSites } from './ported/core/browser/privateSites'
import type { TaskBrowsers, TaskBrowsersOptions } from './ported/core/browser/taskBrowsers'
import type { PagesStore } from './store'

type BrowserEvent = 'browsers.changed' | 'browsers.returned' | 'browsers.slotFree' | 'browsers.unanswered'

/** What the rules ask of the service (`rules.ts` adds the engine and the user's lists). */
export type RulesHooks = Pick<TaskBrowsersOptions, 'command' | 'evidenceDir' | 'nextGeneration' | 'onChange' | 'onReturned' | 'onUnanswered' | 'onSlotFree'> & {
  session: string
  workingCopy: (taskId: string) => string | undefined
  kept: KeptPages
}

export interface Rules {
  browsers: TaskBrowsers
  privateSites: Pick<PrivateSites, 'list' | 'add' | 'remove'>
}

export interface AgentPagesOptions {
  /** This run of Pomade: a browser's handle names it, so one of an earlier run is known as such. */
  session: string
  store: PagesStore
  loadRules: (hooks: RulesHooks) => Promise<Rules>
  /** The open workspace's folder, or null. */
  root: () => string | null
  /** The command an app's agents run (manifest `browsers`); null when the app may have no browsers now. */
  commandOf: (appId: string) => string | null
  publish: <E extends BrowserEvent>(appId: string, name: E, payload: PlatformEvents[E]) => void
  /** Pomade's view: `null` once the app closed the key. */
  onView: (ref: AgentPageRef, page: AgentPage | null) => void
  timer?: (ms: number, fn: () => void) => () => void
  now?: () => number
}

/** Pomade is quitting, or no workspace is open: no browser runs now. */
export class AgentPagesClosed extends Error {
  constructor() {
    super('Pomade is closing its pages')
  }
}

/** One call of an app's agent, checked. */
export interface AgentRun {
  appId: string
  value: BrowsersRunParams
  /** Why its fields do not go together (`checkBrowsersRun`). */
  invalid?: string
  /** The project's id, the Workspace project's when the call names none. */
  projectId: string
  /** Whether somebody still waits for the answer: a step whose turn comes after that is dropped. */
  alive: () => boolean
}

/** How long a page's dialog waits for a view that moves from one place of the window to another. */
const VIEW_MOVES_MS = 2_000

interface Page {
  readonly appId: string
  readonly key: string
  readonly task: string
  title: string
  projectId: string
  saveTo: string
  uploadFrom?: string
  /** Its stopped page, as the store has it. */
  kept?: KeptPage
  /** The last fact while it was open, for what a stop ended. */
  open?: OpenRulesFact
  /** What the app sees of the page while the user has it: as it was when they took it. */
  standing?: PageFact
  /** The app's agent is on a turn. */
  working: boolean
  /** The app's backend stayed away while the user had the page: it stops when they give it back. */
  stopOnReturn: boolean
  /** The app itself stops it now: nobody is told that control does not come back. */
  stoppedByApp: boolean
  /** The outage the agent was woken for. */
  outage?: string
  /** Steps that have not answered. */
  steps: number
  closed: boolean
  told: string | null
  toldAt: number
  cancelTell?: () => void
}

interface App {
  pages: Map<string, Page>
  wakes: BrowserWake[]
  cancelGrace?: () => void
}

interface Watcher {
  sink: (frame: HostBrowserFrame) => void
  size: AgentPageSize | null
  off?: () => void
}

export interface AgentPageWatch {
  /** The room an enlarged view gives the page; null gives it its own size back. */
  size: (size: AgentPageSize | null) => void
  stop: () => void
}

const defaultTimer = (ms: number, fn: () => void): (() => void) => {
  const t = setTimeout(fn, ms)
  t.unref?.()
  return () => clearTimeout(t)
}

/** The app of a task's name (`taskOf`). */
const appOfTask = (task: string): string => (JSON.parse(task) as string[])[0]

const NOT_RUNNING = 'This page is not open any more.'
const NO_APP = 'The app this page belongs to is not here any more.'

export class AgentPages {
  private root: string | null = null
  private apps = new Map<string, App>()
  /** Every page of the open workspace by the rules' name for it. */
  private readonly tasks = new Map<string, Page>()
  private readonly watchers = new Map<string, Set<Watcher>>()
  private rules: Rules | null = null
  private loading: Promise<Rules> | null = null
  private closing = false
  /** The number of the last browser this run opened. */
  private generation = 0
  private readonly timer: NonNullable<AgentPagesOptions['timer']>
  private readonly now: () => number

  constructor(private readonly options: AgentPagesOptions) {
    this.timer = options.timer ?? defaultTimer
    this.now = options.now ?? Date.now
  }

  // ── The workspace and its pages ─────────────────────────────────────────────

  /** The apps of the open workspace, with what the store kept of them. */
  private workspace(): Map<string, App> {
    const root = this.options.root()
    if (root === this.root) return this.apps
    this.closeWorkspace()
    this.root = root
    if (root === null) return this.apps
    for (const [appId, stored] of this.options.store.read(root)) {
      const app = this.appOf(appId)
      app.wakes = stored.wakes
      for (const { key, title, projectId, saveTo, uploadFrom, kept } of stored.pages) {
        const page = this.newPage(appId, key, { title, projectId, saveTo, ...(uploadFrom !== undefined ? { uploadFrom } : {}) })
        page.kept = kept
        page.told = JSON.stringify(this.factOf(page))
        app.pages.set(key, page)
      }
    }
    return this.apps
  }

  private appOf(appId: string): App {
    let app = this.apps.get(appId)
    if (!app) this.apps.set(appId, (app = { pages: new Map(), wakes: [] }))
    return app
  }

  private taskOf(appId: string, key: string): string {
    return JSON.stringify([appId, key, this.root])
  }

  private newPage(appId: string, key: string, place: Pick<Page, 'title' | 'projectId' | 'saveTo' | 'uploadFrom'>): Page {
    const task = this.taskOf(appId, key)
    const page: Page = {
      appId,
      key,
      task,
      ...place,
      working: false,
      stopOnReturn: false,
      stoppedByApp: false,
      steps: 0,
      closed: false,
      told: null,
      toldAt: Number.NEGATIVE_INFINITY
    }
    this.tasks.set(task, page)
    return page
  }

  private find({ appId, key }: AgentPageRef): Page | undefined {
    return this.workspace().get(appId)?.pages.get(key)
  }

  private requireOpen(): void {
    if (this.closing || this.options.root() === null) throw new AgentPagesClosed()
  }

  /** The rules, loaded with the engine on first use. */
  private loadRules(): Promise<Rules> {
    if (this.rules) return Promise.resolve(this.rules)
    this.loading ??= this.options.loadRules(this.hooks()).then(
      (rules) => {
        this.rules = rules
        if (this.closing) rules.browsers.closeAll()
        for (const [task, watchers] of this.watchers) for (const w of watchers) this.attach(task, w)
        return rules
      },
      (err: unknown) => {
        this.loading = null
        throw err
      }
    )
    return this.loading
  }

  private hooks(): RulesHooks {
    const page = (task: string): Page | undefined => this.tasks.get(task)
    return {
      session: this.options.session,
      command: (task) => this.commandOf(appOfTask(task)),
      nextGeneration: () => (this.generation += 1),
      evidenceDir: (task) => page(task)?.saveTo ?? '',
      workingCopy: (task) => page(task)?.uploadFrom,
      kept: {
        read: (task) => page(task)?.kept,
        write: (task, kept) => this.keep(page(task), kept),
        remove: (task) => this.keep(page(task), undefined)
      },
      onChange: (task) => this.moved(page(task)),
      onReturned: (task, { site, after, saved, kept }) => {
        const p = page(task)
        const fact = p && this.rulesFact(p)
        if (!p || !fact) return
        this.wake(p, {
          event: 'returned',
          ...this.wakeBase(p),
          handle: handleOf(fact),
          site,
          ...(after !== undefined ? { after } : {}),
          ...(saved ? { saved } : {}),
          ...(kept !== undefined ? { kept } : {})
        })
        // The rules' own step ends first.
        if (p.stopOnReturn) queueMicrotask(() => p.stopOnReturn && this.stopPage(p))
      },
      onUnanswered: (task, { site, url, once }) => {
        const p = page(task)
        const fact = p && this.rulesFact(p)
        if (!p || !fact || p.outage === once || isUsers(controlOf(fact))) return
        p.outage = once
        this.wake(p, { event: 'unanswered', ...this.wakeBase(p), handle: handleOf(fact), site, url })
      },
      onSlotFree: (task) => {
        const p = page(task)
        if (!p || this.rulesFact(p)?.state === 'open') return
        this.dropWakes(p.appId, (w) => w.event === 'slotFree' && w.key === p.key)
        this.wake(p, { event: 'slotFree', ...this.wakeBase(p) })
      }
    }
  }

  private commandOf(appId: string): string {
    return this.options.commandOf(appId) ?? 'browser'
  }

  // ── What the app and the view read ──────────────────────────────────────────

  private rulesFact(page: Page): RulesFact | undefined {
    return (this.closing ? undefined : this.rules?.browsers.fact(page.task)) ?? page.kept?.fact
  }

  private factOf(page: Page): BrowserFact | null {
    const fact = this.rulesFact(page)
    if (!fact) return null
    if (fact.state === 'stopped') return stoppedFact(page.key, fact)
    const standing = isUsers(controlOf(fact)) ? (page.standing ??= pageFact(page.key, fact)) : pageFact(page.key, fact)
    return openFact(standing, fact, this.watched(page.task))
  }

  private viewOf(page: Page): AgentPage | null {
    const fact = this.rulesFact(page)
    const browser = fact ? viewFact(fact) : null
    if (!browser) return null
    const { appId, key, title, projectId, working } = page
    return { appId, key, title, projectId, working: working && browser.state === 'open', browser }
  }

  private watched(task: string): boolean {
    return (this.watchers.get(task)?.size ?? 0) > 0
  }

  // ── What the app hears ──────────────────────────────────────────────────────

  /** The rules changed a page. */
  private moved(page: Page | undefined): void {
    if (!page || page.closed || this.closing) return
    const fact = this.rulesFact(page)
    const before = page.open
    if (fact?.state === 'open') {
      if (!isUsers(controlOf(fact))) delete page.standing
      page.open = fact
      if (!fact.unanswered) this.dropWakes(page.appId, (w) => w.event === 'unanswered' && w.key === page.key && w.site === fact.site)
      this.dropWakes(page.appId, (w) => w.event === 'slotFree' && w.key === page.key)
    }
    this.changed(page)
    this.viewChanged(page)
    if (fact?.state !== 'stopped') return
    delete page.open
    delete page.standing
    page.stopOnReturn = false
    this.dropWakes(page.appId, (w) => w.event === 'unanswered' && w.key === page.key)
    const stopped = stoppedFact(page.key, fact)
    if (!before || !stopped) return
    this.flush(page)
    const cancels = stopped.stopped === 'user' || stopped.stopped === 'gone' || (stopped.stopped === 'app' && !page.stoppedByApp)
    if (cancels && controlOf(before) !== undefined) {
      this.wake(page, {
        event: 'returned',
        ...this.wakeBase(page),
        handle: stopped.handle,
        site: stopped.site,
        ...(before.request ? { after: before.request.after } : {}),
        cancelled: true
      })
    }
    this.forgetOldest(page.appId)
  }

  /** The app hears the page's fact now, or once its last one is `BROWSER_CHANGED_MS` ago. */
  private changed(page: Page): void {
    if (page.closed || this.closing || page.cancelTell) return
    const wait = page.toldAt + BROWSER_CHANGED_MS - this.now()
    if (wait <= 0) this.tell(page)
    else page.cancelTell = this.timer(wait, () => this.tell(page))
  }

  private flush(page: Page): void {
    if (page.cancelTell) this.tell(page)
  }

  private tell(page: Page): void {
    page.cancelTell?.()
    delete page.cancelTell
    if (page.closed || this.closing) return
    const browser = this.factOf(page)
    const text = browser && JSON.stringify(browser)
    if (!browser || text === page.told) return
    page.told = text
    page.toldAt = this.now()
    this.options.publish(page.appId, 'browsers.changed', { key: page.key, browser })
  }

  private viewChanged(page: Page): void {
    if (!page.closed && !this.closing) this.options.onView({ appId: page.appId, key: page.key }, this.viewOf(page))
  }

  private wakeBase(page: Page): { id: string; key: string } {
    return { id: randomUUID(), key: page.key }
  }

  private wake(page: Page, wake: BrowserWake): void {
    if (page.closed || this.closing) return
    this.flush(page)
    this.appOf(page.appId).wakes.push(wake)
    if (wake.event === 'returned') this.save(page.appId)
    const { appId } = page
    switch (wake.event) {
      case 'returned': {
        const { event: _event, ...payload } = wake
        return this.options.publish(appId, 'browsers.returned', payload)
      }
      case 'slotFree': {
        const { event: _event, ...payload } = wake
        return this.options.publish(appId, 'browsers.slotFree', payload)
      }
      case 'unanswered': {
        const { event: _event, ...payload } = wake
        return this.options.publish(appId, 'browsers.unanswered', payload)
      }
    }
  }

  private dropWakes(appId: string, which: (wake: BrowserWake) => boolean): void {
    const app = this.apps.get(appId)
    if (!app) return
    const dropped = app.wakes.filter(which)
    if (dropped.length === 0) return
    app.wakes = app.wakes.filter((w) => !which(w))
    // Only these are on disk.
    if (dropped.some((w) => w.event === 'returned')) this.save(appId)
  }

  // ── What outlives this run ──────────────────────────────────────────────────

  private keep(page: Page | undefined, kept: KeptPage | undefined): void {
    if (!page || page.closed || page.kept === kept) return
    if (kept) page.kept = kept
    else delete page.kept
    this.save(page.appId)
  }

  private save(appId: string): void {
    if (this.root === null) return
    const { pages, wakes } = this.appOf(appId)
    this.options.store.write(this.root, appId, {
      pages: [...pages.values()].flatMap(({ key, title, projectId, saveTo, uploadFrom, kept }) =>
        kept ? [{ key, title, projectId, saveTo, ...(uploadFrom !== undefined ? { uploadFrom } : {}), kept }] : []
      ),
      wakes: wakes.filter((w) => w.event === 'returned')
    })
  }

  private forgetOldest(appId: string): void {
    const stopped = [...this.appOf(appId).pages.values()]
      .map((page) => ({ page, fact: this.rulesFact(page) }))
      .flatMap(({ page, fact }) => (fact?.state === 'stopped' ? [{ page, at: fact.at }] : []))
      .sort((a, b) => a.at - b.at)
    for (const { page } of stopped.slice(0, Math.max(0, stopped.length - BROWSER_STOPPED_KEPT))) this.closePage(page)
  }

  // ── The app's calls ─────────────────────────────────────────────────────────

  /** One operation of an agent. */
  async run({ appId, value, invalid, projectId, alive }: AgentRun): Promise<BrowserAnswer> {
    this.requireOpen()
    const { key, op, input } = value
    const { pages } = this.workspaceApp(appId)
    let page = pages.get(key)
    if (!page) pages.set(key, (page = this.newPage(appId, key, { title: value.title, projectId, saveTo: value.saveTo })))
    const own = page
    own.steps += 1
    own.title = value.title
    own.projectId = projectId
    try {
      const { browsers } = await this.loadRules()
      this.requireOpen()
      if (own.closed) return { text: 'This task was closed, so nothing was done.', refused: 'refused', reason: 'busy' }
      own.working = true
      this.viewChanged(own)
      const command = this.commandOf(appId)
      const held = browsers.heldAnswer(own.task, { waiting: !(op === 'close' && input.page === undefined) })
      if (held) return answerOf(held, command)
      if (invalid !== undefined) return { text: invalid, refused: 'invalid' }
      /** The wakes for a free place that this step's own refusal replaces. */
      let earlier: string[] = []
      const agent = browsers.forTask(own.task, () => {
        if (!alive() || own.closed) return false
        own.saveTo = value.saveTo
        if (value.uploadFrom !== undefined) own.uploadFrom = value.uploadFrom
        else delete own.uploadFrom
        earlier = this.appOf(appId).wakes.flatMap((w) => (w.event === 'slotFree' && w.key === key ? [w.id] : []))
        return true
      })
      const answer = await this.perform(agent, value)
      if (answer.reason === 'full') this.dropWakes(appId, (w) => earlier.includes(w.id))
      return answerOf(answer, command)
    } finally {
      own.steps -= 1
      this.flush(own)
      this.dropUnused(own)
    }
  }

  private perform(agent: ReturnType<TaskBrowsers['forTask']>, { op, input }: BrowsersRunParams): ReturnType<typeof agent.pages> {
    switch (op) {
      case 'navigate':
        return agent.navigate(input)
      case 'inspect':
        return agent.inspect(input)
      case 'act':
        return agent.act(input)
      case 'capture':
        return agent.capture(input)
      case 'close':
        return agent.close(input)
      case 'pages':
        return agent.pages()
    }
  }

  private workspaceApp(appId: string): App {
    this.workspace()
    return this.appOf(appId)
  }

  /** A key that never got a browser is no page: nothing of it stays but a wait for a free place. */
  private dropUnused(page: Page): void {
    if (page.closed || page.steps > 0 || this.rulesFact(page) || this.rules?.browsers.waits(page.task)) return
    const app = this.appOf(page.appId)
    if (app.pages.get(page.key) !== page || app.wakes.some((w) => w.key === page.key)) return
    this.discard(page)
  }

  private discard(page: Page): void {
    page.closed = true
    page.cancelTell?.()
    delete page.cancelTell
    this.appOf(page.appId).pages.delete(page.key)
    if (this.tasks.get(page.task) === page) this.tasks.delete(page.task)
  }

  /** The agent asks the user for help: its browser is paused before this answers. */
  async request(appId: string, params: BrowsersRequestParams): Promise<BrowsersRequestResult> {
    this.requireOpen()
    const { key, site, reason, after, signIn, signInFailed } = params
    this.workspace()
    const { browsers } = await this.loadRules()
    this.requireOpen()
    const page = this.find({ appId, key })
    const task = page?.task ?? this.taskOf(appId, key)
    const held = isUsers(controlOf(browsers.fact(task)))
    // The rules compare the site as the page's address has it.
    const asked = await browsers.requestHelp(task, { site: browserSiteOf(site) ?? site, reason, after, ...(signIn ? { signIn } : {}) })
    if (!asked.ok) {
      if (page) this.flush(page)
      return { paused: false, reason: held ? 'held' : browsers.isOpen(task) ? 'site' : 'no-browser', text: asked.text }
    }
    const marked = signInFailed ? browsers.markSavedSignInFailed(task, browserSiteOf(site) ?? site) : undefined
    if (page) {
      if (marked) this.moved(page)
      this.flush(page)
    }
    return { paused: true, handle: asked.handle, ...(marked !== undefined ? { marked } : {}) }
  }

  turn(appId: string, key: string, running: boolean): void {
    const page = this.find({ appId, key })
    if (!page || page.working === running) return
    page.working = running
    this.viewChanged(page)
  }

  stop(appId: string, key: string): void {
    const page = this.find({ appId, key })
    if (!page) return
    page.stoppedByApp = true
    this.stopPage(page)
    page.stoppedByApp = false
    this.flush(page)
  }

  close(appId: string, key: string): void {
    const page = this.find({ appId, key })
    if (page) this.closePage(page)
  }

  private closePage(page: Page): void {
    const known = this.rulesFact(page) !== undefined
    const { appId, key, task } = page
    this.dropWakes(appId, (w) => w.key === key)
    this.discard(page)
    if (known && !this.closing) {
      this.options.publish(appId, 'browsers.changed', { key, browser: null })
      this.options.onView({ appId, key }, null)
    }
    this.save(appId)
    this.rules?.browsers.closeTask(task)
  }

  heard(appId: string, ids: readonly string[]): void {
    this.workspace()
    const named = new Set(ids)
    this.dropWakes(appId, (w) => named.has(w.id))
  }

  list(appId: string): BrowsersListResult {
    const app = this.workspace().get(appId)
    if (!app) return { browsers: [], wakes: [] }
    const browsers = [...app.pages.values()].flatMap((page) => this.factOf(page) ?? [])
    return { browsers, wakes: structuredClone(app.wakes) }
  }

  get(appId: string, key: string): BrowserFact | null {
    const page = this.find({ appId, key })
    return page ? this.factOf(page) : null
  }

  // ── The app comes and goes ──────────────────────────────────────────────────

  /** The app's backend has a connection, or lost its last one. */
  backend(appId: string, connected: boolean): void {
    const app = this.workspace().get(appId)
    if (!app) return
    app.cancelGrace?.()
    delete app.cancelGrace
    if (connected) {
      for (const page of app.pages.values()) page.stopOnReturn = false
      return
    }
    for (const page of app.pages.values()) {
      this.rules?.browsers.dropWaiting(page.task)
      if (page.working) {
        page.working = false
        this.viewChanged(page)
      }
    }
    app.cancelGrace = this.timer(BROWSER_GRACE_MS, () => {
      delete app.cancelGrace
      for (const page of [...app.pages.values()]) {
        if (isUsers(controlOf(this.rulesFact(page)))) page.stopOnReturn = true
        else this.stopPage(page)
      }
    })
  }

  private stopPage(page: Page): void {
    page.stopOnReturn = false
    this.rules?.browsers.stopByApp(page.task)
  }

  /** The hosted apps changed: one that may have no browsers any more loses them at once. */
  appsChanged(mayHaveNone: (appId: string) => boolean): void {
    for (const [appId, app] of [...this.apps]) if (mayHaveNone(appId)) this.stopApp(app)
  }

  private stopApp(app: App): void {
    app.cancelGrace?.()
    delete app.cancelGrace
    for (const page of [...app.pages.values()]) {
      this.stopPage(page)
      this.flush(page)
    }
  }

  /** The user removed the app: nothing of it stays, in no workspace. */
  removeApp(appId: string): void {
    const app = this.apps.get(appId)
    if (app) {
      this.stopApp(app)
      for (const page of [...app.pages.values()]) this.closePage(page)
      this.apps.delete(appId)
    }
    this.options.store.removeApp(appId)
  }

  /** Another workspace opens: every browser of this one stops. */
  closeWorkspace(): void {
    for (const app of this.apps.values()) this.stopApp(app)
    for (const page of this.tasks.values()) {
      page.cancelTell?.()
      page.closed = true
    }
    this.tasks.clear()
    this.apps = new Map()
    this.root = null
  }

  /** Pomade quits: every browser goes now, its page kept, and none opens again. Nothing is told. */
  closeAll(): void {
    if (this.closing) return
    this.closing = true
    for (const app of this.apps.values()) app.cancelGrace?.()
    for (const page of this.tasks.values()) page.cancelTell?.()
    this.rules?.browsers.closeAll()
  }

  // ── Pomade's own view (`ipc.ts`) ────────────────────────────────────────────

  /** One key's browser, or null while it has none. */
  page(ref: AgentPageRef): AgentPage | null {
    const page = this.find(ref)
    return page ? this.viewOf(page) : null
  }

  /** A view shows the page of a key, open or not: `sink` gets its pictures until `stop`. */
  watch({ appId, key }: AgentPageRef, sink: Watcher['sink']): AgentPageWatch {
    this.workspace()
    const task = this.taskOf(appId, key)
    const watcher: Watcher = { sink, size: null }
    const watchers = this.watchers.get(task) ?? new Set()
    this.watchers.set(task, watchers.add(watcher))
    this.attach(task, watcher)
    this.watchedChanged(task)
    return {
      size: (size) => {
        watcher.size = size
        this.rules?.browsers.sizeView(task, watcher.sink, size)
      },
      stop: () => {
        if (!watchers.delete(watcher)) return
        watcher.off?.()
        if (watchers.size > 0) return
        this.watchers.delete(task)
        this.watchedChanged(task)
        this.timer(VIEW_MOVES_MS, () => {
          if (!this.watched(task)) this.rules?.browsers.captainShows(task, false)
        })
      }
    }
  }

  private attach(task: string, watcher: Watcher): void {
    if (!this.rules || this.closing || watcher.off) return
    // Each view is its own sink to the rules, also when two views share a function.
    const sink = watcher.sink
    watcher.sink = (frame) => sink(frame)
    watcher.off = this.rules.browsers.watch(task, watcher.sink)
    if (watcher.size) this.rules.browsers.sizeView(task, watcher.sink, watcher.size)
  }

  private watchedChanged(task: string): void {
    const page = this.tasks.get(task)
    if (page) this.changed(page)
  }

  /** Why the browser of `handle` is not the key's open one, or null when it is. */
  private gone(ref: AgentPageRef, handle: BrowserHandle): 'stopped' | 'quit' | null {
    if (handle.session !== this.options.session) return 'quit'
    const page = this.find(ref)
    const fact = page && this.rulesFact(page)
    return fact?.state === 'open' && sameHandle(handleOf(fact), handle) ? null : 'stopped'
  }

  /** The open browser of `handle` and the rules, or null. */
  private held(ref: AgentPageRef, handle: BrowserHandle): { page: Page; browsers: TaskBrowsers } | null {
    const page = this.find(ref)
    return page && this.rules && this.gone(ref, handle) === null ? { page, browsers: this.rules.browsers } : null
  }

  /** The user takes control of exactly the browser of `handle`; answers once they have it. */
  async take(ref: AgentPageRef, handle: BrowserHandle): Promise<AgentPageTakeResult> {
    const no = (reason: 'stopped' | 'quit'): AgentPageTakeResult => ({
      taken: false,
      reason,
      text: reason === 'quit' ? 'That page ended when Pomade quit.' : NOT_RUNNING
    })
    const gone = this.gone(ref, handle)
    if (gone) return no(gone)
    const { page, browsers } = this.held(ref, handle)!
    // The view shows a page's dialogs: without this they are cancelled at once.
    browsers.captainShows(page.task, true)
    let cancel: () => void = () => undefined
    const late = new Promise<void>((resolve) => {
      cancel = this.timer(BROWSER_STEP_MS, resolve)
    })
    await Promise.race([browsers.takeControl(page.task, handle), late])
    cancel()
    this.flush(page)
    return this.gone(ref, handle) === null && isUsers(controlOf(this.rulesFact(page))) ? { taken: true } : no(this.gone(ref, handle) ?? 'stopped')
  }

  /** The user's own input. The caller has checked its shape. */
  async input(ref: AgentPageRef, input: AgentPageInput): Promise<AgentPageInputResult> {
    const page = this.find(ref)
    if (!page || !this.rules) return { ok: false, text: NOT_RUNNING }
    this.rules.browsers.captainShows(page.task, true)
    return this.rules.browsers.captainInput(page.task, input)
  }

  /** The user gives the page back to the agent, which is woken. */
  async giveBack(ref: AgentPageRef, handle: BrowserHandle, options: AgentPageReturn): Promise<AgentPageResult> {
    const held = this.held(ref, handle)
    return held ? held.browsers.returnControl(held.page.task, handle, options) : { ok: false, text: NOT_RUNNING }
  }

  /** The user's answer to what a site asks for. */
  async answerAsk(ref: AgentPageRef, handle: BrowserHandle, id: number, allow: boolean): Promise<AgentPageResult> {
    const held = this.held(ref, handle)
    return held ? held.browsers.answerAsk(held.page.task, handle, id, allow ? 'allow' : 'not-now') : { ok: false, text: NOT_RUNNING }
  }

  /** The user stops the page. */
  stopByUser(ref: AgentPageRef, handle: BrowserHandle): AgentPageResult {
    const held = this.held(ref, handle)
    return held ? held.browsers.stopByCaptain(held.page.task) : { ok: false, text: NOT_RUNNING }
  }

  /** The user opens a stopped page again, at the address it had. */
  async reopen(ref: AgentPageRef): Promise<AgentPageResult> {
    const page = this.find(ref)
    if (!page || this.closing) return { ok: false, text: NOT_RUNNING }
    if (this.options.commandOf(ref.appId) === null) return { ok: false, text: NO_APP }
    const { browsers } = await this.loadRules()
    return page.closed || this.closing ? { ok: false, text: NOT_RUNNING } : browsers.reopen(page.task)
  }

  /** The user lets the waiting browser of `handle` use the sign-in kept for `site`. */
  async useSignIn(ref: AgentPageRef, handle: BrowserHandle, site: string): Promise<AgentPageSignInResult> {
    const check = (): AgentPageSignInResult | null => {
      const gone = this.gone(ref, handle)
      if (gone) return { used: false, reason: gone, text: gone === 'quit' ? 'That page ended when Pomade quit.' : NOT_RUNNING }
      const fact = this.rulesFact(this.find(ref)!) as OpenRulesFact
      if (fact.control !== 'waiting') return { used: false, reason: 'not-waiting', text: 'The agent does not wait for you on this page now.' }
      return fact.offer?.site === site ? null : { used: false, reason: 'no-sign-in', text: `There is no sign-in kept for ${site} to use on this page.` }
    }
    const refused = check()
    if (refused) return refused
    const { page, browsers } = this.held(ref, handle)!
    const used = await browsers.grantSavedSignIn(page.task, handle, site)
    this.flush(page)
    return used.ok ? { used: true } : (check() ?? { used: false, reason: 'failed', text: used.text })
  }

  // ── The user's lists ────────────────────────────────────────────────────────

  async signIns(): Promise<AgentSignIn[]> {
    const { browsers } = await this.loadRules()
    return browsers
      .savedSignIns()
      .flatMap(({ id, site, savedAt, automatic }) =>
        id === undefined ? [] : [{ id, site, savedAt: new Date(savedAt).toISOString(), automatic: automatic === true }]
      )
  }

  async setSignInRule(site: string, id: string, automatic: boolean): Promise<AgentPageResult> {
    return (await this.loadRules()).browsers.allowAutomaticSignIn(site, id, automatic)
  }

  /** The kept profile signs the site out, also for the browsers that use it now. */
  async removeSignIn(site: string): Promise<AgentPageResult> {
    return (await this.loadRules()).browsers.removeSavedSignIn(site)
  }

  async removeAllSignIns(): Promise<AgentPageResult> {
    return (await this.loadRules()).browsers.removeAllSavedSignIns()
  }

  /** The rules clear what the user did not keep as they load. */
  async signOutUnkept(): Promise<void> {
    if (!this.closing) await this.loadRules()
  }

  async privateSites(): Promise<string[]> {
    return (await this.loadRules()).privateSites.list()
  }

  async addPrivateSite(site: string): Promise<AgentPrivateSitesResult> {
    return (await this.loadRules()).privateSites.add(site)
  }

  async removePrivateSite(site: string): Promise<AgentPrivateSitesResult> {
    return (await this.loadRules()).privateSites.remove(site)
  }
}
