import { beforeEach, describe, expect, it } from 'vitest'

import { screenFrameId, useScreenStore } from './screen-store'

describe('screen store', () => {
  beforeEach(() => useScreenStore.setState({ frames: [], shown: null }))
  const s = () => useScreenStore.getState()

  it('one frame per (app, screen, key); a new frame opens at its route, else ""', () => {
    s().open('crew', 'first-mate', 'g1', undefined)
    s().open('crew', 'first-mate', undefined, 'card/3')
    expect(s().frames).toEqual([
      { id: 'crew/first-mate/g1', appId: 'crew', screen: 'first-mate', key: 'g1', route: '' },
      { id: 'crew/first-mate/', appId: 'crew', screen: 'first-mate', route: 'card/3' }
    ])
    expect(s().shown).toBe(screenFrameId('crew', 'first-mate', undefined))
  })

  it('a kept frame comes back as it was; only a given, different route moves it', () => {
    s().open('crew', 'first-mate', 'g1', 'a')
    const kept = s().frames
    s().leave()
    expect(s().shown).toBeNull()
    s().open('crew', 'first-mate', 'g1', undefined)
    s().open('crew', 'first-mate', 'g1', 'a')
    expect(s().frames).toBe(kept)
    expect(s().shown).toBe('crew/first-mate/g1')
    s().open('crew', 'first-mate', 'g1', 'b')
    expect(s().frames).toEqual([{ ...kept[0], route: 'b' }])
  })

  it('close drops the frame, and the project comes back only when it was in front', () => {
    s().open('crew', 'first-mate', 'g1', undefined)
    s().open('crew', 'first-mate', 'g2', undefined)
    s().close('crew/first-mate/g1')
    expect(s().frames.map((f) => f.id)).toEqual(['crew/first-mate/g2'])
    expect(s().shown).toBe('crew/first-mate/g2')
    s().close('crew/first-mate/g2')
    expect(s()).toMatchObject({ frames: [], shown: null })
    s().close('nope')
    expect(s().frames).toEqual([])
  })
})
