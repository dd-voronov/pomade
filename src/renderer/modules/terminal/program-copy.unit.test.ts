import { describe, expect, it } from 'vitest'

import { parseOsc52 } from './program-copy'

const bytesB64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))
const b64 = (text: string): string => bytesB64(new TextEncoder().encode(text))

describe('parseOsc52', () => {
  it('reads the text of a clipboard write, whatever the selection targets', () => {
    expect(parseOsc52(`c;${b64('hello world')}`)).toBe('hello world')
    expect(parseOsc52(`;${b64('no targets')}`)).toBe('no targets')
    expect(parseOsc52(`pc;${b64('two targets')}`)).toBe('two targets')
  })

  it('decodes UTF-8 and keeps line breaks', () => {
    expect(parseOsc52(`c;${b64('Grüße — 日本\nline two')}`)).toBe('Grüße — 日本\nline two')
  })

  it('is null for a query, an emptying write, or no separator', () => {
    expect(parseOsc52('c;?')).toBeNull()
    expect(parseOsc52('c;')).toBeNull()
    expect(parseOsc52(b64('no separator'))).toBeNull()
  })

  it('is null for a payload that is not base64 of valid UTF-8', () => {
    expect(parseOsc52('c;not base64!')).toBeNull()
    expect(parseOsc52(`c;${bytesB64(new Uint8Array([0xff, 0xfe, 0x41]))}`)).toBeNull()
  })
})
