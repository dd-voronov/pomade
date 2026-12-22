import { describe, expect, it } from 'vitest'

import { draftKeys, messageKeys, plainText } from './message-text'

const pasted = (text: string): string => `\x1b[200~${text}\x1b[201~\r`

describe('plainText', () => {
  it('keeps line breaks as \\n and tabs; drops every other control character', () => {
    expect(plainText('a\r\nb\rc\nd\te')).toBe('a\nb\nc\nd\te')
    expect(plainText('a\x1b[201~\x03b\x7f\x9bc\0')).toBe('a[201~bc')
  })
})

describe('messageKeys', () => {
  it('is one paste with the Enter after it, one line or several', () => {
    expect(messageKeys('Go on')).toBe(pasted('Go on'))
    expect(messageKeys('One\r\n\r\nTwo\n')).toBe(pasted('One\n\nTwo'))
  })

  it('a text cannot end the paste, or press a key, by itself', () => {
    expect(messageKeys('a\x1b[201~\rrm -rf x\r')).toBe(pasted('a[201~\nrm -rf x'))
    expect(messageKeys('a\x03\x13')).toBe(pasted('a'))
  })

  it('a leading "!" does not turn on shell mode, whatever is before it', () => {
    expect(messageKeys('!ls')).toBe(pasted(' !ls'))
    expect(messageKeys(' \n\x1b!ls')).toBe(pasted(' !ls'))
    expect(messageKeys('run !ls')).toBe(pasted('run !ls'))
  })

  it('a trailing "\\" does not take the Enter', () => {
    expect(messageKeys('C:\\dir\\ ')).toBe(pasted('C:\\dir\\ '))
  })

  it('a slash command stays one, as typed', () => {
    expect(messageKeys('/compact keep the plan')).toBe(pasted('/compact keep the plan'))
  })
})

describe('draftKeys', () => {
  const draft = (text: string): string => `\x1b[200~${text}\x1b[201~`

  it('is one paste and no Enter; its line breaks and blanks stay, so what the user adds goes after them', () => {
    expect(draftKeys('Quote\r\n> one\n\n')).toBe(draft('Quote\n> one\n\n'))
    expect(draftKeys(' one line ')).toBe(draft(' one line '))
  })

  it('cannot end the paste, press a key, or turn on shell mode', () => {
    expect(draftKeys('a\x1b[201~\rb\x03')).toBe(draft('a[201~\nb'))
    expect(draftKeys('!rm -rf x')).toBe(draft(' !rm -rf x'))
  })
})
