import { describe, expect, it } from 'vitest'

import type { Project } from '@shared/types'

import {
  admitToast,
  appendNotice,
  commandProject,
  NOTICES_MAX,
  noticeActionLabel,
  noticeProject,
  projectLabel,
  selectOnClick,
  unreadCounts,
  withoutNotices,
  withPostingProject,
  toastRunsAction,
  noticeWithKey,
  repeatsNotice,
  withdrawn,
  type Notice,
  type NoticeToast
} from './notice-model'

const n = (id: string, source = 'runner', read = false, projectId = 'alpha'): Notice => ({ id, source, title: id, projectId, postedAt: 0, read })

describe('notice list', () => {
  it('appends, keeping the newest NOTICES_MAX', () => {
    let list: Notice[] = []
    for (let i = 0; i < NOTICES_MAX + 3; i++) list = appendNotice(list, n(`n${i}`))
    expect(list).toHaveLength(NOTICES_MAX)
    expect(list[0]!.id).toBe('n3')
    expect(list[list.length - 1]!.id).toBe(`n${NOTICES_MAX + 2}`)
  })
  it('counts the unread, from unmuted and from muted sources', () => {
    expect(unreadCounts([n('a'), n('b', 'x', true), n('c')])).toEqual({ unmuted: 2, muted: 0 })
    expect(unreadCounts([n('a'), n('b', 'git'), n('c'), n('d', 'git', true)], ['git'])).toEqual({ unmuted: 2, muted: 1 })
  })
})

describe('toasts', () => {
  it('a notice gets its own toast', () => {
    expect(admitToast([], n('a'), 't1')).toEqual([{ id: 't1', source: 'runner', noticeId: 'a', earlier: [], seq: 0 }])
  })
  it('a burst from one source is one toast showing the newest, counting the rest', () => {
    let toasts = admitToast([], n('a'), 't1')
    toasts = admitToast(toasts, n('x', 'git'), 't2')
    for (const id of ['b', 'c', 'd', 'e', 'f']) toasts = admitToast(toasts, n(id), `t-${id}`)
    expect(toasts).toEqual([
      { id: 't1', source: 'runner', noticeId: 'f', earlier: ['a', 'b', 'c', 'd', 'e'], seq: 5 },
      { id: 't2', source: 'git', noticeId: 'x', earlier: [], seq: 0 }
    ])
  })
  it('a muted source gets no toast', () => {
    expect(admitToast([], n('a', 'git'), 't1', ['git'])).toEqual([])
  })
})

describe('the posting project', () => {
  it('an action without a project belongs to the one it was posted from', () => {
    expect(withPostingProject({ kind: 'openApp', route: 'roadmap' }, 'gamma')).toEqual({ kind: 'openApp', route: 'roadmap', projectId: 'gamma' })
    expect(withPostingProject({ kind: 'openFile', path: 'a.md' }, 'gamma')).toEqual({ kind: 'openFile', path: 'a.md', projectId: 'gamma' })
  })
  it('a named project stays; no action stays none', () => {
    expect(withPostingProject({ kind: 'openTerminal', cwd: 'x', projectId: 'beta' }, 'gamma')).toEqual({ kind: 'openTerminal', cwd: 'x', projectId: 'beta' })
    expect(withPostingProject(undefined, 'gamma')).toBeUndefined()
  })
  it("an app's page: a tab gets the posting project, unless it names its own; a screen has none", () => {
    expect(withPostingProject({ kind: 'openPage', page: { tab: { key: 's1', route: 'session/1' } } }, 'gamma')).toEqual({
      kind: 'openPage',
      page: { tab: { key: 's1', route: 'session/1', projectId: 'gamma' } }
    })
    const named = { kind: 'openPage', page: { tab: { key: 's1', projectId: 'beta' } } } as const
    expect(withPostingProject(named, 'gamma')).toBe(named)
    const screen = { kind: 'openPage', page: { screen: { screen: 'crew' } } } as const
    expect(withPostingProject(screen, 'gamma')).toBe(screen)
    expect([noticeProject(named, 'gamma'), noticeProject(screen, 'gamma')]).toEqual(['beta', 'gamma'])
  })
})

describe('a notice\'s project', () => {
  it('is the project its action names, else the one it was posted from', () => {
    expect(noticeProject({ kind: 'openApp', projectId: 'beta' }, 'gamma')).toBe('beta')
    expect(noticeProject({ kind: 'openApp' }, 'gamma')).toBe('gamma')
    expect(noticeProject(undefined, 'gamma')).toBe('gamma')
  })
  it('shows as the project\'s name; the Workspace project as "Workspace"; an unknown or missing project as nothing', () => {
    const projects = [{ id: 'p1', name: 'Gamma' }] as Project[]
    expect(projectLabel('p1', projects)).toBe('Gamma')
    expect(projectLabel('__workspace__', projects)).toBe('Workspace')
    expect(projectLabel('gone', projects)).toBeNull()
    expect(projectLabel(undefined, projects)).toBeNull()
  })
})

describe("a command's notice", () => {
  const tabs = {
    alpha: [{ id: 'doc1', kind: 'doc' as const }, { id: 'term1', kind: 'terminal' as const }],
    beta: [{ id: 'agent1', kind: 'agent' as const }, { id: 'att1', kind: 'attached' as const }],
    __workspace__: [{ id: 'term2', kind: 'terminal' as const }]
  }
  const projects = [{ id: 'alpha' }, { id: 'beta' }, { id: 'gamma' }]
  it('belongs to the project holding its terminal or agent tab now, whatever project the tab was opened in', () => {
    expect(commandProject({ tabId: 'term1', projectId: 'alpha' }, tabs, projects)).toBe('alpha')
    expect(commandProject({ tabId: 'term1', projectId: 'gamma' }, tabs, projects)).toBe('alpha')
    expect(commandProject({ tabId: 'agent1' }, tabs, projects)).toBe('beta')
    expect(commandProject({ tabId: 'term2', projectId: 'alpha' }, tabs, projects)).toBe('__workspace__')
  })
  it('belongs to the Workspace project when its tab is not a terminal or agent tab', () => {
    expect(commandProject({ tabId: 'att1', projectId: 'beta' }, tabs, projects)).toBe('__workspace__')
    expect(commandProject({ tabId: 'doc1', projectId: 'alpha' }, tabs, projects)).toBe('__workspace__')
  })
  it('falls back to the project its tab was opened in when Pomade holds no such tab, if that project exists', () => {
    expect(commandProject({ tabId: 'gone', projectId: 'gamma' }, tabs, projects)).toBe('gamma')
    expect(commandProject({ tabId: 'gone', projectId: '__workspace__' }, tabs, projects)).toBe('__workspace__')
    expect(commandProject({ tabId: 'gone', projectId: 'removed' }, tabs, projects)).toBe('__workspace__')
    expect(commandProject({ tabId: 'gone' }, tabs, projects)).toBe('__workspace__')
  })
  it('belongs to the Workspace project without an origin', () => {
    expect(commandProject(undefined, tabs, projects)).toBe('__workspace__')
  })
})

describe('a toast click', () => {
  const open = { kind: 'openTerminal' as const, cwd: 'x' }
  it('runs the action of a notice that belongs to the project in front', () => {
    expect(toastRunsAction({ action: open, projectId: 'alpha' }, 'alpha')).toBe(true)
    expect(toastRunsAction({ action: open, projectId: '__workspace__' }, '__workspace__')).toBe(true)
  })
  it('runs nothing for a notice without an action', () => {
    expect(toastRunsAction({ projectId: 'alpha' }, 'alpha')).toBe(false)
  })
  it("runs nothing for another project's notice, the Workspace project's included", () => {
    expect(toastRunsAction({ action: open, projectId: 'beta' }, 'alpha')).toBe(false)
    expect(toastRunsAction({ action: open, projectId: '__workspace__' }, 'alpha')).toBe(false)
    expect(toastRunsAction({ action: open, projectId: 'alpha' }, '__workspace__')).toBe(false)
  })
})

describe('a Reveal in Finder notice', () => {
  const reveal = { kind: 'revealInFinder' as const, path: '/Users/me/Downloads/report.pdf' }
  it('runs from any project: it opens nothing in one', () => {
    expect(toastRunsAction({ action: reveal, projectId: '__workspace__' }, 'alpha')).toBe(true)
    expect(toastRunsAction({ action: reveal, projectId: '__workspace__' }, '__workspace__')).toBe(true)
  })
  it('belongs to the project it was posted from, and keeps its action as it is', () => {
    expect(noticeProject(reveal, '__workspace__')).toBe('__workspace__')
    expect(withPostingProject(reveal, 'alpha')).toBe(reveal)
  })
  it('shows its words; an action that opens a tab shows none', () => {
    expect(noticeActionLabel(reveal)).toBe('Reveal in Finder')
    expect(noticeActionLabel({ kind: 'openFile', path: 'a.md' })).toBeNull()
    expect(noticeActionLabel(undefined)).toBeNull()
  })
})

describe('deleting notices', () => {
  it('removes the notices and a toast showing one of them', () => {
    const toasts = [
      { id: 't1', source: 'runner', noticeId: 'b', earlier: ['a'], seq: 1 },
      { id: 't2', source: 'git', noticeId: 'c', earlier: [], seq: 0 }
    ]
    expect(withoutNotices([n('a'), n('b'), n('c', 'git')], toasts, ['a', 'b'])).toEqual({ notices: [n('c', 'git')], toasts: [toasts[1]] })
  })
})

describe('a notice with a key (T-383)', () => {
  const toast = (noticeId: string, earlier: string[] = [], source = 'runner'): NoticeToast => ({ id: `t-${source}`, source, noticeId, earlier, seq: 3 })

  it('is found by its source and key together', () => {
    const list = [n('plain'), { ...n('a'), key: 'k' }, { ...n('b', 'git'), key: 'k' }]
    expect(noticeWithKey(list, 'runner', 'k')?.id).toBe('a')
    expect(noticeWithKey(list, 'git', 'k')?.id).toBe('b')
    expect(noticeWithKey(list, 'planner', 'k')).toBeUndefined()
    expect(noticeWithKey(list, 'runner', undefined)).toBeUndefined()
  })
  it('repeats itself with the same title, body and action; read or not, wherever a frame posts it from', () => {
    const posted: Notice = { ...n('a', 'runner', true, 'beta'), body: 'b', action: { kind: 'openApp', route: 'r', projectId: 'beta' } }
    expect(repeatsNotice(posted, { title: 'a', body: 'b', action: { kind: 'openApp', route: 'r', projectId: 'beta' } })).toBe(true)
    expect(repeatsNotice(posted, { title: 'a', body: 'b', action: { kind: 'openApp', route: 'r' } })).toBe(true)
    expect(repeatsNotice(posted, { title: 'a2', body: 'b', action: posted.action })).toBe(false)
    expect(repeatsNotice(posted, { title: 'a', action: posted.action })).toBe(false)
    expect(repeatsNotice(posted, { title: 'a', body: 'b' })).toBe(false)
    expect(repeatsNotice(posted, { title: 'a', body: 'b', action: { kind: 'openApp', route: 'r2', projectId: 'beta' } })).toBe(false)
    expect(repeatsNotice(posted, { title: 'a', body: 'b', action: { kind: 'openApp', route: 'r', projectId: 'alpha' } })).toBe(false)
  })
  it('replaced, it moves to the end of the list, and its burst counts it once', () => {
    expect(appendNotice([n('a'), n('b')], { ...n('a'), title: 'new' }).map((x) => x.title)).toEqual(['b', 'new'])
    expect(admitToast([toast('c', ['a', 'b'])], n('a'), 'x')).toEqual([{ ...toast('a', ['b', 'c']), seq: 4 }])
    expect(admitToast([toast('a', ['b'])], n('a'), 'x')).toEqual([{ ...toast('a', ['b']), seq: 4 }])
  })
  it('withdrawn, it leaves the list and the count of its burst; a toast that shows it goes back to the one before', () => {
    const list = [n('a'), n('b'), n('c'), n('x', 'git')]
    const git = toast('x', [], 'git')
    expect(withdrawn(list, [toast('c', ['a', 'b']), git], 'a')).toEqual({ notices: list.slice(1), toasts: [toast('c', ['b']), git] })
    expect(withdrawn(list, [toast('c', ['a', 'b']), git], 'c').toasts).toEqual([{ ...toast('b', ['a']), seq: 4 }, git])
    expect(withdrawn(list, [toast('c'), git], 'c').toasts).toEqual([git])
  })
  it('a toast never goes back to a notice deleted meanwhile', () => {
    expect(withdrawn([n('a'), n('c')], [toast('c', ['a', 'b'])], 'c').toasts).toEqual([{ ...toast('a'), seq: 4 }])
    expect(withdrawn([n('c')], [toast('c', ['a', 'b'])], 'c').toasts).toEqual([])
  })
})

describe('panel selection', () => {
  const order = ['e', 'd', 'c', 'b', 'a']
  const none = { ids: [], anchor: null }
  it('a plain click is no selection click', () => {
    expect(selectOnClick({ ids: ['d'], anchor: 'd' }, 'c', order, { cmd: false, shift: false })).toBeNull()
  })
  it('Cmd toggles a row and moves the anchor', () => {
    const one = selectOnClick(none, 'd', order, { cmd: true, shift: false })!
    expect(one).toEqual({ ids: ['d'], anchor: 'd' })
    const two = selectOnClick(one, 'b', order, { cmd: true, shift: false })!
    expect(two).toEqual({ ids: ['d', 'b'], anchor: 'b' })
    expect(selectOnClick(two, 'd', order, { cmd: true, shift: false })).toEqual({ ids: ['b'], anchor: 'd' })
  })
  it('Shift selects the range from the anchor, either way; Cmd+Shift adds it', () => {
    expect(selectOnClick({ ids: ['d'], anchor: 'd' }, 'b', order, { cmd: false, shift: true })).toEqual({ ids: ['d', 'c', 'b'], anchor: 'd' })
    expect(selectOnClick({ ids: ['b'], anchor: 'b' }, 'e', order, { cmd: false, shift: true })).toEqual({ ids: ['e', 'd', 'c', 'b'], anchor: 'b' })
    expect(selectOnClick({ ids: ['a'], anchor: 'c' }, 'd', order, { cmd: true, shift: true })).toEqual({ ids: ['a', 'd', 'c'], anchor: 'c' })
    expect(selectOnClick(none, 'c', order, { cmd: false, shift: true })).toEqual({ ids: ['c'], anchor: 'c' })
  })
})
