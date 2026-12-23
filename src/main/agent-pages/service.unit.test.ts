// Pomade — T-420: the service that owns the agents' pages, over the rules with the stand-in engine
// (ported/tests/helpers): what an app is answered and told, in which order, and what it keeps.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  BROWSER_CHANGED_MS,
  BROWSER_GRACE_MS,
  BROWSER_QUEUE_MS,
  BROWSER_STEP_MS,
  BROWSER_STOPPED_KEPT,
  BROWSER_TEXT_MAX,
  checkBrowsersRun,
  isBrowserUpload,
  type BrowserAnswer,
  type BrowserFact,
  type BrowserOp
} from 'pomade-kit/protocol'
import { describe, expect, it } from 'vitest'

import type { AgentPage, AgentPageRef } from '@shared/agent-pages'
import { boundText } from './facts'
import type { HostBrowserFrame, HostLoadOutcome } from './ported/core/host'
import { WebSignIns } from './ported/core/browser/webSignIns'
import { deferred } from './ported/tests/helpers/deferred'
import { scratchDir } from './ported/tests/helpers/scratchDirs'
import { flush, harness, type FakePage } from './ported/tests/helpers/taskBrowserStandIn'
import { AgentPages, AgentPagesClosed } from './service'
import { signOutsStore } from './sign-outs'
import { pagesStore } from './store'

const APP = 'shop-app'
const OTHER = 'other-app'
const LOCAL = 'http://localhost:5173/'
const SITE = 'localhost:5173'

/** The service's clock: `pass` runs what is due, in order. */
function clock() {
  let at = 1_000_000
  let due: { at: number; fn: () => void }[] = []
  return {
    now: () => at,
    timer: (ms: number, fn: () => void) => {
      const entry = { at: at + ms, fn }
      due.push(entry)
      return () => {
        due = due.filter((e) => e !== entry)
      }
    },
    pass: (ms: number) => {
      const end = at + ms
      for (;;) {
        const next = due.filter((e) => e.at <= end).sort((a, b) => a.at - b.at)[0]
        if (!next) break
        due = due.filter((e) => e !== next)
        at = next.at
        next.fn()
      }
      at = end
    }
  }
}

type Told = { app: string; name: string; payload: Record<string, unknown> }

/** One run of Pomade; `userData` carries what it keeps to the next. */
function start(options: Parameters<typeof harness>[0] & { userData?: string; session?: string; root?: string; apps?: Record<string, string> } = {}) {
  const userData = options.userData ?? scratchDir('agent-pages-data-')
  const session = options.session ?? 'run-1'
  const apps = options.apps ?? { [APP]: 'shop-browser', [OTHER]: 'other-browser' }
  const place = { root: options.root ?? '/work/one' }
  const time = clock()
  const told: Told[] = []
  const views: { ref: AgentPageRef; page: AgentPage | null }[] = []
  const rules: { h?: ReturnType<typeof harness>; loads: number } = { loads: 0 }
  const sites: string[] = []
  const service = new AgentPages({
    session,
    store: pagesStore(userData),
    loadRules: async (hooks) => {
      rules.loads += 1
      const h = harness({ ...options, rules: { ...options.rules, ...hooks } })
      rules.h = h
      return {
        browsers: h.browsers,
        privateSites: {
          list: () => sites,
          add: (site: string) => ({ ok: true, sites: [...sites, site] }),
          remove: () => ({ ok: true, sites: [] })
        }
      }
    },
    root: () => place.root,
    commandOf: (app) => apps[app] ?? null,
    publish: (app, name, payload) => told.push({ app, name: name.slice('browsers.'.length), payload: structuredClone(payload) as unknown as Record<string, unknown> }),
    onView: (ref, page) => views.push({ ref, page }),
    timer: time.timer,
    now: time.now
  })
  const alive = { now: true }
  const run = (key: string, op: BrowserOp, input: object = {}, more: { app?: string; title?: string; saveTo?: string; uploadFrom?: string } = {}): Promise<BrowserAnswer> => {
    const { app = APP, ...rest } = more
    const checked = checkBrowsersRun({ key, op, input, title: 'Seeds in the cart', saveTo: '/work/one/Apps/shop-app/t', ...rest })
    if (!checked.ok) throw new Error(checked.message)
    return service.run({ appId: app, value: checked.value, ...(checked.invalid !== undefined ? { invalid: checked.invalid } : {}), projectId: 'p1', alive: () => alive.now })
  }
  const page = (at = 0): FakePage => rules.h!.pages[at] as FakePage
  const fact = (key: string, app = APP): BrowserFact => {
    const found = service.get(app, key)
    if (!found) throw new Error(`no browser for ${key}`)
    return found
  }
  const ref = (key: string): AgentPageRef => ({ appId: APP, key })
  const ask = (key: string, more: object = {}) => service.request(APP, { key, site: SITE, reason: 'A code is needed', after: 'Then I go on', ...more })
  return { service, run, page, fact, ref, ask, told, views, time, rules, userData, place, alive }
}

const names = (told: Told[]): string[] => told.map((t) => t.name)
const wakesOf = (s: ReturnType<typeof start>, app = APP) => s.service.list(app).wakes

describe('what a step answers', () => {
  it('opens, names the manifest’s command and tells the fact before it answers', async () => {
    const s = start()
    expect(s.rules.loads).toBe(0)
    expect(s.service.list(APP)).toEqual({ browsers: [], wakes: [] })
    expect(s.rules.loads).toBe(0)
    const answer = await s.run('t1', 'navigate', { url: LOCAL })
    expect(answer.refused).toBeUndefined()
    expect(answer).not.toHaveProperty('image')
    expect(s.told.at(-1)).toEqual({ app: APP, name: 'changed', payload: { key: 't1', browser: s.fact('t1') } })
    expect(s.fact('t1')).toEqual({
      state: 'open',
      key: 't1',
      handle: { session: 'run-1', generation: 1 },
      site: SITE,
      url: LOCAL,
      title: 'Sign up',
      did: expect.any(String),
      watched: false
    })
    expect((await s.run('t2', 'inspect')).text).toContain('`shop-browser open <url>`')
    expect((await s.run('t2', 'inspect', {}, { app: OTHER })).text).toContain('`other-browser open <url>`')
  })

  it('answers every refusal by its reason', async () => {
    const s = start({ max: 1 })
    expect(await s.run('t1', 'inspect')).toMatchObject({ refused: 'refused', reason: 'no-browser' })
    expect((await s.run('t1', 'close')).refused).toBeUndefined()
    expect(await s.run('t1', 'navigate', { url: 'http://192.168.0.7/' })).toMatchObject({ reason: 'address' })
    expect(s.service.get(APP, 't1')).toBeNull()
    await s.run('t1', 'navigate', { url: LOCAL })
    expect(await s.run('t1', 'act', { action: 'click', ref: 'g9:e9' })).toMatchObject({ reason: 'stale-ref' })
    expect(await s.run('t1', 'navigate', { page: 2 })).toMatchObject({ reason: 'other' })
    expect(await s.run('t2', 'navigate', { url: LOCAL })).toMatchObject({ reason: 'full' })

    const never = deferred<HostLoadOutcome>()
    s.page().pendingLoad = never.promise
    const running = s.run('t1', 'navigate', { url: `${LOCAL}slow` })
    const waiting = s.run('t1', 'inspect')
    await flush()
    s.rules.h!.fire(BROWSER_QUEUE_MS)
    expect(await waiting).toMatchObject({ reason: 'busy' })
    s.rules.h!.fire(BROWSER_STEP_MS)
    expect(await running).toMatchObject({ reason: 'timeout' })
  })

  it('says invalid in words, but held first', async () => {
    const s = start()
    const wrong = { url: LOCAL, go: 'back' }
    expect(await s.run('t1', 'navigate', wrong)).toMatchObject({ refused: 'invalid' })
    await s.run('t1', 'navigate', { url: LOCAL })
    expect(await s.run('t1', 'navigate', { ...wrong, start: 'npm run dev' })).toMatchObject({ refused: 'invalid' })
    const asked = await s.ask('t1')
    expect(asked).toMatchObject({ paused: true })
    expect(await s.run('t1', 'navigate', wrong)).toMatchObject({ reason: 'held', held: 'waiting' })
    await s.service.take(s.ref('t1'), s.fact('t1').handle)
    for (const [op, input] of [['navigate', wrong], ['close', {}], ['close', { withdraw: true }], ['pages', {}]] as const) {
      expect(await s.run('t1', op, input)).toMatchObject({ reason: 'held', held: 'user' })
    }
  })

  it('takes back a request, and stops while one waits', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    await s.ask('t1')
    expect((await s.run('t1', 'close', { withdraw: true })).refused).toBeUndefined()
    expect(s.fact('t1')).not.toHaveProperty('control')
    await s.ask('t1')
    expect((await s.run('t1', 'close')).refused).toBeUndefined()
    expect(s.fact('t1')).toMatchObject({ state: 'stopped', stopped: 'agent' })
    expect(wakesOf(s)).toEqual([])
  })

  it('answers waiting steps as busy when the app stops or closes the key, and opens no page for a closed one', async () => {
    for (const end of ['stop', 'close'] as const) {
      const s = start()
      await s.run('t1', 'navigate', { url: LOCAL })
      s.page().pendingLoad = deferred<HostLoadOutcome>().promise
      void s.run('t1', 'navigate', { url: `${LOCAL}slow` })
      const waiting = s.run('t1', 'inspect')
      await flush()
      s.service[end](APP, 't1')
      expect(await waiting).toMatchObject({ reason: 'busy' })
    }
    const gate = deferred<void>()
    const s = start({ holdOpen: () => gate.promise })
    const opening = s.run('t1', 'navigate', { url: LOCAL })
    await flush()
    s.service.close(APP, 't1')
    gate.resolve()
    expect((await opening).refused).toBe('refused')
    expect(s.page().closed).toBe(true)
    expect(s.service.list(APP).browsers).toEqual([])
  })

  it('drops a waiting step whose caller is gone', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    const load = deferred<HostLoadOutcome>()
    s.page().pendingLoad = load.promise
    const running = s.run('t1', 'navigate', { url: `${LOCAL}slow` })
    const waiting = s.run('t1', 'act', { action: 'press', key: 'Enter' })
    await flush()
    s.alive.now = false
    load.resolve({ ok: true })
    await running
    expect(await waiting).toMatchObject({ reason: 'busy' })
    expect(s.page().effects).not.toContain('press Enter')
  })

  it('uploads from the working copy only what the workspace lets it', async () => {
    const copy = scratchDir('agent-pages-copy-')
    mkdirSync(join(copy, '.pomade'))
    writeFileSync(join(copy, 'seeds.csv'), 'bean')
    writeFileSync(join(copy, '.pomade', 'secret.csv'), 'x')
    const s = start({ rules: { mayUpload: (file, from) => isBrowserUpload(file, from, { workspaceRoot: from }) } })
    await s.run('t1', 'navigate', { url: LOCAL })
    s.page().opened.onFileChooser?.({ target: 12, multiple: false } as never)
    const bad = await s.run('t1', 'act', { action: 'upload', files: ['.pomade/secret.csv'] }, { uploadFrom: copy })
    expect(bad.refused).toBe('refused')
    expect(s.page().effects.some((e) => e.includes('secret.csv'))).toBe(false)
  })

  it('cuts an answer that no call could carry, and says how to read on', () => {
    const line = 'x'.repeat(999)
    const lines = Array.from({ length: 1_200 }, () => line)
    const { text, next } = boundText(`Read it.\noutline: lines 11-1210 of 1210\n${lines.join('\n')}`, 'shop-browser')
    expect(text.length).toBeLessThanOrEqual(BROWSER_TEXT_MAX)
    const from = Number(/--from (\d+) --full/.exec(next!)![1])
    expect(text).toContain(`outline: lines 11-${from - 1} of 1210`)
    expect(text.split('\n').filter((l) => l === line)).toHaveLength(from - 11)
  })
})

describe('what an app hears', () => {
  it('tells a change at most every 250 ms, and what waits before an answer', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    s.told.length = 0
    s.time.pass(BROWSER_CHANGED_MS)
    const watch = s.service.watch(s.ref('t1'), () => undefined)
    expect(names(s.told)).toEqual(['changed'])
    watch.stop()
    const again = s.service.watch(s.ref('t1'), () => undefined)
    again.stop()
    expect(s.told).toHaveLength(1)
    s.time.pass(BROWSER_CHANGED_MS)
    expect(s.told).toHaveLength(2)
    expect(s.told[1].payload).toMatchObject({ browser: { watched: false } })
    await s.run('t1', 'act', { action: 'press', key: 'Tab' })
    expect(s.told.at(-1)!.payload).toEqual({ key: 't1', browser: s.fact('t1') })
  })

  it('tells only the owner, and keeps two apps with one key apart', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    await s.run('t1', 'navigate', { url: 'http://localhost:6001/' }, { app: OTHER })
    expect(s.fact('t1').site).toBe(SITE)
    expect(s.fact('t1', OTHER)).toMatchObject({ site: 'localhost:6001', handle: { generation: 2 } })
    s.service.stop(OTHER, 't1')
    expect(s.fact('t1').state).toBe('open')
    s.service.close(OTHER, 't1')
    expect(s.service.list(APP).browsers).toHaveLength(1)
    expect(s.told.filter((t) => t.app === OTHER).every((t) => t.payload.browser === null || (t.payload.browser as BrowserFact).site === 'localhost:6001')).toBe(true)
  })

  it('stands still while the user has the page, then says it bare', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: `${LOCAL}cart?step=1` })
    const before = s.fact('t1')
    s.told.length = 0
    expect(await s.service.take(s.ref('t1'), before.handle)).toEqual({ taken: true })
    const p = s.page()
    p.current = 'https://bank.example/find?q=my+secret#typed'
    p.pageTitle = 'my secret'
    p.opened.onNavigated(p.current)
    await s.service.input(s.ref('t1'), { kind: 'key', type: 'down', key: 's', code: 'KeyS', keyCode: 83, text: 's', modifiers: 0 })
    s.time.pass(1_000)
    expect(s.fact('t1')).toEqual({ ...before, control: 'user' })
    expect(JSON.stringify(s.told)).not.toMatch(/secret|bank/)
    expect(s.service.page(s.ref('t1'))!.browser).toMatchObject({ site: 'bank.example', control: 'user' })
    p.pageTitle = 'Bank'
    expect(await s.service.giveBack(s.ref('t1'), before.handle, {})).toEqual({ ok: true })
    expect(s.fact('t1')).toMatchObject({ url: 'https://bank.example/find', site: 'bank.example', title: 'Bank' })
    expect(names(s.told).slice(-2)).toEqual(['changed', 'returned'])
    expect(JSON.stringify(s.told)).not.toContain('secret')
  })

  it('names where the user took a page that is stopped in their hands', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    const { handle } = s.fact('t1')
    await s.service.take(s.ref('t1'), handle)
    s.page().current = 'https://bank.example/?q=secret'
    s.page().opened.onNavigated(s.page().current)
    expect(s.service.stopByUser(s.ref('t1'), handle)).toEqual({ ok: true })
    expect(s.fact('t1')).toMatchObject({ state: 'stopped', stopped: 'user', site: SITE, url: LOCAL, handle })
    expect(JSON.stringify(s.told)).not.toMatch(/bank|secret/)
  })
})

describe('wakes', () => {
  it('returns with what the agent said it would do, and keeps it until it is heard', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    const asked = await s.ask('t1')
    const handle = (asked as { handle: BrowserFact['handle'] }).handle
    expect(s.fact('t1')).toMatchObject({ control: 'waiting', request: { reason: 'A code is needed', after: 'Then I go on' } })
    await s.service.take(s.ref('t1'), handle)
    await s.service.giveBack(s.ref('t1'), handle, {})
    const [wake] = wakesOf(s)
    expect(wake).toMatchObject({ event: 'returned', key: 't1', handle, site: SITE, after: 'Then I go on' })
    const { event: _event, ...payload } = wake
    expect(s.told.at(-1)).toEqual({ app: APP, name: 'returned', payload })
    // The app connects again without having said it heard: the same wake, by the same id.
    s.service.backend(APP, false)
    s.service.backend(APP, true)
    expect(wakesOf(s)).toEqual([wake])
    s.service.heard(OTHER, [wake.id])
    expect(wakesOf(s)).toEqual([wake])
    s.service.heard(APP, ['unknown', wake.id])
    expect(wakesOf(s)).toEqual([])
    expect(names(s.told).filter((n) => n === 'returned')).toHaveLength(1)
  })

  it('tells a refused key once that a place is free, and replaces a wake it did not hear', async () => {
    const s = start({ max: 1 })
    await s.run('t1', 'navigate', { url: LOCAL })
    await s.run('t2', 'navigate', { url: LOCAL })
    s.service.stop(APP, 't1')
    expect(wakesOf(s)).toMatchObject([{ event: 'slotFree', key: 't2' }])
    const first = wakesOf(s)[0].id
    await s.run('t3', 'navigate', { url: LOCAL })
    expect(await s.run('t2', 'navigate', { url: LOCAL })).toMatchObject({ reason: 'full' })
    expect(wakesOf(s)).toEqual([])
    s.service.stop(APP, 't3')
    expect(wakesOf(s)).toHaveLength(1)
    expect(wakesOf(s)[0].id).not.toBe(first)
    await s.run('t2', 'navigate', { url: LOCAL })
    expect(wakesOf(s)).toEqual([])
  })

  it('tells an outage once, not while the user has the page, and forgets it when the address answers', async () => {
    let reading: 'refused' | 'answered' = 'refused'
    const s = start({ probe: async () => reading })
    await s.run('t1', 'navigate', { url: `${LOCAL}?a=1` })
    const { handle } = s.fact('t1')
    await s.service.take(s.ref('t1'), handle)
    const look = async (): Promise<void> => {
      const watch = s.service.watch(s.ref('t1'), () => undefined)
      await flush()
      watch.stop()
    }
    await look()
    expect(wakesOf(s)).toEqual([])
    await s.service.giveBack(s.ref('t1'), handle, {})
    s.service.heard(APP, wakesOf(s).map((w) => w.id))
    await look()
    await look()
    expect(wakesOf(s)).toMatchObject([{ event: 'unanswered', key: 't1', site: SITE, url: LOCAL }])
    expect(names(s.told).filter((n) => n === 'unanswered')).toHaveLength(1)
    reading = 'answered'
    await look()
    expect(wakesOf(s)).toEqual([])
  })

  it('says cancelled when the user stops or the page crashes while the agent waits, and not when the app or the agent ends it', async () => {
    const s = start()
    for (const [key, end] of [
      ['user', () => s.service.stopByUser(s.ref('user'), s.fact('user').handle)],
      ['crash', () => s.rules.h!.pages.at(-1)!.opened.onGone('crashed')],
      ['app', () => s.service.stop(APP, 'app')],
      ['closed', () => s.service.close(APP, 'closed')]
    ] as const) {
      await s.run(key, 'navigate', { url: LOCAL })
      await s.ask(key)
      end()
    }
    expect(wakesOf(s)).toMatchObject([
      { event: 'returned', key: 'user', cancelled: true, after: 'Then I go on' },
      { event: 'returned', key: 'crash', cancelled: true }
    ])
    // One the agent did not wait on ends without a wake.
    await s.run('idle', 'navigate', { url: LOCAL })
    s.service.stopByUser(s.ref('idle'), s.fact('idle').handle)
    expect(wakesOf(s)).toHaveLength(2)
  })
})

describe('asking for help', () => {
  it('names why it did not pause', async () => {
    const s = start()
    expect(await s.ask('t1')).toMatchObject({ paused: false, reason: 'no-browser', text: expect.stringContaining('`shop-browser open <url>`') })
    await s.run('t1', 'navigate', { url: LOCAL })
    expect(await s.ask('t1', { site: 'shop.example' })).toMatchObject({ paused: false, reason: 'site', text: expect.stringContaining(SITE) })
    expect(await s.ask('t1', { site: `HTTP://${SITE}/cart` })).toMatchObject({ paused: true })
    await s.service.take(s.ref('t1'), s.fact('t1').handle)
    expect(await s.ask('t1')).toMatchObject({ paused: false, reason: 'held' })
  })

  it('offers a kept sign-in to the user alone, uses it once they say so, and hears that it failed', async () => {
    const store = new WebSignIns(scratchDir('agent-pages-sign-ins-'))
    store.record('shop.example', { automatic: false, via: [] })
    const s = start({ signIns: store })
    const answers = [await s.run('t1', 'navigate', { url: 'https://shop.example/' }), await s.run('t1', 'inspect')]
    expect(JSON.stringify(answers)).not.toMatch(/kept|sign-in/i)
    expect(s.fact('t1')).toMatchObject({ offer: { site: 'shop.example' } })
    const { handle } = s.fact('t1')
    expect(await s.service.useSignIn(s.ref('t1'), handle, 'shop.example')).toMatchObject({ used: false, reason: 'not-waiting' })
    await s.ask('t1', { site: 'shop.example', signIn: true })
    expect(await s.service.useSignIn(s.ref('t1'), handle, 'other.example')).toMatchObject({ used: false, reason: 'no-sign-in' })
    expect(await s.service.useSignIn(s.ref('t1'), handle, 'shop.example')).toEqual({ used: true })
    expect(s.fact('t1')).not.toHaveProperty('offer')
    expect(wakesOf(s)).toMatchObject([{ event: 'returned', saved: true, site: 'shop.example' }])
    expect(await s.ask('t1', { site: 'shop.example', signInFailed: true })).toMatchObject({ paused: true, marked: true })
    await s.run('t2', 'navigate', { url: 'https://shop.example/' })
    expect(s.fact('t2')).toMatchObject({ offer: { site: 'shop.example', failed: true } })
  })
})

describe('taking a page', () => {
  it('takes exactly the browser of the handle', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    const { handle } = s.fact('t1')
    s.service.stop(APP, 't1')
    await s.run('t1', 'navigate', { url: LOCAL })
    expect(await s.service.take(s.ref('t1'), handle)).toMatchObject({ taken: false, reason: 'stopped' })
    expect(await s.service.take(s.ref('t1'), { session: 'run-0', generation: 1 })).toMatchObject({ taken: false, reason: 'quit' })
    expect(s.fact('t1')).not.toHaveProperty('control')
    expect(await s.service.take({ appId: OTHER, key: 't1' }, s.fact('t1').handle)).toMatchObject({ taken: false, reason: 'stopped' })
  })

  it('answers once the running step has ended', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    const load = deferred<HostLoadOutcome>()
    s.page().pendingLoad = load.promise
    const running = s.run('t1', 'navigate', { url: `${LOCAL}slow` })
    await flush()
    let taken: unknown
    const taking = s.service.take(s.ref('t1'), s.fact('t1').handle).then((r) => (taken = r))
    await flush()
    expect(s.fact('t1')).toMatchObject({ control: 'taking' })
    expect(taken).toBeUndefined()
    load.resolve({ ok: true })
    await running
    expect(await taking).toEqual({ taken: true })
  })

  it('shows a page’s dialog to the user who holds it', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    const { handle } = s.fact('t1')
    s.service.watch(s.ref('t1'), () => undefined)
    await s.service.take(s.ref('t1'), handle)
    const { answer } = s.page().dialog('confirm', 'Send it?')
    const shown = s.service.page(s.ref('t1'))!.browser
    expect(shown).toMatchObject({ dialog: { kind: 'confirm', message: 'Send it?' } })
    expect(JSON.stringify(s.fact('t1'))).not.toContain('Send it?')
    const { id } = (shown as { dialog: { id: number } }).dialog
    expect(await s.service.input(s.ref('t1'), { kind: 'dialog', id, accept: true })).toEqual({ ok: true })
    expect(await answer).toEqual({ accept: true })
  })
})

describe('watching', () => {
  it('sends pictures only while somebody watches, from before the page opens', async () => {
    const s = start()
    const got: HostBrowserFrame[] = []
    const watch = s.service.watch(s.ref('t1'), (frame) => got.push(frame))
    await s.run('t1', 'navigate', { url: LOCAL })
    expect(s.fact('t1')).toMatchObject({ watched: true })
    s.page().paint('one')
    watch.size({ width: 1600, height: 900 })
    await flush()
    s.page().paint('two')
    expect(got).toMatchObject([{ data: 'one', width: 1280 }, { data: 'two', width: 1600 }])
    watch.stop()
    expect(s.page().watcher).toBeUndefined()
    expect(s.fact('t1')).toMatchObject({ watched: false })
  })
})

describe('the app comes and goes', () => {
  it('keeps the pages for 60 s, then stops them as the app’s', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    await s.run('t2', 'navigate', { url: LOCAL })
    await s.ask('t2')
    s.service.backend(APP, false)
    expect(s.service.page(s.ref('t1'))).toMatchObject({ working: false })
    s.time.pass(BROWSER_GRACE_MS - 1)
    s.service.backend(APP, true)
    s.time.pass(BROWSER_GRACE_MS)
    expect(s.service.list(APP).browsers.map((b) => b.state)).toEqual(['open', 'open'])
    s.service.backend(APP, false)
    s.time.pass(BROWSER_GRACE_MS)
    expect(s.service.list(APP).browsers).toMatchObject([{ stopped: 'app' }, { stopped: 'app' }])
    expect(wakesOf(s)).toMatchObject([{ event: 'returned', key: 't2', cancelled: true }])
  })

  it('leaves a page in the user’s hands until they give it back', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    const { handle } = s.fact('t1')
    await s.service.take(s.ref('t1'), handle)
    s.service.backend(APP, false)
    s.time.pass(BROWSER_GRACE_MS)
    expect(s.fact('t1')).toMatchObject({ state: 'open', control: 'user' })
    await s.service.giveBack(s.ref('t1'), handle, {})
    await flush()
    expect(s.fact('t1')).toMatchObject({ state: 'stopped', stopped: 'app' })
    expect(wakesOf(s)).toHaveLength(1)
    expect(wakesOf(s)[0]).not.toHaveProperty('cancelled')
  })

  it('stops everything of an app that may have no pages any more, and forgets a removed one', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    await s.run('t1', 'navigate', { url: LOCAL }, { app: OTHER })
    s.service.appsChanged((app) => app === APP)
    expect(s.fact('t1')).toMatchObject({ state: 'stopped', stopped: 'app' })
    expect(s.fact('t1', OTHER).state).toBe('open')
    s.service.removeApp(APP)
    expect(s.service.list(APP)).toEqual({ browsers: [], wakes: [] })
    expect(pagesStore(s.userData).read('/work/one').has(APP)).toBe(false)
  })

  it('keeps each workspace’s pages to itself', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: LOCAL })
    s.service.closeWorkspace()
    expect(s.page().closed).toBe(true)
    s.place.root = '/work/two'
    expect(s.service.list(APP).browsers).toEqual([])
    expect(await s.run('t1', 'inspect')).toMatchObject({ reason: 'no-browser' })
    s.place.root = '/work/one'
    expect(s.fact('t1')).toMatchObject({ state: 'stopped', stopped: 'app' })
  })

  it('keeps the last 200 stopped pages', async () => {
    const s = start()
    for (let i = 0; i <= BROWSER_STOPPED_KEPT; i += 1) {
      await s.run(`t${i}`, 'navigate', { url: LOCAL })
      s.service.stop(APP, `t${i}`)
    }
    expect(s.service.list(APP).browsers).toHaveLength(BROWSER_STOPPED_KEPT)
    expect(s.service.get(APP, 't0')).toBeNull()
    expect(s.told).toContainEqual({ app: APP, name: 'changed', payload: { key: 't0', browser: null } })
  }, 30_000)
})

describe('a sign-in the user was making', () => {
  it.each([
    ['the app is removed', (s: ReturnType<typeof start>) => s.service.removeApp(APP)],
    ['another workspace opens', (s: ReturnType<typeof start>) => s.service.closeWorkspace()]
  ])('is cleared when %s', async (_when, end) => {
    const userData = scratchDir('agent-pages-data-')
    const signOuts = signOutsStore(userData)
    const s = start({ userData, signIns: new WebSignIns(join(userData, 'web-sign-ins')), rules: { signOuts } })
    await s.run('t1', 'navigate', { url: 'https://shop.example/' })
    await s.ask('t1', { site: 'shop.example', signIn: true })
    expect(await s.service.take(s.ref('t1'), s.fact('t1').handle)).toEqual({ taken: true })
    const { kept } = s.rules.h!
    kept.store.put('https://shop.example', { token: 'x' })
    expect(signOuts.list()).toMatchObject([{ site: 'shop.example' }])
    end(s)
    await flush()
    await flush()
    expect(kept.store.of('https://shop.example')).toEqual({})
    expect(signOuts.list()).toEqual([])
  })
})

describe('Pomade quits', () => {
  it('closes every page, tells nobody and finds them stopped at the next start', async () => {
    const s = start()
    await s.run('t1', 'navigate', { url: `${LOCAL}cart` })
    await s.run('t2', 'navigate', { url: LOCAL })
    const { handle } = s.fact('t2')
    await s.service.take(s.ref('t2'), handle)
    await s.service.giveBack(s.ref('t2'), handle, {})
    const [wake] = wakesOf(s)
    await s.ask('t1')
    const before = s.told.length
    s.service.closeAll()
    expect(s.rules.h!.pages.every((p) => p.closed)).toBe(true)
    expect(s.told).toHaveLength(before)
    await expect(s.run('t3', 'navigate', { url: LOCAL })).rejects.toThrow(AgentPagesClosed)

    const next = start({ userData: s.userData, session: 'run-2' })
    expect(next.rules.loads).toBe(0)
    expect(next.service.list(APP)).toMatchObject({
      browsers: [
        { key: 't1', state: 'stopped', stopped: 'gone', quit: true, url: `${LOCAL}cart`, handle: { session: 'run-1', generation: 1 } },
        { key: 't2', state: 'stopped', stopped: 'gone', quit: true }
      ],
      wakes: [wake]
    })
    expect(next.rules.loads).toBe(0)
    expect(await next.service.take(next.ref('t1'), { session: 'run-1', generation: 1 })).toMatchObject({ taken: false, reason: 'quit' })
    expect((await next.run('t1', 'inspect')).reason).toBe('no-browser')
    expect(await next.service.reopen(next.ref('t1'))).toEqual({ ok: true })
    expect(next.fact('t1')).toMatchObject({ state: 'open', url: `${LOCAL}cart`, handle: { session: 'run-2' } })
    next.service.heard(APP, [wake.id])
    expect(start({ userData: s.userData, session: 'run-3' }).service.list(APP).wakes).toEqual([])
  })

  it('closes a page whose engine was still loading', async () => {
    const s = start()
    const opening = s.run('t1', 'navigate', { url: LOCAL })
    s.service.closeAll()
    await expect(opening).rejects.toThrow(AgentPagesClosed)
    expect(s.rules.h!.pages).toEqual([])
  })

  it('reads nothing from a file it cannot understand', () => {
    const s = start()
    const folder = join(s.userData, 'agent-pages', 'workspaces')
    pagesStore(s.userData).write('/work/one', APP, { pages: [], wakes: [{ event: 'returned', id: 'w', key: 't', handle: { session: 'a', generation: 1 }, site: 'a' }] })
    const file = join(folder, readdirSync(folder)[0], `${APP}.json`)
    expect(existsSync(file)).toBe(true)
    expect(readFileSync(file, 'utf8')).toContain('"w"')
    writeFileSync(file, '{"pages":[{"key":1}],"wakes":[{"event":"returned"}]}')
    expect(s.service.list(APP)).toEqual({ browsers: [], wakes: [] })
  })
})
