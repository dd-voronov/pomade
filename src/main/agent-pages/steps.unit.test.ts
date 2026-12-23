// Pomade — T-420: what Pomade adds to the copied rules' steps: the reason of a refusal, one bound over
// opening and loading, the bounded wait for a turn, and a start that a stop or a close cancels.

import { describe, expect, it } from 'vitest'

import { TASK_BROWSER_QUEUE_MS } from './ported/core/browser/taskBrowsers'
import type { HostLoadOutcome } from './ported/core/host'
import { deferred } from './ported/tests/helpers/deferred'
import { flush, harness, type FakePage } from './ported/tests/helpers/taskBrowserStandIn'

const LOCAL = 'http://localhost:5173/'
const STEP_MS = 30_000

async function opened(options: Parameters<typeof harness>[0] = {}) {
  const h = harness(options)
  const browser = h.browsers.forTask('t1')
  await browser.navigate({ url: LOCAL })
  return { ...h, browser, page: h.pages[0] as FakePage }
}

describe('which refusal an answer is', () => {
  it('says no-browser before one is open and once it stopped', async () => {
    const h = harness()
    const browser = h.browsers.forTask('t1')
    expect(await browser.inspect({})).toMatchObject({ refused: 'refused', reason: 'no-browser' })
    expect(await browser.close({ withdraw: true })).toMatchObject({ reason: 'no-browser' })
    await browser.navigate({ url: LOCAL })
    h.browsers.stopByApp('t1')
    const answer = await browser.inspect({})
    expect(answer).toMatchObject({ reason: 'no-browser' })
    expect(answer.text).toContain('was stopped by the app')
  })

  it('says address, stale-ref, full, held and other', async () => {
    const { browsers, browser, page } = await opened({ max: 1 })
    expect(await browser.navigate({ url: 'http://192.168.1.5/' })).toMatchObject({ reason: 'address' })
    expect(await browser.act({ action: 'click', ref: 'g9:e9' })).toMatchObject({ reason: 'stale-ref' })
    expect(await browser.act({ action: 'drag', ref: 'g9:e9', to: 'g9:e8' })).toMatchObject({ reason: 'stale-ref' })
    expect(await browser.act({ action: 'fill', fields: [{ ref: 'g9:e9', text: 'x' }] })).toMatchObject({ reason: 'stale-ref' })
    expect(await browser.navigate({ page: 2 })).toMatchObject({ reason: 'other' })
    expect(await browsers.forTask('t2').navigate({ url: LOCAL })).toMatchObject({ reason: 'full' })
    await browsers.takeControl('t1')
    expect(await browser.inspect({})).toMatchObject({ reason: 'held', held: 'captain' })
    expect(page.closed).toBe(false)
  })

  it('keeps an invalid answer without a reason', async () => {
    const { browser } = await opened()
    const answer = await browser.navigate({})
    expect(answer.refused).toBe('invalid')
    expect(answer.reason).toBeUndefined()
  })
})

describe('the one bound of a step', () => {
  it('counts the opening, and closes a page that opens later', async () => {
    const gate = deferred<void>()
    const h = harness({ holdOpen: () => gate.promise })
    const answer = h.browsers.forTask('t1').navigate({ url: LOCAL })
    await flush()
    h.fire(STEP_MS)
    expect(await answer).toMatchObject({ refused: 'refused', reason: 'timeout' })
    gate.resolve()
    await flush()
    expect(h.pages[0]?.closed).toBe(true)
    expect(h.browsers.isOpen('t1')).toBe(false)
  })

  it('starts no second bound for the load', async () => {
    const { browser, page, fire } = await opened()
    page.pendingLoad = deferred<HostLoadOutcome>().promise
    const answer = browser.navigate({ url: `${LOCAL}slow` })
    await flush()
    fire(STEP_MS)
    expect(await answer).toMatchObject({ reason: 'timeout' })
  })
})

describe('waiting for a turn', () => {
  it('is busy after its wait and never runs', async () => {
    const { browser, page, fire } = await opened()
    const load = deferred<HostLoadOutcome>()
    page.pendingLoad = load.promise
    const running = browser.navigate({ url: `${LOCAL}slow` })
    const waiting = browser.act({ action: 'press', key: 'Enter' })
    await flush()
    fire(TASK_BROWSER_QUEUE_MS)
    expect(await waiting).toMatchObject({ refused: 'refused', reason: 'busy' })
    load.resolve({ ok: true })
    await running
    await browser.inspect({})
    expect(page.effects).not.toContain('press Enter')
  })

  it('is busy when the app stops the browser', async () => {
    const { browsers, browser, page } = await opened()
    page.pendingLoad = deferred<HostLoadOutcome>().promise
    void browser.navigate({ url: `${LOCAL}slow` })
    const waiting = browser.inspect({})
    await flush()
    browsers.stopByApp('t1')
    expect(await waiting).toMatchObject({ reason: 'busy' })
    expect(browsers.fact('t1')).toMatchObject({ state: 'stopped', stopped: 'app' })
  })

  it('refuses the second page to an agent that waits for help, and lets it stop', async () => {
    const { browsers, browser } = await opened()
    await browsers.requestHelp('t1', { site: 'localhost:5173', reason: 'r', after: 'a' })
    expect(await browser.close({ page: 2 })).toMatchObject({ reason: 'held', held: 'waiting' })
    expect((await browser.close({})).refused).toBeUndefined()
  })
})

describe('a start that goes on', () => {
  it.each(['closeTask', 'stopByApp'] as const)('%s leaves no page behind', async (end) => {
    const gate = deferred<void>()
    const h = harness({ holdOpen: () => gate.promise })
    const answer = h.browsers.forTask('t1').navigate({ url: LOCAL })
    await flush()
    h.browsers[end]('t1')
    gate.resolve()
    expect((await answer).refused).toBe('refused')
    expect(h.pages[0]?.closed).toBe(true)
    expect(h.browsers.isOpen('t1')).toBe(false)
  })
})

describe('what a stopped browser names', () => {
  it('names the address the user took it at, not where they went', async () => {
    const { browsers, page } = await opened()
    await browsers.takeControl('t1')
    page.current = 'https://shop.example/search?q=secret'
    page.opened.onNavigated(page.current)
    browsers.stopByCaptain('t1')
    expect(browsers.fact('t1')).toMatchObject({ state: 'stopped', site: 'localhost:5173', url: LOCAL })
  })
})

describe('asking for help while a step runs', () => {
  it('takes the pause back when that step left the site', async () => {
    const { browsers, browser, page } = await opened()
    const load = deferred<HostLoadOutcome>()
    page.pendingLoad = load.promise
    const running = browser.navigate({ url: 'https://shop.example/' })
    await flush()
    const asked = browsers.requestHelp('t1', { site: 'localhost:5173', reason: 'r', after: 'a' })
    page.current = 'https://shop.example/'
    load.resolve({ ok: true })
    await running
    expect(await asked).toMatchObject({ ok: false })
    expect(browsers.fact('t1')).not.toHaveProperty('control')
    expect(browsers.fact('t1')).not.toHaveProperty('request')
  })
})
