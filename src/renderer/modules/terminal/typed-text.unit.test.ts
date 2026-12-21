import { describe, expect, it } from 'vitest'

import { takesBracketedPaste, typedText } from './typed-text'

describe('takesBracketedPaste', () => {
  it('follows the last time the mode was set', () => {
    expect(takesBracketedPaste('')).toBe(false)
    expect(takesBracketedPaste('\x1b[?2004h% ')).toBe(true)
    // The shell's prompt had it, and gave it up for the program it runs.
    expect(takesBracketedPaste('\x1b[?2004h% agent\x1b[?2004l\r\nready')).toBe(false)
    expect(takesBracketedPaste('\x1b[?2004l\x1b[?1004;2004h> ')).toBe(true)
  })
})

describe('typedText', () => {
  it('types one line as it is', () => {
    expect(typedText('find one', false)).toBe('find one')
    expect(typedText('find one', true)).toBe('find one')
  })
  it('pastes several lines, or makes them one', () => {
    expect(typedText('a\r\nb\rc', true)).toBe('\x1b[200~a\nb\nc\x1b[201~')
    expect(typedText('a\n  b\n\n', false)).toBe('a b ')
  })
  it('lets no text end the paste, submit or interrupt', () => {
    expect(typedText('a\x1b[201~\rrm\x03\n', true)).toBe('\x1b[200~a[201~\nrm\n\x1b[201~')
    expect(typedText('a\rb', false)).toBe('a b')
  })
})
