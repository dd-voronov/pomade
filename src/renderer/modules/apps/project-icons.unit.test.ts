import { describe, expect, it } from 'vitest'

import { iconKey, libraryMarkUrl, loadIcon } from './project-icons'

describe('iconKey', () => {
  it('an emoji or library id wins over a picture, as the Projects panel draws it; none is empty', () => {
    expect(iconKey({ icon: '🚀', image: 'a.png' })).toBe('icon:🚀')
    expect(iconKey({ icon: 'lib:usecase-music' })).toBe('icon:lib:usecase-music')
    expect(iconKey({ image: '.pomade/assets/a.png' })).toBe('image:.pomade/assets/a.png')
    expect(iconKey({ icon: '', image: '' })).toBe('')
    expect(iconKey({})).toBe('')
  })
})

describe('loadIcon', () => {
  it('an emoji is a glyph; a library mark a one-colour SVG picture; an unknown mark and none are null', async () => {
    expect(await loadIcon({ icon: '🚀', image: 'a.png' })).toEqual({ kind: 'emoji', text: '🚀' })
    const mark = await loadIcon({ icon: 'lib:usecase-music' })
    expect(mark).toMatchObject({ kind: 'picture', tint: true })
    expect(mark?.kind === 'picture' && mark.url.startsWith('data:image/svg+xml,')).toBe(true)
    expect(await loadIcon({ icon: 'lib:no-such-mark' })).toBeNull()
    expect(await loadIcon({})).toBeNull()
  })
})

describe('libraryMarkUrl', () => {
  it('is a standalone SVG of the mark, drawn in currentColor', () => {
    const svg = decodeURIComponent(libraryMarkUrl('lib:usecase-music')!.slice('data:image/svg+xml,'.length))
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24">.+<\/svg>$/)
    expect(svg).toContain('currentColor')
    expect(libraryMarkUrl('lib:no-such-mark')).toBeNull()
  })
})
