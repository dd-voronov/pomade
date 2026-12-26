import { describe, expect, it } from 'vitest'

import {
  assetKind,
  assetsBeside,
  assetsLeftBy,
  basesAt,
  docLinks,
  fixesFor,
  mentions,
  mentionsOnlyInImages,
  movedPath,
  namesNeedle,
  placesFor,
  relinkText,
  targetFor,
  usedOnlyBy,
  within
} from './asset-moves'
import { linkPathFrom } from './assets'

const PNG = 'note-2026-12-24-131042.png'
const PDF = 'price-list-2026-12-24-131042-2.pdf'

describe('docLinks', () => {
  it('finds the targets of images and links, not those in code, frontmatter or text', () => {
    const text = [
      '---',
      'cover: "![x](front.png)"',
      '---',
      `![a](${PNG}) and [b](doc.md "Title")`,
      '- ![c](<my file.png>)',
      '',
      '| x |',
      '| - |',
      '| ![t](cell.png) |',
      '',
      '`![no](code.png)`',
      '',
      '```',
      '![no](fence.png)',
      '```',
      '',
      '[ref]: other.png'
    ].join('\n')
    const links = docLinks(text)
    expect(links.map((l) => [l.target, l.image !== null])).toEqual([
      [PNG, true],
      ['doc.md', false],
      ['my file.png', true],
      ['cell.png', true],
      ['other.png', false]
    ])
    expect(text.slice(links[2].from, links[2].to)).toBe('<my file.png>')
    expect(text.slice(links[0].image!.from, links[0].image!.to)).toBe(`![a](${PNG})`)
  })
})

describe('relinkText', () => {
  it('writes new targets of images only, and nothing else', () => {
    const text = '![a](x.png "T") [a](x.png)\r\n![b](<x.png>)\r\n![c](y.png) `![a](x.png)`\r\n'
    expect(relinkText(text, { 'x.png': '../o/x.png' })).toBe(
      '![a](../o/x.png "T") [a](x.png)\r\n![b](../o/x.png)\r\n![c](y.png) `![a](x.png)`\r\n'
    )
    expect(relinkText('![a](constructor)', {})).toBe('![a](constructor)')
  })
})

describe('mentions', () => {
  const name = 'смета (1)-2026-12-24-131042.png'
  it.each([
    ['as it is', name],
    ['percent-encoded', `![](a/${encodeURIComponent(name)})`],
    ['encoded in part', name.replace(' ', '%20')],
    ['decomposed', name.normalize('NFD')],
    ['escaped', name.replace('(', '\\(').replace(')', '\\)')],
    ['in other case', name.toUpperCase()]
  ])('finds a name %s', (_how, text) => {
    expect(mentions(text, name)).toBe(true)
    expect(namesNeedle([name]).test(Buffer.from(text).toString('latin1'))).toBe(true)
  })

  it('is false for another name, and stands a broken escape', () => {
    expect(mentions('100% %ff note-2026-12-24-131043.png', PNG)).toBe(false)
    expect(mentions(`%ff ${PNG}`, PNG)).toBe(true)
    expect(namesNeedle([PNG]).test('a note of another day')).toBe(false)
  })

  it('knows when every mention is one whose link can be written', () => {
    expect(mentionsOnlyInImages(`a ![${PNG}](x/${PNG}) b ![z](${PNG})`, PNG)).toBe(true)
    expect(mentionsOnlyInImages('none', PNG)).toBe(true)
    for (const text of [`[a](${PNG})`, `![[${PNG}]]`, `<img src="${PNG}">`, `![a](${PNG}) see ${PNG}`]) {
      expect(mentionsOnlyInImages(text, PNG)).toBe(false)
    }
  })
})

describe('paths', () => {
  it('tells what is inside a folder', () => {
    expect(within('/w/a', '/w/a/b/c')).toBe('b/c')
    expect(within('/w/a', '/w/ab')).toBeNull()
    expect(within('/w/a', '/w/a')).toBeNull()
    expect(within('/', '/w')).toBe('w')
  })

  it('follows moves of files and folders', () => {
    const moves = [{ from: '/w/a', to: '/w/z/a' }, { from: '/w/n.md', to: '/w/z/n 2.md' }]
    expect(['/w/a/b.png', '/w/n.md', '/w/ab.png'].map((p) => movedPath(p, moves))).toEqual(['/w/z/a/b.png', '/w/z/n 2.md', '/w/ab.png'])
  })

  it('links relatively within one disk tree, absolutely across two', () => {
    expect(linkPathFrom('/Users/me/ws/docs', '/Users/me/ws/docs/a.png')).toBe('a.png')
    expect(linkPathFrom('/Users/me/ws/docs', '/Users/me/ws/docs/assets/a.png')).toBe('assets/a.png')
    expect(linkPathFrom('/Users/me/ws/docs', '/Users/me/Pictures/a.png')).toBe('../../Pictures/a.png')
    expect(linkPathFrom('/Users/me/ws/docs', '/Volumes/Disk/a.png')).toBe('/Volumes/Disk/a.png')
    expect(targetFor('/w/docs', '/w/my docs/a (1).png')).not.toMatch(/[ ()]/)
  })

  it('looks links up from the project only while the document is in it', () => {
    const at = { project: '/w/p', root: '/w' }
    expect(basesAt('/w/p/docs/n.md', at)).toEqual({ docDir: '/w/p/docs', project: '/w/p', root: '/w' })
    expect(basesAt('/w/q/n.md', at)).toEqual({ docDir: '/w/q', project: null, root: '/w' })
  })
})

describe('what goes along with a document', () => {
  const link = (file: string, symlink = false) => ({ target: 't', file, symlink })
  const doc = {
    dir: '/w/docs',
    links: [link(`/w/docs/${PNG}`), link(`/w/docs/assets/${PDF}`), link('/w/docs/chart.png'), link(`/w/other/${PNG}`), link(`/w/docs/s-${PNG}`, true)]
  }

  it('is what Pomade named, in its folder or below', () => {
    expect(assetsBeside([doc], ['/w/docs/n.md'], 'document')).toEqual([
      { doc: 0, file: `/w/docs/${PNG}`, rel: PNG },
      { doc: 0, file: `/w/docs/assets/${PDF}`, rel: `assets/${PDF}` }
    ])
    expect(assetsBeside([doc], ['/w/docs/n.md'], 'folder')).toEqual([])
    expect(assetsBeside([doc], ['/w/docs'], 'document')).toEqual([])
    expect(assetsBeside([doc], ['/w/docs/n.md', `/w/docs/${PNG}`], 'subfolder').map((a) => a.rel)).toEqual([`assets/${PDF}`])
  })

  it('is left by a deleted document wherever it lies, unless it is deleted anyway', () => {
    expect(assetsLeftBy([doc, doc], ['/w/docs/n.md'])).toEqual([`/w/docs/${PNG}`, `/w/docs/assets/${PDF}`, `/w/other/${PNG}`])
    expect(assetsLeftBy([doc], ['/w/docs'])).toEqual([`/w/other/${PNG}`])
  })

  it('is used by another when that is not known', () => {
    const docs = new Set(['/w/a.md', '/w/b.md'])
    expect(usedOnlyBy(docs, ['/w/a.md'])).toBe(true)
    expect(usedOnlyBy(docs, [])).toBe(true)
    expect(usedOnlyBy(docs, ['/w/a.md', '/w/c.md'])).toBe(false)
    expect(usedOnlyBy(docs, ['/w/a.md', ''])).toBe(false)
    expect(usedOnlyBy(docs, null)).toBe(false)
  })
})

describe('a moved asset', () => {
  it('is brought to the link’s own path when that is in the document’s folder, else where the setting says', () => {
    expect(placesFor('/w/d', `./pics/${PNG}`, PNG, 'document')).toEqual([`/w/d/pics/${PNG}`, `/w/d/${PNG}`])
    expect(placesFor('/w/d', PNG, PNG, 'subfolder')).toEqual([`/w/d/${PNG}`, `/w/d/assets/${PNG}`])
    for (const path of [`../o/${PNG}`, `/x/${PNG}`, `~/${PNG}`, '']) {
      expect(placesFor('/w/d', path, PNG, 'subfolder')).toEqual([`/w/d/assets/${PNG}`])
    }
  })

  it('stays where it is under the one-folder setting, and when Pomade did not name it', () => {
    expect(fixesFor('document', PNG)).toEqual(['move', 'copy'])
    expect(fixesFor('folder', PNG)).toEqual(['link'])
    expect(fixesFor('subfolder', 'chart.png')).toEqual(['link'])
  })
})

it('tells pictures from other files', () => {
  expect([assetKind('a/b.PNG'), assetKind('b.pdf')]).toEqual(['picture', 'file'])
})
