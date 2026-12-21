import { describe, expect, it } from 'vitest'

import { FILE_QUESTION, fileQuestion, PAGE_SCRIPT, tripOf } from './page-script'

it('the script parses', () => {
  expect(() => new Function(PAGE_SCRIPT)).not.toThrow()
})

it('fileQuestion reads only Pomade’s own text', () => {
  expect(fileQuestion(`${FILE_QUESTION}readwrite:a:b.txt`)).toEqual({ access: 'change', name: 'a:b.txt' })
  expect(fileQuestion(`${FILE_QUESTION}read:plan.txt`)).toEqual({ access: 'read', name: 'plan.txt' })
  expect(fileQuestion('pomade-file-0000:read:plan.txt')).toBeNull()
  expect(fileQuestion('Save?')).toBeNull()
})

describe('tripOf', () => {
  const url = 'https://quizlab.example/next'
  const asked = (reason: string, more = {}) =>
    tripOf('Page.frameRequestedNavigation', { frameId: 'F', reason, url, disposition: 'currentTab', ...more }, 'F')
  const started = (navigationType: string) => tripOf('Page.frameStartedNavigating', { frameId: 'F', navigationType, url }, 'F')

  it('the page’s own doing', () => {
    expect(asked('anchorClick')).toEqual({ url, by: 'page', kind: 'open' })
    expect(asked('formSubmissionGet')?.kind).toBe('open')
    expect(asked('formSubmissionPost')?.kind).toBe('form')
    expect(asked('reload')?.kind).toBe('reload')
  })
  it('Pomade’s', () => {
    expect(started('differentDocument')).toEqual({ url, by: 'pomade', kind: 'open' })
    expect(started('reloadBypassingCache')?.kind).toBe('reload')
    expect(started('historyDifferentDocument')?.kind).toBe('history')
  })
  it('neither a frame inside the page, nor a new window, nor another message', () => {
    expect(asked('anchorClick', { frameId: 'G' })).toBeNull()
    expect(asked('anchorClick', { disposition: 'newTab' })).toBeNull()
    expect(tripOf('Page.frameNavigated', { frameId: 'F', url }, 'F')).toBeNull()
    // Within the document: the page stays.
    expect(started('sameDocument')).toBeNull()
    expect(started('historySameDocument')).toBeNull()
  })
})
