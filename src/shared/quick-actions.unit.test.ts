import { describe, expect, it } from 'vitest'

import { isFinished, quickActionsFrom } from './quick-actions'

const terminal = { id: 'a', name: 'Terminal', does: { kind: 'terminal' } }

describe('quickActionsFrom', () => {
  it.each([undefined, null, {}, 'x'])('%j is no list', (raw) => {
    expect(quickActionsFrom(raw)).toEqual([])
  })

  it('keeps the valid ones in order and drops the rest', () => {
    const page = { id: 'b', name: 'Problems', icon: '🧩', does: { kind: 'app-page', appId: 'pomade-board', view: '' }, shown: { default: 'hidden' } }
    const run = { id: 'c', name: 'Backup', does: { kind: 'app-action', appId: 'r', action: 'run', detail: { value: '1', label: 'Backup' } } }
    const raw = [
      terminal,
      { ...terminal, name: 'same id' },
      page,
      run,
      null,
      { ...terminal, id: 'd', does: { kind: 'later' } },
      { ...terminal, id: 'e', does: { kind: 'command' } },
      { ...terminal, id: 'f', does: { kind: 'toString' } },
      { ...terminal, id: 'g', icon: 3 },
      { ...terminal, id: 'h', shown: 'x' },
      { ...run, id: 'i', does: { ...run.does, detail: 'x' } },
      { id: 'j', does: terminal.does }
    ]
    expect(quickActionsFrom(raw)).toEqual([terminal, page, run])
  })
})

describe('isFinished', () => {
  it('needs every detail of its kind', () => {
    expect(isFinished({ kind: 'terminal' })).toBe(true)
    expect(isFinished({ kind: 'command', command: ' ' })).toBe(false)
    expect(isFinished({ kind: 'command', command: 'npm test' })).toBe(true)
    expect(isFinished({ kind: 'app-page', appId: 'b', view: '' })).toBe(false)
    expect(isFinished({ kind: 'app-page', appId: 'b', view: 'main' })).toBe(true)
  })
})
