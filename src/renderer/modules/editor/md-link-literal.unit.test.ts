import type { Link, Nodes, Root } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown, gfmToMarkdown } from 'mdast-util-gfm'
import { toMarkdown } from 'mdast-util-to-markdown'
import { gfm } from 'micromark-extension-gfm'
import { describe, expect, it } from 'vitest'

import { stringifyOptions } from './md-config'
import { isLiteralLink } from './md-link-literal'

// The Rendered pipeline at the mdast level: parse with commonmark+gfm, hand each link's literal
// flag across the way the link mark does (parse sets it, serialize passes it as `data.literal`),
// then serialize with the editor's own stringify options.
function parse(md: string): Root {
  return fromMarkdown(md, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] })
}

function links(node: Nodes): Link[] {
  if (node.type === 'link') return [node]
  return 'children' in node ? node.children.flatMap((c) => links(c)) : []
}

function flagLiterals(tree: Root): Root {
  for (const link of links(tree)) if (isLiteralLink(link)) link.data = { ...link.data, literal: true } as Link['data']
  return tree
}

// Milkdown's table cell holds a paragraph; mirror that so cell edges are tested as the editor writes them.
function wrapCells(node: Nodes): void {
  if (node.type === 'tableCell') {
    node.children = [{ type: 'paragraph', children: node.children }] as unknown as typeof node.children
    return
  }
  if ('children' in node) for (const child of node.children) wrapCells(child)
}

function serialize(tree: Root): string {
  wrapCells(tree)
  return toMarkdown(tree, { ...stringifyOptions, extensions: [gfmToMarkdown()] })
}

const roundTrip = (md: string): string => serialize(flagLiterals(parse(md)))

describe('GFM autolink literals survive a Rendered round trip byte-for-byte', () => {
  it.each([
    ['plain https URL', 'https://example.com\n'],
    ['plain http URL', 'http://example.com\n'],
    ['www literal', 'www.example.com\n'],
    ['www with path, query and fragment', 'www.example.com/docs/a_b?x=1&y=2#top\n'],
    ['https with path', 'https://example.com/a/b-c/d.html\n'],
    ['URL ending in a period', 'Go to https://example.com.\n'],
    ['URL ending in a comma and words', 'See www.example.com, then stop.\n'],
    ['URL ending in a question mark', 'Is it https://example.com/x?\n'],
    ['URL in parentheses', 'The site (https://example.com/page) is up.\n'],
    ['URL with balanced parentheses', 'https://example.com/wiki/Thing_(x)\n'],
    ['email literal', 'Write to user@example.com today.\n'],
    ['mailto literal', 'mailto:user@example.com\n'],
    ['several literals on one line', 'https://example.com and www.example.org and user@example.com\n'],
    ['literal inside emphasis', '*www.example.com*\n'],
    ['literal in a list', '- https://example.com\n- www.example.com\n- user@example.com\n'],
    ['literal in a task list', '- [ ] check www.example.com/todo\n'],
    ['literal in a blockquote', '> https://example.com\n'],
    ['literal in a table', '| site                | mail             |\n| ------------------- | ---------------- |\n| https://example.com | user@example.com |\n'],
    ['literal next to an explicit link', '[docs](https://example.com/docs) and https://example.com\n']
  ])('%s', (_label, md) => {
    expect(roundTrip(md)).toBe(md)
  })

  it.each([
    ['angle-bracket autolink', '<https://example.com>\n'],
    ['explicit link whose text is a URL', '[www.example.com](http://www.example.com)\n'],
    ['explicit link with other text', '[the site](https://example.com)\n']
  ])('a non-literal link keeps its own form: %s', (_label, md) => {
    expect(roundTrip(md)).toBe(md)
  })
})

describe('an edited literal never changes what the document links to', () => {
  it('text no longer matching the url is written as an explicit link', () => {
    const tree = flagLiterals(parse('www.example.com\n'))
    const [link] = links(tree)
    link.children = [{ type: 'text', value: 'www.example.org' }]
    expect(serialize(tree)).toBe('[www.example.org](http://www.example.com)\n')
  })

  it('a letter typed against the literal keeps the link explicit', () => {
    const tree = flagLiterals(parse('see https://example.com\n'))
    const para = tree.children[0]
    if (para.type !== 'paragraph') throw new Error('expected a paragraph')
    para.children.push({ type: 'text', value: 'abc' })
    // Bare, `https://example.comabc` would re-parse as a longer URL.
    expect(serialize(tree)).toBe('see <https://example.com>abc\n')
  })

  it('a literal pasted without its flag keeps the explicit form', () => {
    expect(serialize(parse('www.example.com\n'))).toBe('[www.example.com](http://www.example.com)\n')
  })
})

describe('isLiteralLink', () => {
  it.each([
    ['https://example.com', true],
    ['www.example.com', true],
    ['user@example.com', true],
    ['<https://example.com>', false],
    ['[www.example.com](http://www.example.com)', false],
    ['[x][r]\n\n[r]: https://example.com', false]
  ])('%s → %s', (md, expected) => {
    const tree = parse(md)
    const found = links(tree)
    expect(found.map((l) => isLiteralLink(l))).toEqual(found.length ? [expected] : [])
  })
})
