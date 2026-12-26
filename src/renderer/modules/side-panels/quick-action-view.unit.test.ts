import { describe, expect, it } from 'vitest'

import type { HostedApp, QuickAction, QuickActionDoes } from '@shared/types'
import { getLibraryIcon } from '../projects-panel/icon-library'
import { actionLines, actionWords, kindIcon, projectFilePath, stripActions } from './quick-action-view'

const app = (id: string, more: Partial<HostedApp> = {}): HostedApp =>
  ({ id, name: id === 'board' ? 'Board' : id, tabViews: [{ id: 'problems', title: 'Problems', route: 'problems' }], quickActions: [], disabled: false, unavailable: null, ...more }) as HostedApp
const action = (id: string, does: QuickActionDoes, shown?: QuickAction['shown']): QuickAction => ({ id, name: id, does, ...(shown ? { shown } : {}) })
const offered = [
  { id: 'note', title: 'Create a note', action: 'overlay', route: 'note' },
  { id: 'job', title: 'Run a job', action: 'run', method: 'run', detail: { title: 'Job', choices: 'jobs' } }
] as HostedApp['quickActions']
const ask = (appId: string, id: string, label?: string): QuickActionDoes => ({
  kind: 'app-action', appId, action: id, ...(label ? { detail: { value: label.toLowerCase(), label } } : {})
})
const page = (appId: string, view = 'main'): QuickActionDoes => ({ kind: 'app-page', appId, view })

describe('stripActions', () => {
  const ids = (actions: QuickAction[], apps: HostedApp[] = [], projectId = 'site', groups = ['clients', 'work']): string[] =>
    stripActions(actions, apps, projectId, groups).map((a) => a.id)

  it('keeps the finished ones, in the stored order', () => {
    const actions = [
      action('z', { kind: 'web', url: 'https://example.com' }),
      action('unfinished', { kind: 'command', command: '' }),
      action('a', { kind: 'terminal' })
    ]
    expect(ids(actions)).toEqual(['z', 'a'])
  })

  it('leaves out an app that is disabled or not installed, and keeps one that cannot run now', () => {
    const actions = [action('on', page('board')), action('off', page('off')), action('gone', page('gone')), action('broken', page('broken'))]
    const apps = [app('board'), app('off', { disabled: true, unavailable: 'disabled' }), app('broken', { unavailable: 'no entry' })]
    expect(ids(actions, apps)).toEqual(['on', 'broken'])
  })

  it("an app's action: only while the app offers it, and with the detail it asks for", () => {
    const actions = [
      action('note', ask('desk', 'note')),
      action('dropped', ask('desk', 'dropped')),
      action('no-job', ask('desk', 'job')),
      action('job', ask('desk', 'job', 'Backup')),
      action('off', ask('off', 'note')),
      action('gone', ask('gone', 'note')),
      action('broken', ask('broken', 'note'))
    ]
    const apps = [app('desk', { quickActions: offered }), app('off', { quickActions: offered, disabled: true, unavailable: 'disabled' }), app('broken', { unavailable: 'no entry' })]
    expect(ids(actions, apps)).toEqual(['note', 'job', 'broken'])
  })

  it("resolves where one shows as an app's icon: the project, then the nearest group, then the default", () => {
    const terminal: QuickActionDoes = { kind: 'terminal' }
    const actions = [
      action('only-work', terminal, { default: 'hidden', groups: { work: 'shown' } }),
      action('not-clients', terminal, { groups: { work: 'shown', clients: 'hidden' } }),
      action('only-site', terminal, { default: 'hidden', groups: { clients: 'hidden' }, projects: { site: 'shown' } })
    ]
    expect(ids(actions)).toEqual(['only-work', 'only-site'])
    expect(ids(actions, [], 'other', [])).toEqual(['not-clients'])
  })
})

describe('what a button says', () => {
  const said = (name: string, does: QuickActionDoes): string[] => actionLines(name, actionWords(does, [app('board'), app('desk', { quickActions: offered })], { nora: 'Nora' }))

  it.each<[string, QuickActionDoes, string[]]>([
    ['Terminal', { kind: 'terminal' }, ['Terminal', 'New terminal']],
    ['new terminal ', { kind: 'terminal' }, ['new terminal']],
    ['Dev server', { kind: 'command', command: 'npm run dev' }, ['Dev server', 'Run a command · npm run dev']],
    ['npm run dev', { kind: 'command', command: 'npm run dev' }, ['npm run dev', 'Run a command']],
    ['Review', { kind: 'agent', agentId: 'nora' }, ['Review', 'Start an agent · Nora']],
    ['Review', { kind: 'agent', agentId: 'max' }, ['Review', 'Start an agent · max']],
    ['Plan', { kind: 'file', path: 'docs/plan.md' }, ['Plan', 'Open a file · docs/plan.md']],
    ['Site', { kind: 'web', url: 'example.com' }, ['Site', 'Open a web page · example.com']],
    ['Problems', page('board', 'problems'), ['Problems', 'Open an app page · Board']],
    ['Issues', page('board', 'problems'), ['Issues', 'Open an app page · Board · Problems']],
    ['Work', page('board'), ['Work', 'Open an app page · Board']],
    ['Jot', ask('desk', 'note'), ['Jot', 'desk · Create a note']],
    ['Backup', ask('desk', 'job', 'Backup'), ['Backup', 'desk · Run a job']],
    ['Nightly', ask('desk', 'job', 'Backup'), ['Nightly', 'desk · Run a job · Backup']],
    ['Jot', ask('desk', 'dropped'), ['Jot', 'desk']],
    ['', { kind: 'terminal' }, ['New terminal']]
  ])('%j', (name, does, lines) => {
    expect(said(name, does)).toEqual(lines)
  })
})

it("every kind but an app's has an icon of the library", () => {
  for (const kind of ['terminal', 'command', 'agent', 'file', 'web'] as const) expect(getLibraryIcon(kindIcon(kind)), kind).toBeDefined()
  expect([kindIcon('app-page'), kindIcon('app-action')]).toEqual([undefined, undefined])
})

describe('projectFilePath', () => {
  it.each([
    ['Projects/site', 'docs/plan.md', 'Projects/site/docs/plan.md'],
    ['', 'docs/plan.md', 'docs/plan.md'],
    ['Projects/site', ' ./docs//plan.md ', 'Projects/site/docs/plan.md'],
    ['Projects/site', 'docs/../plan.md', 'Projects/site/plan.md'],
    ['Projects/site', '/etc/hosts', 'Projects/site/etc/hosts'],
    ['Projects/site', '../other/plan.md', null],
    ['Projects/site', 'docs/../../other/plan.md', null],
    ['', '../plan.md', null],
    ['Projects/site', '.', null]
  ])('%j + %j', (root, path, expected) => {
    expect(projectFilePath(root, path)).toBe(expected)
  })
})
