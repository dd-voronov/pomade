import { history, undo } from '@codemirror/commands'
import { EditorState, type Transaction, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { Schema } from '@milkdown/kit/prose/model'
import { EditorState as ProseState } from '@milkdown/kit/prose/state'
import { describe, expect, it } from 'vitest'

import { cmAssetSlots, cmAssetSurface, insertLinks } from './asset-slots'

const LINKS = [
  { name: 'a.png', path: 'a.png' },
  { name: 'b c.pdf', path: '../b c.pdf' }
]
const TEXT = '![a.png](a.png)\n![b c.pdf](../b%20c.pdf)'

/** The part of a CodeMirror view the surface uses, over a real state. */
function viewOf(doc: string, caret = 0) {
  const view = {
    dom: { isConnected: true },
    state: EditorState.create({ doc, selection: { anchor: caret }, extensions: [history(), cmAssetSlots] }),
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
    expect(text()).toBe(`one x ${TEXT}two`)
    expect(view.state.selection.main.head).toBe(6 + TEXT.length)
    undo({ state: view.state, dispatch: (tr) => view.dispatch(tr) })
    expect(text()).toBe('one x two')
  })

  it('replaces the held range, keeping what was typed around it meanwhile', () => {
    const { view, surface, text } = viewOf('one two three')
    const slot = surface.hold({ from: 4, to: 7 })
    view.dispatch({ changes: [{ from: 0, insert: '0 ' }, { from: 4, insert: '<' }, { from: 7, insert: '>' }] })
    slot.insert(LINKS.slice(0, 1))
    expect(text()).toBe('0 one <![a.png](a.png)> three')
  })

  it('comes before what was typed at the caret meanwhile, and leaves the caret there', () => {
    const { view, surface, text } = viewOf('one ', 4)
    const slot = surface.hold({ from: 4, to: 4 })
    view.dispatch({ changes: { from: 4, insert: 'two' }, selection: { anchor: 7 } })
    slot.insert(LINKS.slice(0, 1))
    expect(text()).toBe('one ![a.png](a.png)two')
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

describe('insertLinks in ProseMirror', () => {
  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { content: 'inline*', group: 'block' },
      hr: { group: 'block' },
      code_block: { content: 'text*', group: 'block', code: true, marks: '' },
      text: { group: 'inline' },
      image: { group: 'inline', inline: true, attrs: { src: {}, alt: {}, title: {} } },
      hardbreak: { group: 'inline', inline: true, attrs: { isInline: { default: false } } }
    }
  })
  const { paragraph, code_block: code, hr } = schema.nodes
  const after = (doc: ReturnType<typeof paragraph.create>, from: number, to = from) =>
    insertLinks(ProseState.create({ doc }), { from, to }, LINKS).doc
  const a = schema.nodes.image.create({ src: 'a.png', alt: 'a.png', title: '' })
  const b = schema.nodes.image.create({ src: '../b%20c.pdf', alt: 'b c.pdf', title: '' })
  const br = schema.nodes.hardbreak.create({ isInline: true })
  const docOf = (...blocks: ReturnType<typeof paragraph.create>[]) => schema.nodes.doc.create(null, blocks)

  it('puts images in a paragraph, one to a line', () => {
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
