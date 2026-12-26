import { describe, expect, it } from 'vitest'

import { parseFrontmatter } from 'pomade-kit/frontmatter'

import { frontmatterLines, textProps, valuesRepeat, valuesToOffer } from './fm-values'

const props = (...lines: string[]): Record<string, string | null> =>
  Object.fromEntries(textProps(lines).map((p) => [p.key, p.value]))
const times = (n: number, value: string): string[] => Array.from({ length: n }, () => value)
const distinct = (n: number, prefix: string): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`)

describe('frontmatterLines', () => {
  it('returns the lines of the leading block, with LF or CRLF', () => {
    expect(frontmatterLines('---\na: 1\nb: 2\n---\nBody')).toEqual(['a: 1', 'b: 2'])
    expect(frontmatterLines('---\r\na: 1\r\n---\r\nBody')).toEqual(['a: 1'])
    expect(frontmatterLines('---\na: 1\n...\n')).toEqual(['a: 1'])
    expect(frontmatterLines('---\n---\nstatus: body\n---\n')).toEqual([])
    expect(frontmatterLines('---\na: 1\n---')).toEqual(['a: 1'])
  })

  it('is null without a closed leading block', () => {
    expect(frontmatterLines('# Title\n---\na: 1\n---\n')).toBeNull()
    expect(frontmatterLines('---\na: 1\n')).toBeNull()
    expect(frontmatterLines('')).toBeNull()
  })
})

describe('textProps', () => {
  it('drops comments and quotes', () => {
    expect(
      props('status: done # since May', 'priority: "P1"', "owner: 'Nora''s team'", 'tag: a#b', '"quoted key": x')
    ).toEqual({ status: 'done', priority: 'P1', owner: "Nora's team", tag: 'a#b', 'quoted key': 'x' })
  })

  it('leaves out values of the other row types and empty ones', () => {
    expect(
      props(
        'date: 2026-06-15',
        'quotedDate: "2026-06-15"',
        'done: false',
        'quotedBool: "true"',
        'none: null',
        'tilde: ~',
        'empty:',
        'blank: ""',
        'todo: # later',
        'list: [a, b]',
        'map: {a: 1}',
        'anchor: &x a',
        'alias: *x',
        'unclosed: "a # b"',
        '# comment: x',
        '  nested: x',
        '- item: x'
      )
    ).toEqual({})
  })

  it('leaves out values that run over several lines', () => {
    expect(
      props(
        'folded: >',
        '  one',
        'literal: |-',
        '  status: done',
        'plain: starts here',
        '',
        '  goes on',
        'items:',
        '- a',
        'status: done',
        '  # an indented comment',
        '',
        'last: x'
      )
    ).toEqual({ status: 'done', last: 'x' })
  })

  it('keeps yes, numbers and values with a colon inside', () => {
    expect(props('a: yes', 'b: 3', 'c: 1.0', 'd: 10:30', 'e: -5')).toEqual({
      a: 'yes', b: '3', c: '1.0', d: '10:30', e: '-5'
    })
  })

  it('marks a long value instead of keeping it', () => {
    expect(props(`note: ${'x'.repeat(40)}`, `summary: ${'x'.repeat(41)}`)).toEqual({
      note: 'x'.repeat(40),
      summary: null
    })
  })

  it('gives what the Properties panel shows on its text and number rows', () => {
    const lines = [
      'status: in-progress # now',
      'priority: "P1"',
      "owner: 'Nora''s team'",
      'tab: "a\\tb"',
      'count: 3',
      'time: 10:30',
      'due: 2026-06-15',
      'done: True',
      'tags: [a]',
      'folded: >-',
      '  text',
      'answer: yes'
    ]
    const shown = parseFrontmatter(`---\n${lines.join('\n')}\n---\n`)
      .rows.filter((r) => r.type === 'string' || r.type === 'number')
      .map((r) => [r.key, r.scalar])
    // A folded block without a line break inside reads as text; only its first line, `>-`, would show.
    expect(props(...lines)).toEqual(Object.fromEntries(shown.filter(([k]) => k !== 'folded')))
  })
})

describe('valuesRepeat', () => {
  it('is true for the closed sets of a ticket folder', () => {
    expect(valuesRepeat(['backlog', 'backlog', 'done', 'done', 'done', 'in-progress'])).toBe(true)
    expect(valuesRepeat(['P0', 'P1', 'P1', 'P2', 'P2', 'P3'])).toBe(true)
  })

  it('is false for titles, ids and free text, with a few equal ones too', () => {
    expect(valuesRepeat(distinct(50, 'T-'))).toBe(false)
    expect(valuesRepeat([...distinct(20, 'Title '), 'Untitled', 'Untitled', 'Untitled'])).toBe(false)
    expect(valuesRepeat([...times(3, 'short'), null, null, null, null])).toBe(false)
  })

  it('needs two documents', () => {
    expect(valuesRepeat([])).toBe(false)
    expect(valuesRepeat(['done'])).toBe(false)
    expect(valuesRepeat(['done', 'done'])).toBe(true)
  })
})

describe('valuesToOffer', () => {
  it('puts the folder first, then the rest, the most used first in each', () => {
    expect(
      valuesToOffer({
        own: ['backlog'],
        folder: ['done', 'done', 'done', 'backlog', 'review', 'review'],
        rest: [...times(9, 'active'), ...times(5, 'done'), ...times(7, 'draft')]
      })
    ).toEqual(['done', 'review', 'backlog', 'active', 'draft'])
  })

  it('orders equally used values by name, numbers by size', () => {
    expect(valuesToOffer({ own: [], folder: ['10', '9', '10', '9'], rest: [] })).toEqual(['9', '10'])
  })

  it('does not offer a value only this document has', () => {
    expect(valuesToOffer({ own: ['dnoe'], folder: ['done', 'done'], rest: [] })).toEqual(['done'])
  })

  it('offers nothing for a title, whatever the rest looks like', () => {
    const rest = times(30, 'README')
    expect(valuesToOffer({ own: ['Title 0'], folder: distinct(30, 'Title '), rest })).toEqual([])
  })

  it('lets the rest of the workspace speak for a small folder', () => {
    const rest = [...times(4, 'done'), ...times(3, 'backlog')]
    expect(valuesToOffer({ own: ['draft'], folder: ['review'], rest })).toEqual(['review', 'done', 'backlog'])
    expect(valuesToOffer({ own: ['draft'], folder: [], rest })).toEqual(['done', 'backlog'])
    expect(valuesToOffer({ own: ['draft'], folder: ['review'], rest: [] })).toEqual([])
  })

  it('keeps out the values of a rest where they rarely repeat', () => {
    expect(valuesToOffer({ own: [], folder: ['a', 'a', 'b'], rest: distinct(50, 'Name ') })).toEqual(['a', 'b'])
  })

  it('stops at 100 values', () => {
    const folder = distinct(150, 'v').flatMap((v) => [v, v])
    expect(valuesToOffer({ own: [], folder, rest: [] })).toHaveLength(100)
  })
})
