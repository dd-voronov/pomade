// T-368 — the open-mode rule: what a plain open starts in, and what the file tree's other-view
// item offers per file type.

import { beforeEach, describe, expect, it } from 'vitest'

import { useAppSettingsStore } from '../../stores/app-settings-store'
import { hasBothViews, initialDocMode, modeForView, otherViewAction } from './open-mode'

function setSettings(md: 'raw' | 'rendered', formatting: 'keep' | 'adjust' = 'keep'): void {
  useAppSettingsStore.setState({ markdownDefaultMode: md, markdownFormatting: formatting })
}

beforeEach(() => setSettings('rendered'))

describe('initialDocMode', () => {
  it('opens a CSV as its table, whatever the markdown setting says', () => {
    expect(initialDocMode('data/people.csv')).toBe('rendered')
    expect(initialDocMode('DATA.CSV')).toBe('rendered')
    setSettings('raw')
    expect(initialDocMode('data/people.csv')).toBe('rendered')
  })

  it('opens an html file as its page, whatever the markdown setting says', () => {
    expect(initialDocMode('reports/may.html')).toBe('rendered')
    setSettings('raw')
    expect(initialDocMode('INDEX.HTM')).toBe('rendered')
  })

  it('follows the markdown settings for markdown', () => {
    expect(initialDocMode('a.md')).toBe('live')
    setSettings('rendered', 'adjust')
    expect(initialDocMode('a.mdx')).toBe('rendered')
    setSettings('raw')
    expect(initialDocMode('a.md')).toBe('raw')
  })

  it('opens every other file raw', () => {
    expect(initialDocMode('src/a.ts')).toBe('raw')
    expect(initialDocMode('data.tsv')).toBe('raw')
    expect(initialDocMode('README')).toBe('raw')
  })
})

describe('pictures', () => {
  it('open as pictures; only an SVG has a Raw', () => {
    expect(['a.png', 'a.SVG', 'x/a.ico'].map(initialDocMode)).toEqual(['rendered', 'rendered', 'rendered'])
    expect(modeForView('a.svg', 'raw')).toBe('raw')
    expect(modeForView('a.svg', 'rich')).toBe('rendered')
    expect(modeForView('a.png', 'raw')).toBe('rendered')
    expect(otherViewAction('a.svg')).toEqual({ view: 'raw', label: 'Open raw' })
  })
})

describe('hasBothViews', () => {
  it.each(['a.md', 'a.markdown', 'a.csv', 'a.html', 'a.svg'])('%s has both views', (p) => expect(hasBothViews(p)).toBe(true))
  it.each(['a.ts', 'a.json', 'a.tsv', 'a.png', 'Makefile'])('%s has one', (p) => expect(hasBothViews(p)).toBe(false))
})

describe('otherViewAction', () => {
  it('offers Open raw for markdown and CSV that open rich', () => {
    expect(otherViewAction('a.md')).toEqual({ view: 'raw', label: 'Open raw' })
    expect(otherViewAction('a.csv')).toEqual({ view: 'raw', label: 'Open raw' })
  })

  it('offers Open rendered for markdown when it opens raw, still Open raw for CSV', () => {
    setSettings('raw')
    expect(otherViewAction('a.md')).toEqual({ view: 'rich', label: 'Open rendered' })
    expect(otherViewAction('a.csv')).toEqual({ view: 'raw', label: 'Open raw' })
  })

  it('offers nothing for a file with one view', () => {
    expect(otherViewAction('a.ts')).toBeNull()
  })
})

describe('modeForView', () => {
  it('maps raw to raw', () => expect(modeForView('a.md', 'raw')).toBe('raw'))
  it('maps a CSV rich view to its table mode', () => expect(modeForView('a.csv', 'rich')).toBe('rendered'))
  it('maps markdown rich to the tab\'s own view, else the formatting default', () => {
    expect(modeForView('a.md', 'rich')).toBe('live')
    expect(modeForView('a.md', 'rich', 'rendered')).toBe('rendered')
    setSettings('rendered', 'adjust')
    expect(modeForView('a.md', 'rich')).toBe('rendered')
  })
})
