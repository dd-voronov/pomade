import { describe, expect, it } from 'vitest'

import { normalizeHref, pathOfTarget } from './href'

describe('normalizeHref', () => {
  it('passes http(s) through as a URL', () => {
    expect(normalizeHref('https://example.com/a?b=1#c')).toEqual({ kind: 'url', url: 'https://example.com/a?b=1#c' })
  })
  it('keeps relative paths as written, minus query/fragment, percent-decoded', () => {
    expect(normalizeHref('../../jobs/x/match.md')).toEqual({ kind: 'path', path: '../../jobs/x/match.md' })
    expect(normalizeHref('notes/my%20note.md#Section')).toEqual({ kind: 'path', path: 'notes/my note.md' })
    expect(normalizeHref('a.md?raw=1')).toEqual({ kind: 'path', path: 'a.md' })
  })
  it('unwraps <…> destinations (which may hold spaces)', () => {
    expect(normalizeHref('<my note.md>')).toEqual({ kind: 'path', path: 'my note.md' })
  })
  it('turns file:// into its decoded absolute path; a remote host is not local', () => {
    expect(normalizeHref('file:///Users/me/My%20Docs/x.md')).toEqual({ kind: 'path', path: '/Users/me/My Docs/x.md' })
    expect(normalizeHref('file://localhost/tmp/x.md')).toEqual({ kind: 'path', path: '/tmp/x.md' })
    expect(normalizeHref('file://server/share/x.md')).toBeNull()
  })
  it('rejects pure anchors, empty hrefs and other schemes', () => {
    expect(normalizeHref('#heading')).toBeNull()
    expect(normalizeHref('')).toBeNull()
    expect(normalizeHref('mailto:a@b.c')).toBeNull()
    expect(normalizeHref('obsidian://open?vault=x')).toBeNull()
  })
  it('keeps a literal % that is not an escape', () => {
    expect(normalizeHref('100%done.md')).toEqual({ kind: 'path', path: '100%done.md' })
  })
})

it('pathOfTarget answers paths only', () => {
  expect(['a%20b.png', 'https://x.test/a.png', '#top'].map(pathOfTarget)).toEqual(['a b.png', null, null])
})
