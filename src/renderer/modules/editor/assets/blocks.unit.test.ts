// A link becomes a block and a block a link: in Live's source and in Rendered's document.

import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { Schema, type Node as ProseNode } from '@milkdown/kit/prose/model'
import { EditorState as ProseState } from '@milkdown/kit/prose/state'
import type { SyntaxNode } from '@lezer/common'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PathProbe } from '@shared/types'
import { liveMarkdownLanguage } from '../cm-live'
import { scanLineRegions, type LinkContext, type LinkRegionKind } from '../editor-links'
import { blockLinkOf, targetName } from './block-link'
import * as live from './live-blocks'
import { lineStartEscape, ownLineBreaks } from './own-line'
import * as rendered from './rendered-blocks'

const stateOf = (doc: string): EditorState => {
  const state = EditorState.create({ doc, extensions: [liveMarkdownLanguage()] })
  ensureSyntaxTree(state, doc.length, 5000)
  return state
}

describe('Show as block in Live', () => {
  /** The document after the first link was made a block named `plan.pdf`; null where it is not offered. */
  const blocked = (doc: string): string | null => {
    const state = stateOf(doc)
    for (let n = 1; n <= state.doc.lines; n++) {
      const line = state.doc.line(n)
      const region = scanLineRegions(line.text).find((r) => r.kind !== 'wikilink' && line.text.slice(r.from, r.to).includes('plan'))
      if (!region) continue
      const link = { from: line.from + region.from, to: line.from + region.to }
      const place = live.blockPlace(state, link)
      if (!place) return null
      const markdown = region.kind === 'markdown'
      const target = markdown ? { from: line.from + region.targetFrom, to: line.from + region.targetTo } : null
      const written = 'href' in region ? region.href : 'docs/plan.pdf'
      return state.update({ changes: live.toBlock(state, place, target, { target: written, name: 'plan.pdf' }) }).state.doc.toString()
    }
    throw new Error('no link')
  }

  it.each([
    ['a link alone', '[The plan](docs/plan.pdf)', '![The plan](docs/plan.pdf)'],
    ['with a title and spaces', '[P](<docs/plan b.pdf> "T")', '![P](<docs/plan b.pdf> "T")'],
    ['without a text', '[](docs/plan.pdf)', '![plan.pdf](docs/plan.pdf)'],
    ['a bare path', 'docs/plan.pdf', '![plan.pdf](docs/plan.pdf)'],
    ['a path in a code span', 'See `docs/plan.pdf`', 'See ![plan.pdf](docs/plan.pdf)'],
    ['text before it', 'See [P](plan.pdf)', 'See ![P](plan.pdf)'],
    ['text around it', 'See [P](plan.pdf) for more', 'See\n![P](plan.pdf)\nfor more'],
    ['text after it', '[P](plan.pdf) for more\nand more', '![P](plan.pdf)\nfor more\nand more'],
    ['an image after it', '[P](plan.pdf) ![a](a.png)', '![P](plan.pdf) ![a](a.png)'],
    ['a hard break after it', 'See [P](plan.pdf)\\\nmore', 'See ![P](plan.pdf)\\\nmore'],
    ['a dash after it', '[P](plan.pdf) - the plan', '![P](plan.pdf)\n\\- the plan'],
    ['a number after it', '[P](plan.pdf) 2. the plan', '![P](plan.pdf)\n2\\. the plan'],
    ['in a list', '- See [P](plan.pdf) now', '- See\n  ![P](plan.pdf)\n  now'],
    ['in a task', '- [ ] [P](plan.pdf) now', '- [ ] ![P](plan.pdf)\n  now'],
    ['in a quote', '> a\n> See [P](plan.pdf) now', '> a\n> See\n> ![P](plan.pdf)\n> now']
  ])('%s', (_what, before, after) => expect(blocked(before)).toBe(after))

  it.each([
    ['a heading', '# See [P](plan.pdf)'],
    ['a table cell', '| a |\n| --- |\n| [P](plan.pdf) |'],
    ['bold text', '**[P](plan.pdf)**'],
    ['a code block', '```\ndocs/plan.pdf\n```'],
    ['a longer code span', '`open docs/plan.pdf`']
  ])('not in %s', (_what, doc) => expect(blocked(doc)).toBeNull())
})

describe('Show as link in Live', () => {
  const linked = (doc: string): string | null => {
    const state = stateOf(doc)
    let image: SyntaxNode | null = null
    ensureSyntaxTree(state, doc.length, 5000)!.iterate({ enter: (n) => void (n.name === 'Image' && (image ??= n.node)) })
    const change = live.toLink(state, image!, 'docs/my%20plan.pdf')
    return change && state.update({ changes: change }).state.doc.toString()
  }
  it.each([
    ['See ![P](docs/my%20plan.pdf "T") now', 'See [P](docs/my%20plan.pdf "T") now'],
    ['![](docs/my%20plan.pdf)', '[my plan.pdf](docs/my%20plan.pdf)'],
    ['[![P](docs/my%20plan.pdf)](b.md)', null]
  ])('%s', (doc, after) => expect(linked(doc)).toBe(after))
})

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    heading: { content: 'inline*', group: 'block' },
    table: { content: 'block+', group: 'block' },
    text: { group: 'inline' },
    image: { group: 'inline', inline: true, attrs: { src: {}, alt: {}, title: {} } },
    hardbreak: { group: 'inline', inline: true, attrs: { isInline: { default: false } } }
  },
  marks: { link: { attrs: { href: {}, title: { default: null } } }, inlineCode: {}, strong: {} }
})
const { paragraph, heading, table, image, hardbreak } = schema.nodes
const linkText = (text: string, ...more: string[]) =>
  schema.text(text, [schema.mark('link', { href: 'plan.pdf' }), ...more.map((m) => schema.mark(m))])
const br = hardbreak.create({ isInline: true })
const plan = (alt = 'P') => image.create({ src: 'plan.pdf', alt, title: '' })
const docOf = (...blocks: ProseNode[]) => schema.nodes.doc.create(null, blocks)

describe('Rendered', () => {
  /** Where the first text with a link, or a code span, is. */
  const linkIn = (doc: ProseNode) => {
    let at = { from: -1, to: -1 }
    doc.descendants((node, pos) => {
      if (at.from < 0 && node.marks.length > 0) at = { from: pos, to: pos + node.nodeSize }
    })
    return at
  }
  const blocked = (doc: ProseNode, label = 'P') =>
    rendered.toBlock(ProseState.create({ doc }), linkIn(doc), label, { target: 'plan.pdf', name: 'plan.pdf' }).doc

  it('puts a block in the link’s place, on a line of its own when text follows', () => {
    const t = (text: string) => schema.text(text)
    const p = (...nodes: ProseNode[]) => docOf(paragraph.create(null, nodes))
    expect(blocked(p(linkText('P'))).eq(p(plan()))).toBe(true)
    expect(blocked(p(linkText('P')), '').eq(p(plan('plan.pdf')))).toBe(true)
    expect(blocked(p(t('See '), linkText('P'))).eq(p(t('See '), plan()))).toBe(true)
    expect(blocked(p(t('See '), linkText('P'), t(' now'))).eq(p(t('See'), br, plan(), br, t('now')))).toBe(true)
    expect(blocked(p(t('a'), br, linkText('P'), br, t('b'))).eq(p(t('a'), br, plan(), br, t('b')))).toBe(true)
  })

  it('keeps the title both ways', () => {
    const titled = schema.text('P', [schema.mark('link', { href: 'plan.pdf', title: 'T' })])
    const doc = docOf(paragraph.create(null, titled))
    const block = blocked(doc)
    expect(block.firstChild?.firstChild?.attrs.title).toBe('T')
    expect(rendered.toLink(ProseState.create({ doc: block }), 1)?.doc.eq(doc)).toBe(true)
  })

  it('is not offered in a heading, a table, bold text or a part of a code span', () => {
    const takes = (doc: ProseNode) => rendered.takesBlock(doc, linkIn(doc))
    expect(takes(docOf(paragraph.create(null, linkText('P'))))).toBe(true)
    expect(takes(docOf(heading.create(null, linkText('P'))))).toBe(false)
    expect(takes(docOf(table.create(null, paragraph.create(null, linkText('P')))))).toBe(false)
    expect(takes(docOf(paragraph.create(null, linkText('P', 'strong'))))).toBe(false)
    const code = docOf(paragraph.create(null, schema.text('a/plan.pdf', [schema.mark('inlineCode')])))
    expect(rendered.takesBlock(code, { from: 1, to: 11 })).toBe(true)
    expect(rendered.takesBlock(code, { from: 1, to: 5 })).toBe(false)
  })

  it('makes a link of an image, but not of one in a link', () => {
    const linked = (node: ProseNode) => rendered.toLink(ProseState.create({ doc: docOf(paragraph.create(null, node)) }), 1)?.doc
    expect(linked(plan())?.eq(docOf(paragraph.create(null, linkText('P'))))).toBe(true)
    expect(linked(plan(''))?.textContent).toBe('plan.pdf')
    expect(linked(plan().mark([schema.mark('link', { href: 'b.md' })]))).toBeUndefined()
  })
})

describe('ownLineBreaks and lineStartEscape', () => {
  it('breaks the line only for text after the block', () => {
    expect(ownLineBreaks('See ', '  ')).toEqual({ before: false, after: false })
    expect(ownLineBreaks('See ', ' \uFFFC')).toEqual({ before: false, after: false })
    expect(ownLineBreaks(' ', 'x')).toEqual({ before: false, after: true })
    expect(ownLineBreaks('See ', '.')).toEqual({ before: true, after: true })
  })
  it.each<[string, number]>([
    ['- a', 0],
    ['# a', 0],
    ['> a', 0],
    ['===', 0],
    ['12) a', 2],
    ['-a', -1],
    ['1.5 m', -1],
    ['*a* b', -1],
    ['plain', -1]
  ])('%s', (line, at) => expect(lineStartEscape(line)).toBe(at))
})

describe('blockLinkOf', () => {
  const FILES = ['/ws/p/docs/a b.pdf', '/ws/p/docs/plan.pdf', '/ws/other/far/away.pdf']
  const FOLDERS = ['/ws/p/docs']
  const probe = (path: string, base?: string): Promise<PathProbe | null> => {
    const abs = path.startsWith('/') ? path : `${base}/${path}`
    const isFile = FILES.includes(abs)
    return Promise.resolve(
      isFile || FOLDERS.includes(abs) ? ({ abs, isFile, wsRel: abs.replace(/^\/ws\//, '') } as unknown as PathProbe) : null
    )
  }
  const none = () => Promise.resolve([])
  const ctx = { cwdAbs: '/ws/p/docs', projectRootAbs: '/ws/p', wsRootAbs: '/ws', scope: { project: null, group: [] } } as unknown as LinkContext
  const of = (kind: LinkRegionKind, written: string) => blockLinkOf(kind, written, ctx, { probe })

  beforeEach(() => {
    vi.stubGlobal('window', {
      pomade: {
        fs: {
          probePath: probe,
          findByName: none,
          findByStem: none,
          findDirsBySuffix: none,
          findFilesBySuffix: (path: string) => Promise.resolve(path === 'far/away.pdf' ? ['other/far/away.pdf'] : [])
        }
      }
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each<[LinkRegionKind, string, string]>([
    ['markdown', 'plan.pdf', 'plan.pdf'],
    ['markdown', '<a b.pdf>', '<a b.pdf>'],
    ['markdown', 'docs/plan.pdf#page=2', 'docs/plan.pdf#page=2'],
    ['markdown', 'far/away.pdf', '../../other/far/away.pdf'],
    ['plain', './plan.pdf', './plan.pdf'],
    ['plain', 'docs/plan.pdf:12', 'docs/plan.pdf'],
    ['plain', '/ws/p/docs/plan.pdf', '/ws/p/docs/plan.pdf'],
    ['plain', 'file:///ws/p/docs/a%20b.pdf', 'file:///ws/p/docs/a%20b.pdf']
  ])('%s %s', async (kind, written, target) => expect((await of(kind, written))?.target).toBe(target))

  it.each<[LinkRegionKind, string]>([
    ['markdown', 'https://example.com/plan.pdf'],
    ['markdown', '#top'],
    ['markdown', '/ws/p/docs'],
    ['markdown', 'gone.pdf'],
    ['plain', 'docs/gone.pdf'],
    ['wikilink', 'plan.pdf']
  ])('nothing for %s %s', async (kind, written) => expect(await of(kind, written)).toBeNull())
})

describe('targetName', () => {
  it.each([
    ['../a%20b.png', 'a b.png'],
    ['<a b.png>', 'a b.png'],
    ['https://example.com/x/pic.png?w=1', 'pic.png']
  ])('%s', (target, name) => expect(targetName(target)).toBe(name))
})
