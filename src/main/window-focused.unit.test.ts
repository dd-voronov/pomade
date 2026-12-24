import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

import { followWindowFocused } from './window-focused'

describe('followWindowFocused', () => {
  it('starts as told, and tells each change once', () => {
    const win = new EventEmitter()
    const changed = vi.fn()
    const focused = followWindowFocused(win, { focused: false, changed })
    expect(focused()).toBe(false)
    win.emit('blur')
    expect(changed).not.toHaveBeenCalled()
    win.emit('focus')
    win.emit('focus')
    expect(focused()).toBe(true)
    win.emit('blur')
    expect(focused()).toBe(false)
    expect(changed.mock.calls).toEqual([[true], [false]])
  })
})
