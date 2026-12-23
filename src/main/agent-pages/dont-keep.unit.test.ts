// Pomade — T-420: "Don't keep", the user's answer as they give a page back from the profile where sign-ins
// stay: this browser goes on signed in, nobody else does, and the profile is cleared once it is done.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { HostCookie } from './ported/core/host'
import { WebSignIns } from './ported/core/browser/webSignIns'
import { deferred } from './ported/tests/helpers/deferred'
import { scratchDir } from './ported/tests/helpers/scratchDirs'
import { flush, harness, type FakePage } from './ported/tests/helpers/taskBrowserStandIn'
import { signOutsLeft, signOutsStore } from './sign-outs'

const SHOP = 'https://shop.example/'
const cookie = (domain: string, more: Partial<HostCookie> = {}): HostCookie =>
  ({ name: `session-${domain}`, value: 'x', domain, path: '/', secure: true, httpOnly: true, hostOnly: true, ...more }) as HostCookie

function start(userData = scratchDir('agent-pages-dont-keep-')) {
  const signIns = new WebSignIns(join(userData, 'web-sign-ins'))
  const signOuts = signOutsStore(userData)
  const h = harness({ signIns, rules: { signOuts }, max: 5 })
  const { browsers, kept } = h
  const open = (task: string, url = SHOP) => browsers.forTask(task).navigate({ url })
  const last = (): FakePage => h.pages.at(-1) as FakePage
  const handle = (task: string) => {
    const fact = browsers.fact(task)
    if (fact?.state !== 'open') throw new Error(`${task} is not open`)
    return { session: fact.session!, generation: fact.generation! }
  }
  /** The agent asks, the user takes the page and signs in. */
  const signIn = async (task: string, url = SHOP): Promise<void> => {
    if (!browsers.isOpen(task)) await open(task, url)
    await browsers.requestHelp(task, { site: new URL(url).host, reason: 'Sign in', after: 'Go on', signIn: true })
    expect(await browsers.takeControl(task, handle(task))).toMatchObject({ ok: true })
    const { hostname, origin } = new URL(url)
    await kept.cookies.set([cookie(hostname)])
    kept.store.put(origin, { token: 'x' })
  }
  const giveBack = (task: string, options: { site?: string; keep?: boolean } = {}) =>
    browsers.returnControl(task, handle(task), { site: 'shop.example', keep: false, ...options })
  const signedIn = (domain = 'shop.example'): boolean => kept.cookies.cookies.some((c) => c.domain === domain)
  return { ...h, userData, signIns, signOuts, open, last, handle, signIn, giveBack, signedIn }
}

const sites = (s: ReturnType<typeof start>): string[] => s.browsers.savedSignIns().map((one) => one.site)
async function settled(): Promise<void> {
  for (let i = 0; i < 5; i++) await flush()
}

describe('the sign-in the user did not keep', () => {
  it('stays with its agent, is on no list and offered to nobody', async () => {
    const s = start()
    await s.open('t2')
    await s.signIn('t1')
    expect(await s.giveBack('t1')).toEqual({ ok: true })
    expect(sites(s)).toEqual([])
    expect(s.last().opened.kept).toBe(true)
    const pages = s.pages.length
    expect((await s.open('t1', `${SHOP}account`)).refused).toBeUndefined()
    expect(s.pages).toHaveLength(pages)
    await settled()
    expect(s.signedIn()).toBe(true)
    expect(s.browsers.fact('t2')).not.toHaveProperty('offer')
    await s.open('t3')
    expect(s.last().opened.kept).toBeUndefined()
    expect(s.browsers.fact('t3')).not.toHaveProperty('offer')
    expect(s.browsers.markSavedSignInFailed('t1', 'shop.example')).toBe(false)
  })

  it('is on disk to be cleared before the page goes back', async () => {
    const s = start()
    await s.signIn('t1')
    s.last().revokeAsks = async () => {
      expect(signOutsStore(s.userData).list()).toMatchObject([{ site: 'shop.example' }])
    }
    expect(await s.giveBack('t1')).toEqual({ ok: true })
    expect(signOutsLeft(s.userData)).toBe(true)
    expect.assertions(4)
  })

  it('keeps the page with the user when it cannot be noted', async () => {
    const userData = scratchDir('agent-pages-dont-keep-')
    const s = start(userData)
    await s.signIn('t1')
    mkdirSync(join(userData, 'agent-pages', 'sign-outs.json', 'in-the-way'), { recursive: true })
    expect(await s.giveBack('t1')).toMatchObject({ ok: false })
    expect(s.browsers.fact('t1')).toMatchObject({ control: 'captain', kept: true })
    expect(s.returned).toEqual([])
  })

  it.each([
    ['the user', (s: ReturnType<typeof start>) => s.browsers.stopByCaptain('t1')],
    ['its app', (s: ReturnType<typeof start>) => s.browsers.stopByApp('t1')],
    ['its agent', (s: ReturnType<typeof start>) => s.browsers.forTask('t1').close()],
    ['the end of its key', (s: ReturnType<typeof start>) => s.browsers.closeTask('t1')],
    ['a crash', (s: ReturnType<typeof start>) => s.last().opened.onGone('crashed')],
    ['half an hour unused', (s: ReturnType<typeof start>) => s.fire(30 * 60_000)]
  ])('is cleared when its browser is stopped by %s', async (_by, stop) => {
    const s = start()
    await s.signIn('t1')
    await s.giveBack('t1')
    await stop(s)
    await settled()
    expect(s.browsers.isOpen('t1')).toBe(false)
    expect(s.signedIn()).toBe(false)
    expect(s.kept.store.of('https://shop.example')).toEqual({})
    expect(signOutsLeft(s.userData)).toBe(false)
  })

  it('is cleared when its browser leaves the profile, and does not come back', async () => {
    const s = start()
    await s.signIn('t1')
    await s.giveBack('t1')
    await s.open('t1', 'https://elsewhere.example/')
    await settled()
    expect(s.signedIn()).toBe(false)
    expect(signOutsLeft(s.userData)).toBe(false)
    await s.open('t1')
    expect(s.last().opened.kept).toBeUndefined()
  })

  it('is not there when the user opens the stopped page again', async () => {
    const s = start()
    await s.signIn('t1')
    await s.giveBack('t1')
    s.browsers.stopByApp('t1')
    expect(await s.browsers.reopen('t1')).toEqual({ ok: true })
    expect(s.last().opened.kept).toBeUndefined()
    expect(s.browsers.fact('t1')).not.toHaveProperty('saved')
    await settled()
    expect(s.signedIn()).toBe(false)
  })

  it('takes the sites passed through on the way and opened later with it, but not another’s', async () => {
    const s = start()
    s.signIns.record('mail.example', { automatic: false, via: ['login.example'] })
    await s.signIn('t1')
    for (const url of ['https://login.example/', 'https://code.example/', SHOP]) await s.browsers.captainInput('t1', { kind: 'open', url })
    await s.kept.cookies.set([cookie('login.example'), cookie('code.example')])
    await s.giveBack('t1')
    await s.open('t1', 'https://pay.shop.example/')
    s.kept.store.put('https://pay.shop.example', { token: 'x' })
    s.browsers.stopByApp('t1')
    await settled()
    expect(s.signedIn('code.example')).toBe(false)
    expect(s.kept.store.of('https://pay.shop.example')).toEqual({})
    expect(s.signedIn('login.example')).toBe(true)
    expect(sites(s)).toEqual(['mail.example'])
  })
})

describe('a site that was on the list', () => {
  it('leaves it at once, and is cleared when the last browser that uses it stops', async () => {
    const s = start()
    s.signIns.record('shop.example', { automatic: true, via: [] })
    await s.open('t1')
    await s.open('t2')
    expect(s.browsers.fact('t2')).toMatchObject({ kept: true, saved: ['shop.example'] })
    await s.signIn('t1')
    await s.giveBack('t1')
    expect(sites(s)).toEqual([])
    s.browsers.stopByApp('t1')
    await settled()
    expect(s.signedIn()).toBe(true)
    expect((await s.open('t2', `${SHOP}account`)).refused).toBeUndefined()
    expect(s.browsers.fact('t2')).toMatchObject({ kept: true })
    s.browsers.stopByApp('t2')
    await settled()
    expect(s.signedIn()).toBe(false)
    expect(signOutsLeft(s.userData)).toBe(false)
  })

  it('is no longer for a browser that was elsewhere, nor for a stopped one', async () => {
    const s = start()
    s.signIns.record('shop.example', { automatic: true, via: [] })
    for (const task of ['t1', 't2', 't3']) await s.open(task)
    await s.open('t2', 'https://elsewhere.example/')
    s.browsers.stopByApp('t3')
    await s.signIn('t1')
    await s.giveBack('t1')
    for (const task of ['t2', 't3']) {
      await s.open(task)
      expect(s.last().opened.kept).toBeUndefined()
    }
  })
})

describe('the user changes their mind', () => {
  it('keeps the sign-in when they give the page back again and keep it', async () => {
    const s = start()
    await s.signIn('t1')
    await s.giveBack('t1')
    await s.signIn('t1')
    expect(await s.giveBack('t1', { keep: true })).toEqual({ ok: true })
    expect(sites(s)).toEqual(['shop.example'])
    s.browsers.stopByApp('t1')
    await settled()
    expect(s.signedIn()).toBe(true)
    expect(signOutsLeft(s.userData)).toBe(false)
  })

  it('does not sign out a page they are signing in on in another browser', async () => {
    const s = start()
    await s.signIn('t1')
    await s.giveBack('t1')
    await s.signIn('t2')
    s.browsers.stopByApp('t1')
    await settled()
    expect(s.signedIn()).toBe(true)
    await s.giveBack('t2')
    s.browsers.stopByApp('t2')
    await settled()
    expect(s.signedIn()).toBe(false)
  })

  it('removes everything with Remove all', async () => {
    const s = start()
    await s.signIn('t1')
    await s.giveBack('t1')
    expect(await s.browsers.removeAllSavedSignIns()).toEqual({ ok: true })
    expect(s.signedIn()).toBe(false)
    expect(signOutsLeft(s.userData)).toBe(false)
  })
})

describe('after a quit', () => {
  it('clears at the next start before any page opens in the profile', async () => {
    const first = start()
    await first.signIn('t1')
    await first.giveBack('t1')
    first.browsers.closeAll()
    await settled()
    expect(first.signedIn()).toBe(true)

    const next = start(first.userData)
    next.kept.cookies.cookies = first.kept.cookies.cookies
    expect(signOutsLeft(next.userData)).toBe(true)
    const forget = deferred<void>()
    const remove = next.kept.cookies.remove
    next.kept.cookies.remove = async (gone) => {
      await forget.promise
      await remove(gone)
    }
    await next.open('t2')
    await next.browsers.requestHelp('t2', { site: 'shop.example', reason: 'Sign in', after: 'Go on', signIn: true })
    const taking = next.browsers.takeControl('t2', next.handle('t2'))
    await settled()
    expect(next.pages.some((p) => p.opened.kept)).toBe(false)
    forget.resolve()
    await taking
    expect(next.last().opened.kept).toBe(true)
    expect(next.signedIn()).toBe(false)
    expect(signOutsLeft(next.userData)).toBe(false)
  })

  it('opens nothing in the profile while it cannot be cleared, and tries again', async () => {
    const s = start()
    await s.signIn('t1')
    await s.giveBack('t1')
    const remove = s.kept.cookies.remove
    s.kept.cookies.remove = async () => {
      throw new Error('the profile is locked')
    }
    s.browsers.stopByApp('t1')
    await settled()
    expect(signOutsLeft(s.userData)).toBe(true)
    s.signIns.record('mail.example', { automatic: true, via: [] })
    await s.open('t2', 'https://mail.example/')
    expect(s.last().opened.kept).toBeUndefined()
    s.kept.cookies.remove = remove
    expect(await s.browsers.signOutUnkept()).toBe(true)
    expect(s.signedIn()).toBe(false)
  })

  it('reads nothing from a file it cannot understand', () => {
    const userData = scratchDir('agent-pages-dont-keep-')
    mkdirSync(join(userData, 'agent-pages'), { recursive: true })
    const file = join(userData, 'agent-pages', 'sign-outs.json')
    writeFileSync(file, '[{"site":"a.example"},{"site":"b.example","ids":["1"],"sites":[]}]')
    expect(signOutsStore(userData).list()).toEqual([{ site: 'b.example', ids: ['1'], sites: [] }])
    signOutsStore(userData).write([])
    expect(existsSync(file)).toBe(false)
  })
})
