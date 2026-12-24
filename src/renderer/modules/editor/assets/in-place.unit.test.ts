// Which images a document shows in place, the same in Live (from the source) and Rendered (from the parsed
// document). `<` marks an image in place, `.` a chip, in the order of the document.

import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { Schema, type Node as ProseNode } from '@milkdown/kit/prose/model'
import { describe, expect, it } from 'vitest'

import { liveMarkdownLanguage } from '../cm-live'
import { liveImages } from './live-assets'
import { imagesInPlace } from './rendered-assets'

const imagesOf = (source: string): ReturnType<typeof liveImages> => {
  const state = EditorState.create({ doc: source, extensions: [liveMarkdownLanguage()] })
  return liveImages(state, ensureSyntaxTree(state, source.length, 5000)!)
}
const live = (source: string): string => imagesOf(source).map((i) => (i.inPlace ? '<' : '.')).join('')

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*' },
    list: { group: 'block', content: 'block+' },
    table: { group: 'block', content: 'block+' },
    text: { group: 'inline' },
    image: { group: 'inline', inline: true },
    hardbreak: { group: 'inline', inline: true }
  },
  marks: { link: {} }
})
/** A block of `text`, where `@` is an image, `&` an image in a link and `/` a line break. */
const block = (type: string, text: string): ProseNode =>
  schema.node(
    type,
    null,
    (text.match(/[@&/]|[^@&/]+/g) ?? []).map((part) => {
      if (part === '@') return schema.node('image')
      if (part === '&') return schema.node('image', null, undefined, [schema.mark('link')])
      return part === '/' ? schema.node('hardbreak') : schema.text(part)
    })
  )
const rendered = (...blocks: ProseNode[]): string => {
  const doc = schema.node('doc', null, blocks)
  const places = new Set(imagesInPlace(doc))
  let out = ''
  doc.descendants((node, pos) => {
    if (node.type.name === 'image') out += places.has(pos) ? '<' : '.'
  })
  return out
}
const p = (text: string): ProseNode => block('paragraph', text)

describe('images in place', () => {
  it.each<[string, string, string, ProseNode[]]>([
    ['alone', '![a](a.png)', '<', [p('@')]],
    ['after text', 'It reads well: ![a](a.png)', '<', [p('It reads well: @')]],
    ['before text', '![a](a.png) reads well', '.', [p('@ reads well')]],
    ['before a full stop', 'See ![a](a.png).', '.', [p('See @.')]],
    ['on a line of its own in a paragraph', 'One\n![a](a.png)\ntwo', '<', [p('One/@/two')]],
    ['two side by side', '![a](a.png) ![b](b.png)', '<<', [p('@ @')]],
    ['two around text', '![a](a.png) and ![b](b.png)', '.<', [p('@ and @')]],
    ['before a hard break', '![a](a.png)\\\ntwo', '<', [p('@/two')]],
    ['before spaces', '![a](a.png)  \ntwo', '<', [p('@/two')]],
    ['in a list', '- ![a](a.png)\n- b ![b](b.png)', '<<', [schema.node('list', null, [p('@'), p('b @')])]],
    ['in a heading', '# Title ![a](a.png)', '.', [block('heading', 'Title @')]],
    ['in a link', '[![a](a.png)](b.md)', '.', [p('&')]],
    ['beside one in a link', '![a](a.png) [![b](b.png)](b.md)', '..', [p('@ &')]]
  ])('%s', (_name, source, places, blocks) => {
    expect(live(source)).toBe(places)
    expect(rendered(...blocks)).toBe(places)
  })

  it('in a task and in a quote', () => {
    expect(live('- [ ] ![a](a.png)')).toBe('<')
    expect(live('> ![a](a.png)\n> text')).toBe('<')
  })
  it('a table and a code block are source in Live; a table cell of Rendered has a chip', () => {
    expect(live('| a |\n| --- |\n| ![a](a.png) |\n\n```\n![a](a.png)\n```')).toBe('')
    expect(rendered(schema.node('table', null, [p('@')]))).toBe('.')
  })
  it('the target is as written, without the title', () => {
    expect(imagesOf('![A b](<two words.png> "Title") x\n\n![](a.png)').map(({ target, alt }) => [target, alt])).toEqual([
      ['<two words.png>', 'A b'],
      ['a.png', '']
    ])
  })
})
