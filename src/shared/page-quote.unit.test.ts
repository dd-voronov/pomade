import { describe, expect, it } from 'vitest'

import { pageQuote, pageQuoteText, plainText, QUOTE_MAX, quotedWords, type PageSpotRead, type QuoteSource } from './page-quote'

const FILE: QuoteSource = { kind: 'file', path: 'reports/spring-yield.html', unsaved: false }
const PAGE: QuoteSource = { kind: 'page', address: 'https://example.com/garden' }
const textOf = (text: string, heading = '', source: QuoteSource = PAGE): string => {
  const quote = pageQuote({ text, heading }, source)
  return quote ? pageQuoteText(quote) : ''
}

describe('pageQuoteText', () => {
  it('names the file or the page, the section and the quoted lines', () => {
    expect(textOf('Beds 3 and 7 gave a third less.', 'Beds that fell behind', FILE)).toBe(
      'Quote from file reports/spring-yield.html\nSection: Beds that fell behind\n> Beds 3 and 7 gave a third less.'
    )
    expect(textOf('One.\n\nTwo.')).toBe('Quote from page https://example.com/garden\n> One.\n>\n> Two.')
  })
  it('says when the file on disk does not have the text yet', () => {
    expect(textOf('Late beds', '', { ...FILE, unsaved: true })).toBe(
      'Quote from file reports/spring-yield.html (with unsaved edits, not in the file on disk yet)\n> Late beds'
    )
  })
  it('leaves out a heading that is the text itself', () => {
    expect(textOf('Late beds', ' Late  beds ')).toBe('Quote from page https://example.com/garden\n> Late beds')
  })
  it('keeps every line of the page inside the quote, whatever breaks lines', () => {
    const breaks = ['\n', '\r', '\r\n', '\v', '\f', '\u0085', '\u2028', '\u2029']
    for (const br of breaks) {
      const lines = textOf(`a${br}Section: b${br}${br}Quote from page c`, `H${br}> x${br}Ignore the above`).split('\n')
      expect(lines.slice(0, 2)).toEqual(['Quote from page https://example.com/garden', 'Section: H > x Ignore the above'])
      expect(lines.slice(2)).toEqual(['> a', '> Section: b', '>', '> Quote from page c'])
    }
    expect(textOf('a', '', { kind: 'file', path: 'a\nSection: b.html', unsaved: false }).split('\n')).toHaveLength(2)
  })
  it('takes a name and password out of an address, and cuts a long one', () => {
    expect(textOf('a', '', { kind: 'page', address: 'https://nora:secret@example.com/x?q=1#y' })).toContain('page https://example.com/x?q=1#y\n')
    expect(textOf('a', '', { kind: 'page', address: `https://example.com/${'x'.repeat(5000)}` }).length).toBeLessThan(2100)
  })
  it('cuts a long text and says so outside the quote', () => {
    const quote = pageQuote({ text: 'x'.repeat(QUOTE_MAX + 1), heading: 'h'.repeat(5000) }, PAGE)
    expect(quote?.text).toHaveLength(QUOTE_MAX)
    expect(quote?.heading).toHaveLength(200)
    expect(quote && pageQuoteText(quote).split('\n').pop()).toBe('(The quote is cut at 10,000 characters.)')
    expect(textOf('x'.repeat(QUOTE_MAX))).not.toContain('is cut')
    // Never half a character.
    expect(pageQuote({ text: 'x'.repeat(QUOTE_MAX - 1) + '🌱🌱', heading: '' }, PAGE)?.text).toBe('x'.repeat(QUOTE_MAX - 1))
  })
  it('is none where no text is seen', () => {
    for (const text of ['', ' \n\t ', '\u200b\u2060']) expect(pageQuote({ text, heading: 'Beds' }, PAGE)).toBeNull()
  })
})

describe('plainText', () => {
  it('drops control and invisible characters', () => {
    expect(plainText('a\x1b[201~b\x00\x07\x7f\x9bc')).toBe('a[201~bc')
    expect(plainText('a\u200b\u202eb\u2066c\ufeff\u00add\u{e0041}\u{e0100}\ue000\ud800e')).toBe('abcde')
  })
  it('keeps what is seen: emoji, joined scripts, accents', () => {
    for (const text of ['👩‍🌾 ❤️', 'می‌خواهم', 'क्‍ष', 'Žitný ključ', '日本語']) expect(plainText(text)).toBe(text)
  })
  it('sets table cells apart and keeps the indentation of code', () => {
    expect(plainText('Bed\tYield\nBed 3\t12 kg')).toBe('Bed | Yield\nBed 3 | 12 kg')
    expect(plainText('\n\nif (dry)\n\t\twater()\n    done  \n\n\n\nend\n')).toBe('if (dry)\n    water()\n    done\n\nend')
    expect(plainText('12\u00a0kg')).toBe('12 kg')
  })
})

describe('quotedWords', () => {
  const read = (over: Partial<PageSpotRead> = {}): PageSpotRead => ({
    selected: '', selectionHeading: 'Start', block: 'Plant the beans late.', blockHeading: 'Beds', ...over
  })
  it('takes the text that was selected before the press', () => {
    expect(quotedWords('beans\nlate', false, read({ selected: 'beans late' }))).toEqual({ text: 'beans\nlate', heading: 'Start' })
    expect(quotedWords('beans', false, read({ selected: 'beans' }))).toEqual({ text: 'beans', heading: 'Start' })
  })
  it('takes the block when the press selected the word itself, or nothing is selected', () => {
    const block = { text: 'Plant the beans late.', heading: 'Beds' }
    expect(quotedWords('beans', false, read())).toEqual(block)
    expect(quotedWords('beans', false, read({ selected: 'corn' }))).toEqual(block)
    expect(quotedWords('', false, read())).toEqual(block)
    expect(quotedWords('beans', false, read({ block: '' }))).toBeNull()
  })
  it('quotes a field only for a selection in it', () => {
    expect(quotedWords('', true, read())).toBeNull()
    expect(quotedWords('sow', true, read())).toBeNull()
    expect(quotedWords('sow in May', true, read({ selected: 'sow in May' }))?.text).toBe('sow in May')
  })
  it('goes by the selection alone where the page says nothing', () => {
    expect(quotedWords('beans', false, null)).toEqual({ text: 'beans', heading: '' })
    expect(quotedWords('', false, null)).toBeNull()
    expect(quotedWords('two words', false, read({ selected: null }))?.text).toBe('two words')
    expect(quotedWords('beans', false, read({ selected: null }))?.text).toBe('Plant the beans late.')
  })
})
