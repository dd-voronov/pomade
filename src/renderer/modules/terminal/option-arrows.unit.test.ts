import { describe, expect, it } from 'vitest'

import { optionArrowSequence, type ArrowKey } from './option-arrows'

const key = (patch: Partial<ArrowKey>): ArrowKey => ({
  type: 'keydown',
  key: 'ArrowLeft',
  altKey: true,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...patch
})

describe('optionArrowSequence', () => {
  it('Option+Left is backward-word, Option+Right forward-word', () => {
    expect(optionArrowSequence(key({ key: 'ArrowLeft' }))).toBe('\x1bb')
    expect(optionArrowSequence(key({ key: 'ArrowRight' }))).toBe('\x1bf')
  })

  it('Option+Up / Option+Down and other keys stay with xterm', () => {
    for (const k of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'b', 'f']) {
      expect(optionArrowSequence(key({ key: k }))).toBeNull()
    }
  })

  it('an arrow without Option stays with xterm', () => {
    expect(optionArrowSequence(key({ altKey: false }))).toBeNull()
    expect(optionArrowSequence(key({ key: 'ArrowRight', altKey: false }))).toBeNull()
  })

  it('Option with another modifier stays with xterm', () => {
    for (const extra of [{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      expect(optionArrowSequence(key(extra))).toBeNull()
      expect(optionArrowSequence(key({ key: 'ArrowRight', ...extra }))).toBeNull()
    }
  })

  it('only the keydown maps; keyup and keypress pass', () => {
    expect(optionArrowSequence(key({ type: 'keyup' }))).toBeNull()
    expect(optionArrowSequence(key({ type: 'keypress' }))).toBeNull()
  })
})
