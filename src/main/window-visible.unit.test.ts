import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

import { followWindowVisible } from './window-visible'

function follow(occlusion: boolean): { win: EventEmitter; changed: ReturnType<typeof vi.fn>; visible: () => boolean } {
  const win = new EventEmitter()
  const changed = vi.fn()
  return { win, changed, visible: followWindowVisible(win, { occlusion, changed }) }
}

describe('followWindowVisible', () => {
  it('starts visible, and tells each change once', () => {
    const { win, changed, visible } = follow(true)
    expect(visible()).toBe(true)
    win.emit('show')
    expect(changed).not.toHaveBeenCalled()
    win.emit('hide')
    win.emit('hide')
    expect(visible()).toBe(false)
    win.emit('show')
    expect(changed.mock.calls).toEqual([[false], [true]])
  })

  it('a minimized window covered besides is visible only once both are over', () => {
    const { win, changed, visible } = follow(true)
    win.emit('minimize')
    win.emit('hide')
    win.emit('restore')
    expect(visible()).toBe(false)
    win.emit('show')
    expect(changed.mock.calls).toEqual([[false], [true]])
  })

  it('without occlusion only minimizing counts', () => {
    const { win, changed } = follow(false)
    win.emit('hide')
    expect(changed).not.toHaveBeenCalled()
    win.emit('minimize')
    expect(changed.mock.calls).toEqual([[false]])
  })
})
