// E-067 — what a click on an app's action and Settings' list say, over the real broker.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppManifest } from '@shared/app-manifest'

const desk = {
  id: 'desk',
  name: 'Desk',
  api: ['clear', 'lists'],
  calls: [],
  quickActions: [
    { id: 'clear', title: 'Clear', action: 'run', method: 'clear', detail: { title: 'List', choices: 'lists' } },
    { id: 'jot', title: 'Jot', action: 'overlay', route: 'jot' }
  ]
} as unknown as AppManifest
vi.mock('electron', () => ({}))
vi.mock('./app-registry', () => {
  const manifest = (id: string): AppManifest | null => (id === 'desk' ? desk : null)
  return {
    appManifest: manifest,
    backendManifest: manifest,
    isDisabled: () => false,
    findApp: (id: string) => (id === 'broken' ? { unavailable: 'no entry' } : manifest(id))
  }
})

const { dropSession, respond, serveApi } = await import('./app-broker')
const { quickActionChoices, runQuickAction } = await import('./app-quick-actions')

const seen: unknown[] = []
/** The app serves: `answer` settles each request, or leaves it open. */
function serve(answer: (id: string) => void): void {
  serveApi('s1', 'desk', true, (id, caller, method, params) => {
    seen.push({ ...caller, method, params })
    answer(id)
  })
}
const value = (v: unknown) => (id: string) => respond('s1', id, { ok: true, value: v })

beforeEach(() => {
  seen.length = 0
  vi.useFakeTimers()
})
afterEach(() => {
  dropSession('s1')
  vi.useRealTimers()
})

describe('a click on a run action', () => {
  it('calls the method as Pomade, with the project and the chosen detail', async () => {
    serve(value({ message: ' 3 tasks cleared ' }))
    expect(await runQuickAction('desk', 'clear', 'site', 'inbox')).toEqual({ ok: true, message: '3 tasks cleared' })
    expect(await runQuickAction('desk', 'clear', 'site')).toMatchObject({ ok: true })
    expect(seen).toEqual([
      { from: 'pomade', client: 'pomade', method: 'clear', params: { projectId: 'site', detail: 'inbox' } },
      { from: 'pomade', client: 'pomade', method: 'clear', params: { projectId: 'site' } }
    ])
  })

  it('an answer without words is done too', async () => {
    serve(value(null))
    expect(await runQuickAction('desk', 'clear', 'site')).toEqual({ ok: true })
  })

  it("the app's error is told as given, whatever its code", async () => {
    serve((id) => respond('s1', id, { ok: false, error: { code: 'app-not-responding', message: 'Error: the list “inbox” is locked' } }))
    expect(await runQuickAction('desk', 'clear', 'site')).toEqual({ ok: false, message: 'Error: the list “inbox” is locked' })
  })

  it('no answer in 60 s is no failure: it may still be running', async () => {
    serve(() => undefined)
    let ended: unknown = null
    void runQuickAction('desk', 'clear', 'site').then((r) => (ended = r))
    await vi.advanceTimersByTimeAsync(59_999)
    expect(ended).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(ended).toEqual({ ok: false, late: true, message: 'Desk has not answered yet. It may still be running.' })
  })

  it('an app that goes away, one that is not running, a malformed answer and an action that is gone', async () => {
    expect(await runQuickAction('desk', 'clear', 'site')).toEqual({ ok: false, message: 'Desk is not running.' })
    serve(() => dropSession('s1'))
    expect(await runQuickAction('desk', 'clear', 'site')).toEqual({ ok: false, message: 'Desk stopped before it answered.' })
    serve(value('ok'))
    expect(await runQuickAction('desk', 'clear', 'site')).toEqual({ ok: false, message: 'Desk answered wrongly: the answer must be an object (got "ok")' })
    expect(await runQuickAction('desk', 'gone', 'site')).toEqual({ ok: false, message: 'Desk no longer offers this action.' })
    expect(await runQuickAction('desk', 'jot', 'site')).toMatchObject({ ok: false })
    expect(await runQuickAction('nowhere', 'clear', 'site')).toEqual({ ok: false, message: 'The app “nowhere” is not installed.' })
    expect(await runQuickAction('broken', 'clear', 'site')).toEqual({ ok: false, message: 'The app “broken” is unavailable: no entry' })
  })
})

describe("the choices for an action's detail", () => {
  it('are asked with {} and come in the order of the app', async () => {
    const choices = [{ value: 'b', label: 'B' }, { value: 'a', label: 'A' }]
    serve(value(choices))
    expect(await quickActionChoices('desk', 'clear')).toEqual({ ok: true, choices })
    expect(seen).toEqual([{ from: 'pomade', client: 'pomade', method: 'lists', params: {} }])
    expect(await quickActionChoices('desk', 'jot')).toEqual({ ok: true, choices: [] })
  })

  it('that do not come in 5 s, or are no list, are told', async () => {
    serve(() => undefined)
    const asked = quickActionChoices('desk', 'clear')
    await vi.advanceTimersByTimeAsync(5000)
    expect(await asked).toEqual({ ok: false, message: 'Desk has not answered yet.' })
    serve(value([{ value: '', label: 'A' }]))
    expect(await quickActionChoices('desk', 'clear')).toEqual({ ok: false, message: 'Desk answered wrongly: "[0].value" must be a non-empty string (got "")' })
  })
})
