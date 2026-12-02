import { describe, expect, it } from 'vitest'

import { readCommandOrigin } from './command-origin'

describe('a command origin', () => {
  it('is the tab id and the project id', () => {
    expect(readCommandOrigin({ tabId: 't1', projectId: 'p1' })).toEqual({ tabId: 't1', projectId: 'p1' })
    expect(readCommandOrigin({ appId: 'hello', key: 'k', role: 'command', tabId: 't1', projectId: '__workspace__' })).toEqual({
      tabId: 't1',
      projectId: '__workspace__'
    })
  })
  it('keeps a tab id without a usable project id', () => {
    expect(readCommandOrigin({ tabId: 't1' })).toEqual({ tabId: 't1' })
    expect(readCommandOrigin({ tabId: 't1', projectId: '' })).toEqual({ tabId: 't1' })
    expect(readCommandOrigin({ tabId: 't1', projectId: 7 })).toEqual({ tabId: 't1' })
  })
  it('is none without a usable tab id', () => {
    expect(readCommandOrigin(undefined)).toBeUndefined()
    expect(readCommandOrigin(null)).toBeUndefined()
    expect(readCommandOrigin('t1')).toBeUndefined()
    expect(readCommandOrigin({ projectId: 'p1' })).toBeUndefined()
    expect(readCommandOrigin({ tabId: '', projectId: 'p1' })).toBeUndefined()
    expect(readCommandOrigin({ tabId: 42 })).toBeUndefined()
    expect(readCommandOrigin({ tabId: 'x'.repeat(201) })).toBeUndefined()
  })
})
