import { history, undo } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState, type Transaction, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { Schema } from '@milkdown/kit/prose/model'
import { EditorState as ProseState } from '@milkdown/kit/prose/state'
import { describe, expect, it } from 'vitest'

import { cmAssetSlots, cmAssetSurface, insertLinks, relinkImages } from './asset-slots'

const LINKS = [
  { name: 'a.png', path: 'a.png' },
  { name: 'b c.pdf', path: '../b c.pdf' }
]
const TEXT = '![a.png](a.png)\n![b c.pdf](../b%20c.pdf)'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    heading: { content: 'inline*', group: 'block' },
    table: { content: 'cell+', group: 'block' },
    cell: { content: 'paragraph' },
    hr: { group: 'block' },
    code_block: { content: 'text*', group: 'block', code: true, marks: '' },
    text: { group: 'inline' },
    image: { group: 'inline', inline: true, attrs: { src: {}, alt: {}, title: {} } },
    hardbreak: { group: 'inline', inline: true, attrs: { isInline: { default: false } } }
  }
})

/** The part of a CodeMirror view the surface uses, over a real state. */
function viewOf(doc: string, caret = 0) {
  const view = {
    dom: { isConnected: true },
    state: EditorState.create({ doc, selection: { anchor: caret }, extensions: [history(), cmAssetSlots, markdown({ base: markdownLanguage })] }),
    dispatch(spec: TransactionSpec | Transaction) {
      view.state = ('state' in spec ? (spec as Transaction) : view.state.update(spec as TransactionSpec)).state
    }
  }
  return { view, surface: cmAssetSurface(view as unknown as EditorView), text: () => view.state.doc.toString() }
}

describe('a slot in CodeMirror', () => {
  it('puts the links at the caret, which goes after them, in one undo step of its own', () => {
    const { view, surface, text } = viewOf('one two', 4)
    view.dispatch({ changes: { from: 4, insert: 'x ' }, selection: { anchor: 6 }, userEvent: 'input.type' })
    const slot = surface.hold({ from: 6, to: 6 })
    expect(slot.insert(LINKS)).toBe(true)
    expect(text()).toBe(`one x\n${TEXT}\ntwo`)
    expect(view.state.selection.main.head).toBe(text().indexOf('two'))
    undo({ state: view.state, dispatch: (tr) => view.dispatch(tr) })
    expect(text()).toBe('one x two')
  })

  it('replaces the held range, keeping what was typed around it meanwhile', () => {
    const { view, surface, text } = viewOf('one two three')
    const slot = surface.hold({ from: 4, to: 7 })
    view.dispatch({ changes: [{ from: 0, insert: '0 ' }, { from: 4, insert: '<' }, { from: 7, insert: '>' }] })
    slot.insert(LINKS.slice(0, 1))
    expect(text()).toBe('0 one <\n![a.png](a.png)\n\\> three')
  })

  it('comes before what was typed at the caret meanwhile, and leaves the caret there', () => {
    const { view, surface, text } = viewOf('one ', 4)
    const slot = surface.hold({ from: 4, to: 4 })
    view.dispatch({ changes: { from: 4, insert: 'two' }, selection: { anchor: 7 } })
    slot.insert(LINKS.slice(0, 1))
    expect(text()).toBe('one\n![a.png](a.png)\ntwo')
    expect(view.state.selection.main.head).toBe(text().length)
  })

  it('writes nothing once released, or when the editor is gone', () => {
    const { view, surface, text } = viewOf('one')
    const released = surface.hold({ from: 0, to: 0 })
    released.release()
    expect(released.insert(LINKS)).toBe(false)
    const orphan = surface.hold({ from: 0, to: 0 })
    view.dom.isConnected = false
    expect(orphan.insert(LINKS)).toBe(false)
    expect(text()).toBe('one')
  })
})

describe('the line of the links in CodeMirror', () => {
  const A = '![a.png](a.png)'
  /** `|` is the caret, or two of them the range the links replace. */
  const put = (marked: string, links = LINKS.slice(0, 1)): string => {
    const [head, middle, tail] = marked.split('|')
    const doc = tail === undefined ? head + middle : head + middle + tail
    const { surface, text } = viewOf(doc)
    surface.hold({ from: head.length, to: tail === undefined ? head.length : head.length + middle.length }).insert(links)
    return text()
  }

  it.each([
    ['at the end of a line: as it is', 'It reads |\nmore', `It reads ${A}\nmore`],
    ['in a sentence', 'It reads | well.', `It reads\n${A}\nwell.`],
    ['at the start of a line', '|It reads well.', `${A}\nIt reads well.`],
    ['in place of a word', 'It |reads| well.', `It\n${A}\nwell.`],
    ['in a list', '- one | two\n- three', `- one\n  ${A}\n  two\n- three`],
    ['at the start of a task', '1. [ ] |two', `1. [ ] ${A}\n   two`],
    ['in a quote with a list', '> - one | two', `> - one\n>   ${A}\n>   two`],
    ['in bold text: after it', 'a **b|c** d', `a **bc**\n${A}\nd`],
    ['in bold text that ends its line', 'a **b|c**', `a **bc**${A}`],
    ['in inline code: after it', 'a `b|c` d', `a \`bc\`\n${A}\nd`],
    ['in a heading: below it', '# One | two\n\nText', `# One  two\n${A}\n\nText`],
    ['in an underlined heading: below its marks', 'One |x| two\n---\n', `One  two\n---\n${A}\n`],
    ['in a code block: as it is', '```\none | two\n```', `\`\`\`\none ${A} two\n\`\`\``],
    ['in the frontmatter: as it is', '---\na: b|c\n---\n', `---\na: b${A}c\n---\n`]
  ])('%s', (_name, marked, want) => {
    expect(put(marked)).toBe(want)
  })

  it('leaves a table cell whole', () => {
    const doc = '| a |\n| - |\n| x y |\n'
    const { surface, text } = viewOf(doc)
    const at = doc.indexOf(' y')
    surface.hold({ from: at, to: at }).insert(LINKS.slice(0, 1))
    expect(text()).toBe(`| a |\n| - |\n| x${A} y |\n`)
  })

  it.each([
    ['one | - two', '\\- two'],
    ['one | 2. two', '2\\. two'],
    ['one | # two', '\\# two'],
    ['one | ---', '\\---'],
    ['one | **two**', '**two**'],
    ['one | -two', '-two']
  ])('keeps the text after it a text: %s', (marked, rest) => {
    expect(put(marked)).toBe(`one\n${A}\n${rest}`)
  })

  it('gives each of several links its line', () => {
    expect(put('- one | two', LINKS)).toBe(`- one\n  ${A}\n  ![b c.pdf](../b%20c.pdf)\n  two`)
  })
})

describe('relink', () => {
  const undone = (view: ReturnType<typeof viewOf>['view']): void => {
    undo({ state: view.state, dispatch: (tr) => view.dispatch(tr) })
  }

  it('in CodeMirror is one undo step when asked for by hand', () => {
    const { view, surface, text } = viewOf('![a](x.png) [a](x.png) ![b](<x.png>)')
    surface.relink({ 'x.png': '../o/x.png' }, true)
    expect(text()).toBe('![a](../o/x.png) [a](x.png) ![b](../o/x.png)')
    undone(view)
    expect(text()).toBe('![a](x.png) [a](x.png) ![b](<x.png>)')
  })

  it('in CodeMirror is passed by by undo when Pomade wrote the file', () => {
    const { view, surface, text } = viewOf('one ![a](x.png)', 3)
    view.dispatch({ changes: { from: 3, insert: ' two' }, userEvent: 'input.type' })
    surface.relink({ 'x.png': '../o/x.png' }, false)
    expect(text()).toBe('one two ![a](../o/x.png)')
    undone(view)
    expect(text()).toBe('one ![a](../o/x.png)')
  })

  it('in ProseMirror writes the images that have the target', () => {
    const { image, paragraph, doc } = schema.nodes
    const docWith = (...targets: string[]) => doc.create(null, paragraph.create(null, targets.map((src) => image.create({ src, alt: '', title: '' }))))
    const state = ProseState.create({ doc: docWith('x_1.png', 'y.png') })
    expect(relinkImages(state, { 'x\\_1.png': 'o/x.png' })?.doc.eq(docWith('o/x.png', 'y.png'))).toBe(true)
    expect(relinkImages(state, { 'z.png': 'o/z.png' })).toBeNull()
  })
})

describe('insertLinks in ProseMirror', () => {
  const { paragraph, code_block: code, hr } = schema.nodes
  const after = (doc: ReturnType<typeof paragraph.create>, from: number, to = from) =>
    insertLinks(ProseState.create({ doc }), { from, to }, LINKS).doc
  const a = schema.nodes.image.create({ src: 'a.png', alt: 'a.png', title: '' })
  const b = schema.nodes.image.create({ src: '../b%20c.pdf', alt: 'b c.pdf', title: '' })
  const br = schema.nodes.hardbreak.create({ isInline: true })
  const docOf = (...blocks: ReturnType<typeof paragraph.create>[]) => schema.nodes.doc.create(null, blocks)

  const text = (t: string) => schema.text(t)
  it('puts images on lines of their own in a text', () => {
    const got = after(docOf(paragraph.create(null, text('one two three'))), 5, 8)
    expect(got.eq(docOf(paragraph.create(null, [text('one'), br, a, br, b, br, text('three')])))).toBe(true)
    const start = after(docOf(paragraph.create(null, [text('one'), br, text('two')])), 5)
    expect(start.eq(docOf(paragraph.create(null, [text('one'), br, a, br, b, br, text('two')])))).toBe(true)
  })

  it('puts them below a heading, and in a table cell where they are', () => {
    const { heading, table, cell } = schema.nodes
    const below = after(docOf(heading.create(null, text('one two')), hr.create()), 5)
    expect(below.eq(docOf(heading.create(null, text('one two')), paragraph.create(null, [a, br, b]), hr.create()))).toBe(true)
    const inCell = (content: ReturnType<typeof text>[]) => docOf(table.create(null, cell.create(null, paragraph.create(null, content))))
    expect(after(inCell([text('xy')]), 4).eq(inCell([text('x'), a, br, b, text('y')]))).toBe(true)
  })

  it('puts images at the end of a line of a paragraph', () => {
    const got = after(docOf(paragraph.create(null, schema.text('one two'))), 5, 8)
    expect(got.eq(docOf(paragraph.create(null, [schema.text('one '), a, br, b])))).toBe(true)
  })

  it('writes the source in a code block', () => {
    const got = after(docOf(code.create(null, schema.text('x'))), 2)
    expect(got.eq(docOf(code.create(null, schema.text(`x${TEXT}`))))).toBe(true)
  })

  it('makes a paragraph between two blocks', () => {
    const got = after(docOf(hr.create(), hr.create()), 1)
    expect(got.eq(docOf(hr.create(), paragraph.create(null, [a, br, b]), hr.create()))).toBe(true)
  })
})
