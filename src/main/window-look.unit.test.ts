import { describe, expect, it, vi } from 'vitest'

import { defaultBackground, withLayer, type ThemeBackgrounds } from '@shared/theme-backgrounds'
import { THEMES } from '@shared/themes'
import { showWindowLook, windowLook } from './window-look'

const through: ThemeBackgrounds = { espresso: withLayer(defaultBackground('espresso'), 'seeThrough', true) }
const clear = { backgroundColor: '#00000000', vibrancy: 'under-window' }

describe('windowLook', () => {
  it("is the theme's own colour and an ordinary window at every default", () => {
    for (const { id, seed } of THEMES) {
      expect(windowLook({ theme: id, themeBackgrounds: {} }, false), id).toEqual({ backgroundColor: seed.bg })
    }
  })
  it('is the window material while the theme in use is see-through, and only then', () => {
    expect(windowLook({ theme: 'espresso', themeBackgrounds: through }, false)).toEqual(clear)
    expect(windowLook({ theme: 'paper', themeBackgrounds: through }, false)).toEqual({ backgroundColor: '#f8f2e7' })
  })
  it('stays opaque where it must, a test window for one', () => {
    expect(windowLook({ theme: 'espresso', themeBackgrounds: through }, true)).toEqual({ backgroundColor: '#1f1814' })
  })
})

describe('showWindowLook', () => {
  const win = (): { setBackgroundColor: ReturnType<typeof vi.fn<(c: string) => void>>; setVibrancy: ReturnType<typeof vi.fn<(v: unknown) => void>> } => ({
    setBackgroundColor: vi.fn<(c: string) => void>(),
    setVibrancy: vi.fn<(v: unknown) => void>()
  })
  const paper = { backgroundColor: '#f8f2e7' }
  const seen = { backgroundColor: '#00000000', vibrancy: 'under-window' } as const

  it('never touches the material between two ordinary themes', () => {
    const w = win()
    showWindowLook(w, { backgroundColor: '#1f1814' }, paper)
    expect(w.setVibrancy).not.toHaveBeenCalled()
    expect(w.setBackgroundColor.mock.calls).toEqual([['#1f1814']])
  })
  it('puts the material on and takes it off again', () => {
    const w = win()
    showWindowLook(w, seen, paper)
    showWindowLook(w, paper, seen)
    expect(w.setVibrancy.mock.calls).toEqual([['under-window'], [null]])
    expect(w.setBackgroundColor.mock.calls).toEqual([['#00000000'], ['#f8f2e7']])
  })
  it('does nothing when the look stays', () => {
    const w = win()
    showWindowLook(w, paper, { ...paper })
    expect(w.setVibrancy).not.toHaveBeenCalled()
    expect(w.setBackgroundColor).not.toHaveBeenCalled()
  })
})
