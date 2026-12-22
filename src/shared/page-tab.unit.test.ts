// T-366 — one tab that moves between a local html file and the web.

import { describe, expect, it } from 'vitest'

import { isHtmlTab, showsPage, tabShowing } from './page-tab'
import type { BrowserTab, DocTab } from './types'

const web: BrowserTab = { id: 't', projectId: 'p', kind: 'browser', url: 'https://example.com/a', title: 'A', color: 'teal', attention: true }
const doc: DocTab = { id: 't', projectId: 'p', kind: 'doc', path: 'r/may.html', title: 'may.html', mode: 'rendered', dirty: true, symlink: true }

describe('tabShowing', () => {
  it('a browser tab on a file becomes that file’s tab, under its id, colour and mark', () => {
    expect(tabShowing(web, { kind: 'file', path: 'r/may.html', suffix: '#costs' })).toEqual({
      id: 't', projectId: 'p', color: 'teal', attention: true,
      kind: 'doc', path: 'r/may.html', title: 'may.html', mode: 'rendered', dirty: false, pageSuffix: '#costs'
    })
  })

  it('a file’s tab on the web keeps nothing of the file', () => {
    expect(tabShowing(doc, { kind: 'web', url: 'https://example.com/a' })).toEqual({
      id: 't', projectId: 'p', kind: 'browser', url: 'https://example.com/a', title: 'example.com'
    })
  })

  it('the session chosen for a file’s comments does not go along to a web page', () => {
    const commentsTo = { kind: 'new' as const, agentId: 'claude' }
    expect(tabShowing({ ...doc, commentsTo }, { kind: 'web', url: 'http://localhost:5173/' })).not.toHaveProperty('commentsTo')
  })

  it('another file is another tab state; the same file keeps its own', () => {
    expect(tabShowing(doc, { kind: 'file', path: 'r/june.html', suffix: '' })).toEqual({
      id: 't', projectId: 'p', kind: 'doc', path: 'r/june.html', title: 'june.html', mode: 'rendered', dirty: false
    })
    expect(tabShowing(doc, { kind: 'file', path: 'r/may.html', suffix: '' })).toBe(doc)
    const at = tabShowing(doc, { kind: 'file', path: 'r/may.html', suffix: '#b' })
    expect(at).toEqual({ ...doc, pageSuffix: '#b' })
    expect(tabShowing(at, { kind: 'file', path: 'r/may.html', suffix: '' })).toEqual(doc)
  })

  it('on the web the title stays within a site and is dropped for another', () => {
    expect(tabShowing(web, { kind: 'web', url: 'https://example.com/b' })).toMatchObject({ title: 'A' })
    expect(tabShowing(web, { kind: 'web', url: 'https://example.org/' })).toMatchObject({ title: 'example.org' })
    expect(tabShowing(web, { kind: 'web', url: 'about:blank' })).toMatchObject({ url: '', title: 'New tab' })
    expect(tabShowing(web, { kind: 'web', url: web.url })).toBe(web)
  })

  it('the icon’s address stays within a site and is dropped for another', () => {
    const iconed = { ...web, iconUrl: 'https://example.com/i.png' }
    expect(tabShowing(iconed, { kind: 'web', url: 'https://example.com/b' })).toMatchObject({ iconUrl: iconed.iconUrl })
    expect(tabShowing(iconed, { kind: 'web', url: 'https://other.example/' })).not.toHaveProperty('iconUrl')
    expect(tabShowing(iconed, { kind: 'file', path: 'r/may.html', suffix: '' })).not.toHaveProperty('iconUrl')
  })
})

describe('what shows a page', () => {
  it('an html file in Rendered and any browser tab', () => {
    expect(showsPage(doc)).toBe(true)
    expect(showsPage(web)).toBe(true)
    expect(showsPage({ ...doc, mode: 'raw' })).toBe(false)
    expect(showsPage({ ...doc, path: 'r/may.md' })).toBe(false)
  })

  it('an earlier version of an html file is only text', () => {
    const version = { source: { kind: 'draft' as const, id: 'd', at: 1 }, label: 'draft' }
    expect(isHtmlTab({ ...doc, version } as DocTab)).toBe(false)
  })
})
