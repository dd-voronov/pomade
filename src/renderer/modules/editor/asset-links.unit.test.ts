// The links to assets (shared/assets.ts), against what reads them: a markdown parser and the Editor's resolver.

import { fromMarkdown } from 'mdast-util-from-markdown'
import { toMarkdown } from 'mdast-util-to-markdown'
import { describe, expect, it } from 'vitest'

import { assetMarkdown, assetsMarkdown, encodeLinkPath } from '@shared/assets'
import { normalizeHref } from './editor-links'

const STAMP = '2026-12-24-131042'

describe('links', () => {
  const PATHS = [
    `T-066-${STAMP}.png`,
    'assets/a.png',
    '../Shared files/Nora (1).pdf',
    '/Volumes/Disk 2/x.png',
    '50% [a] <b> #c?d&e;`f`|g"h\\i.png',
    'a:b.png',
    'отчёт за год.pdf',
    'at 1.10\u202fPM.png',
    'two\nlines.png',
    '%20.png'
  ]

  it.each(PATHS)('%j is one image in markdown, and the link resolver reads the path back', (path) => {
    const name = path.slice(path.lastIndexOf('/') + 1)
    const [block] = fromMarkdown(`before ${assetMarkdown({ name, path })} after`).children
    const image = block.type === 'paragraph' ? block.children[1] : null
    expect(image).toMatchObject({ type: 'image', alt: name.replace(/\s+/gu, ' '), title: null })
    const url = image?.type === 'image' ? image.url : ''
    expect(normalizeHref(url)).toEqual({ kind: 'path', path })
  })

  it('leaves an ordinary path readable', () => {
    expect(encodeLinkPath('../данные/отчёт_1-a.b.pdf')).toBe('../данные/отчёт_1-a.b.pdf')
    expect(encodeLinkPath('my note (2).png')).toBe('my%20note%20%282%29.png')
  })

  it('is written the same by the Rendered view, which serializes a node', () => {
    const link = { name: `T-066-${STAMP}.png`, path: `../a b/T-066-${STAMP}.png` }
    const image = { type: 'image' as const, url: encodeLinkPath(link.path), alt: link.name }
    expect(toMarkdown({ type: 'paragraph', children: [image] }).trim()).toBe(assetMarkdown(link))
  })

  it('writes several links one to a line', () => {
    expect(assetsMarkdown([{ name: 'a.png', path: 'a.png' }, { name: 'b.pdf', path: 'x/b.pdf' }])).toBe(
      '![a.png](a.png)\n![b.pdf](x/b.pdf)'
    )
  })
})
