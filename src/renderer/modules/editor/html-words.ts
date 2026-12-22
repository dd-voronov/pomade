// Pomade — T-390 (E-057): an html file's source as the words its page shows, with the way back to the
// source, so that a comment made on the page (Rendered) is found in the source (Raw) and one made in the
// source on the page. The words are read as the kit's script reads them in the page: the text of the body
// without white space, and without what is no text there (scripts, styles, form fields). A page that its own
// scripts write has other words than its source; those are found in the one place only.

import { htmlLanguage } from '@codemirror/lang-html'
import { findText, PAGE_EDGE, PageText, readPageAnchor, textAnchor, type PageAnchor } from 'pomade-kit/page-comments'

import type { TextRange } from './comment-text'

/** The elements the kit's script skips. */
const NOT_TEXT = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'select', 'title', 'iframe'])

export interface HtmlWords {
  page: PageText
  /** Where each character of the page's text starts and ends in the source; an entity is several long. */
  from: Int32Array
  to: Int32Array
}

const entities = new Map<string, string>()

/** What `&amp;` or `&#8212;` stands for. */
function browserEntity(entity: string): string {
  let text = entities.get(entity)
  if (text === undefined) {
    text = new DOMParser().parseFromString(entity, 'text/html').body.textContent ?? entity
    entities.set(entity, text)
  }
  return text
}

export function readHtmlWords(source: string, entityText: (entity: string) => string = browserEntity): HtmlWords {
  let text = PAGE_EDGE
  const from = [0]
  const to = [0]
  const put = (words: string, start: number, whole: number | null): void => {
    for (let i = 0; i < words.length; i++) {
      if (/\s/.test(words[i])) continue
      text += words[i]
      from.push(whole === null ? start + i : start)
      to.push(whole === null ? start + i + 1 : whole)
    }
  }
  htmlLanguage.parser.parse(source).iterate({
    enter: (node) => {
      switch (node.name) {
        case 'Element': {
          const name = node.node.firstChild?.getChild('TagName')
          return !(name && NOT_TEXT.has(source.slice(name.from, name.to).toLowerCase()))
        }
        case 'Text':
        case 'InvalidEntity':
        case 'IncompleteTag':
          put(source.slice(node.from, node.to), node.from, null)
          return false
        case 'EntityReference':
        case 'CharacterReference':
          put(entityText(source.slice(node.from, node.to)), node.from, node.to)
          return false
        default:
          return true
      }
    }
  })
  text += PAGE_EDGE
  from.push(source.length)
  to.push(source.length)
  return { page: new PageText(text), from: Int32Array.from(from), to: Int32Array.from(to) }
}

let last: { source: string; words: HtmlWords } | null = null

/** The words of the source read last are kept: every comment of a file asks for the same ones. */
function wordsOf(source: string): HtmlWords {
  if (last?.source !== source) last = { source, words: readHtmlWords(source) }
  return last.words
}

/** Where the place `stored` on a page is in the page's source; null when it is not certain or not there, and for a
 *  block or an area, which only the page itself has. */
export function findOnPage(source: string, stored: unknown, words = wordsOf(source)): TextRange | null {
  const anchor = readPageAnchor(stored)
  const span = anchor?.kind === 'text' ? findText(words.page, anchor) : null
  return span && { from: words.from[span.start], to: words.to[span.end - 1] }
}

/** The place on the page of what the source says in `range`; null when the page shows nothing of it. */
export function pageAnchorAt(source: string, range: TextRange, words = wordsOf(source)): PageAnchor | null {
  // The first and the last entry are the page's edges.
  let start = 1
  while (start < words.from.length - 1 && words.from[start] < range.from) start++
  let end = start
  while (end < words.to.length - 1 && words.to[end] <= range.to) end++
  return end > start ? textAnchor(words.page, { start, end }) : null
}

/** What the page shows of the source in `range`, on one line. */
export function pageWordsIn(source: string, range: TextRange): string {
  const { body } = new DOMParser().parseFromString(source.slice(range.from, range.to), 'text/html')
  for (const el of body.querySelectorAll([...NOT_TEXT].join())) el.remove()
  return (body.textContent ?? '').replace(/\s+/g, ' ').trim()
}
