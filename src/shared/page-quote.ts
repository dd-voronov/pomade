// Pomade — E-054: the page quote — what a selection on a page, or a right-clicked spot, hands to an
// agent: the text, the nearest heading above it and where it comes from. `pageQuote` makes one and
// `pageQuoteText` is the one place that turns it into the agent's text.
//
// The text and the heading are the page's own words, so they are untrusted and end up in an agent's
// prompt. A quote therefore holds plain text only: no control or invisible characters, a capped length,
// the heading on one line; and in the agent's text every line of the page starts with `> `, so no line of it
// can pass for Pomade's or the Owner's.

import { isWebAddress } from './browser'

/** Where a quote comes from: a file (its path as Pomade's `Copy path` gives it) or a page's address.
 *  `unsaved`: the page showed the Editor's unsaved text, which the file on disk does not have. */
export type QuoteSource = { kind: 'file'; path: string; unsaved: boolean } | { kind: 'page'; address: string }

export interface PageQuote {
  text: string
  /** The nearest heading at or above the text; null when there is none, or it is the text itself. */
  heading: string | null
  source: QuoteSource
  /** The text was longer than `QUOTE_MAX` and ends early. */
  cut: boolean
}

/** The page's words, as read: not cleaned yet. */
export interface QuotedWords {
  text: string
  heading: string
}

/** What Pomade's script in the page says of the last right-click (main/page-quote.ts). */
export interface PageSpotRead {
  /** The text selected before the press; null when it is not known. macOS selects the word under the
   *  pointer as the menu opens, which is no selection of the Owner's. */
  selected: string | null
  /** The nearest heading above the start of the selection as it is now. */
  selectionHeading: string
  /** The block of text under the pointer; '' for none. */
  block: string
  blockHeading: string
}

export const QUOTE_MAX = 10_000
const HEADING_MAX = 200
const ADDRESS_MAX = 2000

/** Every control, format (zero-width, direction marks, tags), private-use and unpaired character, and
 *  the supplementary variation selectors: they show nothing, or not what the agent reads. The joiners stay
 *  (emoji, Persian, Hindi), and so do the Arabic number signs, which are visible. */
const UNSEEN = /(?![\u200c\u200d\u0600-\u0605\u06dd])[\p{Cc}\p{Cf}\p{Co}\p{Cs}]|[\u{e0100}-\u{e01ef}]/gu

/** `text` up to `max` characters. */
export function cappedText(text: string, max: number): string {
  if (text.length <= max) return text
  // Not in the middle of a character.
  return text.slice(0, max).replace(/[\ud800-\udbff]$/, '')
}

/** The page's text as plain lines: tabs between words (table cells) as ` | `, no more than one blank
 *  line in a row, none at the ends. */
export function plainText(text: string): string {
  return text
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(/^\t+/, (tabs) => '  '.repeat(tabs.length))
        .replace(/\t+/g, ' | ')
        .replace(UNSEEN, '')
        .replace(/[\p{Zs}]/gu, ' ')
        .trimEnd()
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '')
}

/** The page's words as plain text on one line. */
export function oneLine(text: string): string {
  return plainText(text).replace(/\s+/g, ' ').trim()
}

/** The address without a name and password in it. */
function publicAddress(address: string): string {
  if (!isWebAddress(address)) return address
  try {
    const u = new URL(address)
    u.username = ''
    u.password = ''
    return u.href
  } catch {
    return address
  }
}

/** The quote of the page's `words`; null when they hold no visible text. */
export function pageQuote(words: QuotedWords, source: QuoteSource): PageQuote | null {
  const all = plainText(words.text)
  if (!all) return null
  const text = cappedText(all, QUOTE_MAX).trimEnd()
  const heading = cappedText(oneLine(words.heading), HEADING_MAX).trimEnd()
  return {
    text,
    heading: heading && heading !== oneLine(all) ? heading : null,
    source:
      source.kind === 'file'
        ? { ...source, path: oneLine(source.path) }
        : { ...source, address: cappedText(oneLine(publicAddress(source.address)), ADDRESS_MAX) },
    cut: all.length > QUOTE_MAX
  }
}

/** The quote as an agent gets it. */
export function pageQuoteText({ text, heading, source, cut }: PageQuote): string {
  const from =
    source.kind === 'file'
      ? `Quote from file ${source.path}${source.unsaved ? ' (with unsaved edits, not in the file on disk yet)' : ''}`
      : `Quote from page ${source.address}`
  return [
    from,
    ...(heading ? [`Section: ${heading}`] : []),
    ...text.split('\n').map((line) => (line ? `> ${line}` : '>')),
    ...(cut ? [`(The quote is cut at ${QUOTE_MAX.toLocaleString('en-US')} characters.)`] : [])
  ].join('\n')
}

/** Whether two readings of a selection are the same text: spaces and line breaks may differ. */
function sameText(a: string, b: string): boolean {
  const start = (text: string): string => text.slice(0, 4000).replace(/\s+/g, '').slice(0, 1000)
  return start(a) === start(b)
}

/** What a right-click quotes: the text the Owner had selected, else the block under the pointer; null for
 *  neither. `selection` is the selected text as Chromium reports it, `inField` that the pointer is in a
 *  form field, where only a selection is quoted. */
export function quotedWords(selection: string, inField: boolean, read: PageSpotRead | null): QuotedWords | null {
  const block = read && !inField ? read.block : ''
  if (selection.trim()) {
    const own =
      read && read.selected !== null
        ? sameText(read.selected, selection)
        : // Not known: several words are nobody's but the Owner's, and one word is all there may be.
          /\S\s+\S/.test(selection) || !block.trim()
    if (own) return { text: selection, heading: read?.selectionHeading ?? '' }
  }
  return read && block.trim() ? { text: block, heading: read.blockHeading } : null
}
