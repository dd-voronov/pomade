import { describe, expect, it } from 'vitest'

import type { AgentPageInput } from '../../../shared/agent-pages'
import { followRefusals, type Refusal } from './page-refusals'

const pointer = (type: 'move' | 'down' | 'up'): AgentPageInput => ({ kind: 'pointer', type, x: 1, y: 1, button: 'left', clickCount: 1, modifiers: 0 })
const key = (type: 'down' | 'up'): AgentPageInput => ({ kind: 'key', type, key: 'a', code: 'KeyA', keyCode: 65, modifiers: 0 })
const failed = { ok: false, text: 'Pomade could not note this.' } as const

function line(): { shown: () => Refusal | null; follow: ReturnType<typeof followRefusals> } {
  let now: Refusal | null = null
  return { shown: () => now, follow: followRefusals((refusal) => (now = refusal)) }
}

describe('what a failed input says', () => {
  it.each<[string, AgentPageInput]>([
    ['a press', pointer('down')],
    ['a release', pointer('up')],
    ['a move', pointer('move')],
    ['a key', key('down')],
    ['a key let go', key('up')],
    ['the wheel', { kind: 'wheel', x: 1, y: 1, deltaX: 0, deltaY: 9, modifiers: 0 }],
    ['Reload', { kind: 'go', go: 'reload' }],
    ['an address', { kind: 'open', url: 'shop.example' }],
    ['a choice of page', { kind: 'page', page: 2 }]
  ])('%s that failed says why', (_name, input) => {
    const { shown, follow } = line()
    follow(input)(failed)
    expect(shown()).toEqual({ text: failed.text })
  })

  it('stays through the release and moves after it, and goes with the next thing done', () => {
    const { shown, follow } = line()
    follow(pointer('down'))(failed)
    follow(pointer('up'))({ ok: true })
    follow(pointer('move'))({ ok: true })
    expect(shown()).toEqual({ text: failed.text })
    follow(key('down'))({ ok: true })
    expect(shown()).toBeNull()
  })

  it('a late answer does not undo what a newer input said', () => {
    const { shown, follow } = line()
    const reload = follow({ kind: 'go', go: 'reload' })
    follow({ kind: 'open', url: '192.168.1.1' })(failed)
    reload({ ok: true })
    expect(shown()).toEqual({ text: failed.text })
  })

  it('offers http for the typed address alone', () => {
    const { shown, follow } = line()
    follow({ kind: 'open', url: 'old.example' })({ ...failed, http: true })
    expect(shown()).toEqual({ text: failed.text, http: 'old.example' })
  })
})
