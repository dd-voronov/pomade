import { describe, expect, it } from 'vitest'

import type { AgentInfo, HostedApp, QuickAction, QuickActionDoes } from '@shared/types'
import {
  actionWords,
  appChoices,
  dropIndex,
  goneChoice,
  moved,
  newAction,
  offerGroups,
  pageChoices,
  POMADE_OFFERS,
  shownWords,
  suggestedName,
  typedAddress,
  typedPath,
  withApp,
  withDoes,
  withIcon,
  withName,
  withShown,
  type ActionContext
} from './quick-action-edits'
import type { PlaceTree } from './placement-edits'

const app = (id: string, tabViews: HostedApp['tabViews'] = [], extra: Partial<HostedApp> = {}): HostedApp =>
  ({ id, name: id.charAt(0).toUpperCase() + id.slice(1), tabViews, quickActions: [], disabled: false, unavailable: null, ...extra }) as unknown as HostedApp

const view = (id: string, route = id): HostedApp['tabViews'][number] => ({ id, title: id.charAt(0).toUpperCase() + id.slice(1), route })

const board = app('board', [view('problems'), view('solutions')])
const plain = app('plain')
const quickActions = [
  { id: 'note', title: 'Create a note', action: 'overlay', route: 'note' },
  { id: 'job', title: 'Run a job', action: 'run', method: 'run', detail: { title: 'Job', choices: 'jobs' } }
] as HostedApp['quickActions']
const desk = app('desk', [], { quickActions })
const shut = app('shut', [], { quickActions, disabled: true, unavailable: 'disabled' })
const off = app('harbor', [], { disabled: true, unavailable: 'Harbor is disabled' })
const broken = app('lantern', [], { unavailable: 'missing.html' })
const agents = [{ id: 'claude', name: 'Claude' }] as AgentInfo[]
const ctx: ActionContext = { apps: [board, plain, off, broken, desk, shut], agents }
const page = (appId: string, v: string): QuickActionDoes => ({ kind: 'app-page', appId, view: v })
const ask = (appId: string, action: string, label?: string): QuickActionDoes => ({
  kind: 'app-action', appId, action, ...(label ? { detail: { value: label.toLowerCase(), label } } : {})
})
const command = (c: string): QuickActionDoes => ({ kind: 'command', command: c })

describe('an app’s pages', () => {
  it('hold the default view, by the app’s name for it or as Main tab', () => {
    expect(pageChoices(board)).toEqual([
      { view: 'main', title: 'Main tab' },
      { view: 'problems', title: 'Problems' },
      { view: 'solutions', title: 'Solutions' }
    ])
    expect(pageChoices(app('a', [view('log'), view('home', '')]))).toEqual([
      { view: 'log', title: 'Log' },
      { view: 'main', title: 'Home' }
    ])
    expect(pageChoices(plain)).toEqual([{ view: 'main', title: 'Main tab' }])
    expect(pageChoices(app('a', [view('home', '')]))).toEqual([{ view: 'main', title: 'Home' }])
  })

  it('leave out another view with the default’s id', () => {
    expect(pageChoices(app('a', [view('main', 'x'), view('log')])).map((p) => p.title)).toEqual(['Main tab', 'Log'])
  })

  it('an only page is chosen with the app', () => {
    expect(withApp(plain)).toEqual(page('plain', 'main'))
    expect(withApp(board)).toEqual(page('board', ''))
  })

  it('are chosen from the apps that can run, and the one chosen already', () => {
    expect(appChoices([board, plain, off, broken], '').map((a) => a.id)).toEqual(['board', 'plain'])
    expect(appChoices([board, plain, off, broken], 'harbor').map((a) => a.id)).toEqual(['board', 'plain', 'harbor'])
  })
})

describe('the name', () => {
  it.each<[QuickActionDoes, string]>([
    [{ kind: 'terminal' }, 'Terminal'],
    [command(''), 'Run a command'],
    [command('npm run dev'), 'npm run dev'],
    [command('x'.repeat(41)), `${'x'.repeat(39)}…`],
    [{ kind: 'agent', agentId: 'claude' }, 'Claude'],
    [{ kind: 'agent', agentId: 'gone' }, 'gone'],
    [{ kind: 'file', path: 'docs/plan.md' }, 'plan.md'],
    [{ kind: 'web', url: 'https://www.example.com/a' }, 'example.com'],
    [{ kind: 'web', url: '' }, 'Open a web page'],
    [page('', ''), 'Open an app page'],
    [page('board', ''), 'Board'],
    [page('board', 'main'), 'Board'],
    [page('board', 'problems'), 'Problems'],
    [page('gone', 'x'), 'gone'],
    [ask('desk', 'note'), 'Create a note'],
    [ask('desk', 'job'), 'Run a job'],
    [ask('desk', 'job', 'Backup'), 'Backup'],
    [ask('desk', 'job', 'B'.repeat(41)), `${'B'.repeat(39)}…`],
    [ask('desk', 'dropped'), 'Desk'],
    [ask('gone', 'note'), 'gone']
  ])('of %j is %s', (does, name) => {
    expect(suggestedName(does, ctx)).toBe(name)
  })

  it('follows the details until the user changes it, and again once it is emptied', () => {
    let a = newAction('a', page('', ''), ctx)
    a = withDoes(a, withApp(board), ctx)
    expect(a.name).toBe('Board')
    a = withDoes(a, page('board', 'problems'), ctx)
    expect(a.name).toBe('Problems')
    a = withDoes(withName(a, '  Triage ', ctx), page('board', 'solutions'), ctx)
    expect(a.name).toBe('Triage')
    a = withName(a, ' ', ctx)
    expect(a.name).toBe('Solutions')
    expect(withDoes(a, page('board', 'problems'), ctx).name).toBe('Problems')
  })
})

it('an icon or places taken back leave no key', () => {
  const a: QuickAction = { id: 'a', name: 'A', does: { kind: 'terminal' } }
  expect(withIcon(withIcon(a, '🎲'), '')).toEqual(a)
  expect(withShown(withShown(a, { default: 'hidden' }), undefined)).toEqual(a)
})

describe('the order', () => {
  const list = ['a', 'b', 'c'].map((id): QuickAction => ({ id, name: id, does: { kind: 'terminal' } }))
  it.each([
    ['a', 0, 'abc'],
    ['a', 1, 'bac'],
    ['a', 2, 'bca'],
    ['c', 0, 'cab'],
    ['c', 9, 'abc'],
    ['a', -1, 'abc'],
    ['x', 1, 'abc']
  ])('%s to %i is %s', (id, to, order) => {
    expect(moved(list, id, to).map((a) => a.id).join('')).toBe(order)
  })

  it('a drop goes by the middles of the other lines, whatever their height', () => {
    const lines = [{ top: 0, bottom: 40 }, { top: 40, bottom: 240 }, { top: 240, bottom: 280 }]
    expect([0, 100, 139, 140, 261, 400].map((y) => dropIndex(lines, 0, y))).toEqual([0, 0, 0, 1, 2, 2])
    expect([0, 19, 20, 200, 260].map((y) => dropIndex(lines, 1, y))).toEqual([0, 0, 1, 1, 2])
  })
})

describe('a typed web address', () => {
  it.each([
    ['', ''],
    [' example.com/docs ', 'https://example.com/docs'],
    ['http://example.com/', 'http://example.com/'],
    ['intranet/wiki', 'https://intranet/wiki'],
    ['localhost:3000', 'http://localhost:3000/']
  ])('%j is %j', (text, value) => {
    expect(typedAddress(text)).toEqual({ value })
  })

  it.each(['two words', 'mailto:user@example.com', 'javascript:alert(1)', '/Users/me/a.html', 'about:blank', 'file:///a.html', 'https://'])(
    '%j is refused',
    (text) => {
      expect(typedAddress(text)).toHaveProperty('refused')
    }
  )
})

describe('a typed path', () => {
  it.each([
    ['', ''],
    ['docs/plan.md', 'docs/plan.md'],
    [' ./docs//plan.md', 'docs/plan.md'],
    ['docs/../plan.md', 'plan.md'],
    ['..notes', '..notes'],
    ['.env', '.env']
  ])('%j is %j', (text, value) => {
    expect(typedPath(text)).toEqual({ value })
  })

  it.each([
    ['/etc/hosts', 'from the project’s folder'],
    ['~/a.md', 'from the project’s folder'],
    ['../a.md', 'leaves the project'],
    ['docs/../../a.md', 'leaves the project'],
    ['docs/', 'folder'],
    ['.', 'folder'],
    ['docs/..', 'folder'],
    ['docs/sub/..', 'folder']
  ])('%j is refused: %s', (text, why) => {
    const read = typedPath(text)
    expect('refused' in read && read.refused).toContain(why)
  })
})

describe('in words', () => {
  it.each<[QuickActionDoes, string, string | null]>([
    [{ kind: 'terminal' }, 'New terminal', null],
    [command('npm run dev'), 'Run a command · npm run dev', null],
    [command(''), 'Run a command', 'Write a command'],
    [{ kind: 'agent', agentId: 'claude' }, 'Start an agent · Claude', null],
    [{ kind: 'agent', agentId: '' }, 'Start an agent', 'Choose an agent'],
    [{ kind: 'agent', agentId: 'gone' }, 'Start an agent', 'gone is not among the agents'],
    [{ kind: 'file', path: '' }, 'Open a file', 'Name a file'],
    [{ kind: 'web', url: 'https://www.example.com/' }, 'Open a web page · example.com', null],
    [page('', ''), 'Open an app page', 'Choose an app'],
    [page('board', 'problems'), 'Open an app page · Board', null],
    [page('board', ''), 'Open an app page · Board', 'Choose a page'],
    [page('board', 'removed'), 'Open an app page · Board', 'Choose a page'],
    [page('harbor', 'x'), 'Open an app page', 'Harbor is disabled'],
    [page('lantern', 'x'), 'Open an app page', 'Lantern cannot run'],
    [page('gone', 'x'), 'Open an app page', 'gone is not installed'],
    [ask('desk', 'note'), 'Desk · Create a note', null],
    [ask('desk', 'job'), 'Desk · Run a job', 'Job is not chosen'],
    [ask('desk', 'job', 'Backup'), 'Desk · Run a job · Backup', null],
    [ask('desk', 'dropped'), 'Desk', 'Desk no longer offers this action'],
    [ask('shut', 'job'), 'Shut · Run a job', 'Shut is disabled'],
    [ask('lantern', 'job'), 'Lantern', 'Lantern cannot run'],
    [ask('gone', 'job'), 'gone', 'gone is not installed']
  ])('%j', (does, words, problem) => {
    expect(actionWords(does, ctx)).toEqual({ does: words, problem })
  })

  it('nothing is called gone before the lists arrive', () => {
    const unknown: ActionContext = { apps: null, agents: null }
    expect(actionWords(page('board', 'problems'), unknown).problem).toBeNull()
    expect(actionWords({ kind: 'agent', agentId: 'claude' }, unknown)).toEqual({ does: 'Start an agent · claude', problem: null })
  })

  it('a chosen detail that the app no longer lists is told, once the app has answered', () => {
    const job = ask('desk', 'job', 'Backup')
    const listed = (value: string) => ({ ok: true as const, choices: [{ value, label: 'Any' }] })
    expect(goneChoice(job, listed('other'))).toBe('Backup is no longer in the list')
    expect(goneChoice(job, listed('backup'))).toBeNull()
    expect(goneChoice(job, null)).toBeNull()
    expect(goneChoice(job, { ok: false, message: 'Desk is not running.' })).toBeNull()
    expect(goneChoice(ask('desk', 'job'), listed('other'))).toBeNull()
  })

  it('where it shows', () => {
    const tree = { groups: [{ id: 'g', name: 'G', order: 0 }], projects: [{ id: 'p', name: 'P', order: 0 }], ungroupedOrder: undefined } as unknown as PlaceTree
    expect(shownWords(undefined, tree)).toBe('Everywhere')
    expect(shownWords({ groups: { g: 'hidden', lost: 'hidden' } }, tree)).toBe('Everywhere but 1 place')
    expect(shownWords({ groups: { g: 'hidden' }, projects: { p: 'hidden' } }, tree)).toBe('Everywhere but 2 places')
    expect(shownWords({ default: 'hidden', groups: { g: 'shown' }, projects: { p: 'shown' } }, tree)).toBe('2 places')
    expect(shownWords({ default: 'hidden' }, tree)).toBe('No place chosen')
  })
})

it('every offer of Pomade starts with the details its kind asks for, unset', () => {
  expect(POMADE_OFFERS.map((o) => actionWords(o.does, ctx).problem !== null)).toEqual([false, true, true, true, true, true])
})

it('the Add menu has a group for each app that can run and offers actions, with ids no two offers share', () => {
  const twin = app('desk-job', [], { quickActions: [{ ...quickActions[0], id: 'x' }] })
  const groups = offerGroups([board, desk, shut, twin])
  expect(groups.map((g) => g.title)).toEqual(['Pomade', 'Desk', 'Desk-job'])
  expect(groups[1].offers).toEqual([
    { id: 'desk:note', title: 'Create a note', does: ask('desk', 'note') },
    { id: 'desk:job', title: 'Run a job', does: ask('desk', 'job') }
  ])
  const ids = groups.flatMap((g) => g.offers.map((o) => o.id))
  expect(new Set(ids).size).toBe(ids.length)
  expect(offerGroups(null).map((g) => g.title)).toEqual(['Pomade'])
})
