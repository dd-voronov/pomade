// T-390 — an html file's source as its page's words: which characters count, and the way from a place on
// the page to the source and back.
import { readPageAnchor } from 'pomade-kit/page-comments'
import { describe, expect, it } from 'vitest'

import { findOnPage, pageAnchorAt, readHtmlWords } from './html-words'

const entity = (text: string): string => ({ '&amp;': '&', '&#8212;': '—', '&nbsp;': '\u00a0' })[text] ?? text
const wordsOf = (source: string) => readHtmlWords(source, entity)

const SOURCE = `<!doctype html><html><head><title>Yield</title><style>p { color: red }</style></head><body>
<h1>Spring yield</h1>
<!-- not shown -->
<p class="a > b">Beds 3 &amp; 7 gave <b>a third</b> less&nbsp;&#8212; than planned.
<p>Sow a < b & c.
<script>if (a < b) document.title = 'x'</script><textarea>note</textarea><select><option>One</option></select>
<noscript>none</noscript><template><p>later</p></template>
<table><tr><td>Details</td><td>Bed 3</td></tr><tr><td>Details</td><td>Bed 7</td></tr></table>
</body></html>`

const rangeOf = (text: string, nth = 0) => {
  let from = SOURCE.indexOf(text)
  for (let i = 0; i < nth; i++) from = SOURCE.indexOf(text, from + 1)
  return { from, to: from + text.length }
}

describe('readHtmlWords', () => {
  it('holds the text of the page without white space, tags, scripts and form fields', () => {
    expect(wordsOf(SOURCE).page.text).toBe('\nSpringyieldBeds3&7gaveathirdless—thanplanned.Sowa<b&c.DetailsBed3DetailsBed7\n')
  })
})

describe('a place on the page and in the source', () => {
  const words = wordsOf(SOURCE)
  const there = (range: { from: number; to: number }, of = words) => {
    const anchor = pageAnchorAt(SOURCE, range, words)
    return anchor && findOnPage('', anchor, of)
  }

  it('leads there and back, across markup and entities', () => {
    const range = rangeOf('3 &amp; 7 gave <b>a third</b> less&nbsp;&#8212;')
    expect(there(range)).toEqual(range)
    // From the first word to the last: markup at the ends is no word.
    expect(there(rangeOf('<b>a third</b>'))).toEqual(rangeOf('a third'))
  })

  it('tells equal words apart by what is around them', () => {
    expect(there(rangeOf('Details', 1))).toEqual(rangeOf('Details', 1))
  })

  it('has no place on the page for a tag, a script or nothing', () => {
    for (const text of ['class="a > b"', "document.title = 'x'", '\n']) expect(pageAnchorAt(SOURCE, rangeOf(text), words)).toBeNull()
  })

  it('is found in changed source where the words are the same, and not where they changed', () => {
    const anchor = pageAnchorAt(SOURCE, rangeOf('gave <b>a third</b> less'), words)
    const moved = SOURCE.replace('<h1>Spring yield</h1>', '<h1>Spring yield 2026</h1>').replace('<b>a third</b>', 'a third')
    const at = moved.indexOf('gave a third less')
    expect(findOnPage(moved, anchor, wordsOf(moved))).toEqual({ from: at, to: at + 'gave a third less'.length })
    const changed = SOURCE.replace('a third', 'a half')
    expect(findOnPage(changed, anchor, wordsOf(changed))).toBeNull()
  })

  it('has no place in the source for a block or an area', () => {
    const block = {
      kind: 'block', tag: 'p', id: '', label: '', media: '', place: 'x', around: 'x', near: 'x', shape: 'x', page: 'x',
      beside: 1, alone: true, once: true, text: pageAnchorAt(SOURCE, rangeOf('Spring yield'), words)
    }
    expect(readPageAnchor(block)).not.toBeNull()
    for (const anchor of [block, { kind: 'area', id: 'a' }]) expect(findOnPage(SOURCE, anchor, words)).toBeNull()
  })

  it('takes no broken anchor from a stored review', () => {
    for (const broken of [null, {}, { kind: 'text', head: 'x' }]) expect(findOnPage(SOURCE, broken, words)).toBeNull()
  })
})
