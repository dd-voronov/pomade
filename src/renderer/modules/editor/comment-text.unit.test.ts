// T-387 — a markdown source as the words all views have in common, and the way back to its offsets.
import { describe, expect, it } from 'vitest'

import type { DocComment } from '@shared/doc-comments'
import { describeAgain, describeRange, locateAnchor, markdownDocText, plainDocText, quoteIsGone } from './comment-text'
import { pageAnchorAt } from './html-words'

const SOURCE = [
  '---',
  'status: draft',
  '---',
  '# Greenhouse plan',
  '',
  'Every **bed** gets a [valve](https://example.com/valve) \\*now\\*.',
  '',
  '## Costs',
  '',
  '- about &amp; 1,400 euros',
  '  and more',
  '- `code` too',
  ''
].join('\n')

const rangeOf = (words: string): { from: number; to: number } => {
  const from = SOURCE.indexOf(words)
  return { from, to: from + words.length }
}

describe('markdownDocText', () => {
  const doc = markdownDocText(SOURCE)

  it('is the text without markup and frontmatter', () => {
    expect(doc.text).toBe('Greenhouse plan\nEvery bed gets a valve *now*.\nCosts\nabout & 1,400 euros\nand more\ncode too\n')
  })

  it('leads every plain character back to its place', () => {
    for (const words of ['Greenhouse', 'bed', 'valve', 'now', 'Costs', '1,400 euros', 'and more', 'code', 'too']) {
      const at = doc.text.indexOf(words)
      expect(SOURCE.slice(doc.at[at], doc.at[at + words.length - 1] + 1)).toBe(words)
    }
    expect([...doc.at]).toEqual([...doc.at].sort((a, b) => a - b))
  })

  it('describes a selection by its words and the heading above it', () => {
    expect(describeRange(doc, rangeOf('**bed** gets a [valve](https://example.com/valve)'))).toMatchObject({
      quote: 'bed gets a valve',
      section: 'Greenhouse plan',
      anchor: { in: 'text', text: 'bed gets a valve' }
    })
    expect(describeRange(doc, rangeOf('1,400 euros'))?.section).toBe('Costs')
  })

  it('falls back on the source where there are no words: frontmatter, a link target', () => {
    expect(describeRange(doc, rangeOf('status: draft'))).toMatchObject({ quote: 'status: draft', section: null, anchor: { in: 'source' } })
    expect(describeRange(doc, rangeOf('example.com'))).toMatchObject({ quote: 'example.com', anchor: { in: 'source' } })
    expect(describeRange(doc, { from: 0, to: 0 })).toBeNull()
  })

  it('finds a described range again, blanks at its ends left out', () => {
    const made = describeRange(doc, rangeOf(' gets a '))
    expect(made && locateAnchor(doc, made.anchor)).toEqual(rangeOf('gets a'))
    const target = describeRange(doc, rangeOf('example.com'))
    expect(target && locateAnchor(doc, target.anchor)).toEqual(rangeOf('example.com'))
  })
})

it('a file that is not markdown is its own text', () => {
  const doc = plainDocText('# not a heading\nconst a = 1\n')
  expect(describeRange(doc, { from: 16, to: 27 })).toMatchObject({ quote: 'const a = 1', section: null })
})

describe('quoteIsGone', () => {
  const doc = markdownDocText(SOURCE)
  const commentOn = (words: string): DocComment => ({ n: 1, ...describeRange(doc, rangeOf(words))!, messages: [], resolved: false })

  it('is so when the words are not in the document any more, or others stand in their place', () => {
    const c = commentOn('1,400 euros')
    expect(quoteIsGone(doc, c, rangeOf('1,400 euros'))).toBe(false)
    expect(quoteIsGone(doc, c, rangeOf('1,400'))).toBe(true)
    expect(quoteIsGone(markdownDocText('about 300 euros'), c, undefined)).toBe(true)
    // Not found by its place, but the words are there: nothing is claimed.
    expect(quoteIsGone(markdownDocText('Now 1,400 euros'), c, undefined)).toBe(false)
  })

  it('claims nothing about source words in a view without the source', () => {
    const c = commentOn('status: draft')
    expect(quoteIsGone({ ...doc, source: null }, c, undefined)).toBe(false)
    expect(quoteIsGone(markdownDocText('status: done'), c, undefined)).toBe(true)
  })
})

describe('a comment made on the page of an html file, in its source', () => {
  const html = '<h1>Yield</h1>\n<p>Beds 3 and 7 gave <b>a third</b> less than planned.</p>'
  const words = 'gave <b>a third</b> less'
  const at = (source: string, text: string): { from: number; to: number } => ({
    from: source.indexOf(text),
    to: source.indexOf(text) + text.length
  })
  const comment: DocComment = {
    n: 1,
    anchor: { kind: 'page', anchor: pageAnchorAt(html, at(html, words))! },
    quote: 'gave a third less',
    section: 'Yield',
    messages: [],
    resolved: false
  }

  it('is found there, and stays as it is while its text does', () => {
    expect(locateAnchor(plainDocText(html), comment.anchor)).toEqual(at(html, words))
    expect(describeAgain(plainDocText(html), at(html, words), comment)).toBeNull()
  })

  it('on a block or an area has no mark, and nothing says that its text changed', () => {
    const area: DocComment = { ...comment, anchor: { kind: 'page', anchor: { kind: 'area', id: 'a' } }, quote: '' }
    expect(locateAnchor(plainDocText(html), area.anchor)).toBeNull()
    expect(quoteIsGone(plainDocText(html), area, undefined)).toBe(false)
  })

  it('has no mark on other words, and the source alone never says the text is gone', () => {
    const edited = html.replace('third', 'quarter')
    expect(quoteIsGone(plainDocText(html), comment, at(html, words))).toBe(false)
    expect(quoteIsGone(plainDocText(edited), comment, at(edited, words.replace('third', 'quarter')))).toBe(true)
    expect(quoteIsGone(plainDocText(edited), comment, undefined)).toBe(false)
  })
})
