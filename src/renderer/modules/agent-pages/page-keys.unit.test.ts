// Pomade — T-421: which keys an agent's page gets, and as what.

import { describe, expect, it } from 'vitest'

import { commandKey, pageKey, routeKey, textKeys, type PressedKey } from './page-keys'

const press = (key: string, code: string, more: Partial<PressedKey> = {}): PressedKey => ({
  key,
  code,
  keyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  isComposing: false,
  ...more
})
const cmd = (key: string, code: string, more: Partial<PressedKey> = {}): PressedKey => press(key, code, { metaKey: true, ...more })
const to = (e: PressedKey, chords: string[] = []): string => routeKey(e, chords).to

describe('plain keys', () => {
  it('go to the page with the character they type', () => {
    expect(routeKey(press('a', 'KeyA'), [])).toEqual({ to: 'page', key: { key: 'a', code: 'KeyA', keyCode: 65, modifiers: 0, text: 'a' } })
    expect(pageKey(press('é', 'Digit2')).text).toBe('é')
    expect(pageKey(press('Enter', 'Enter')).text).toBe('\r')
    expect(pageKey(press('ArrowLeft', 'ArrowLeft', { altKey: true }))).toMatchObject({ modifiers: 1 })
    expect(pageKey(press('ArrowLeft', 'ArrowLeft'))).not.toHaveProperty('text')
    expect(pageKey(press('a', 'KeyA', { ctrlKey: true }))).not.toHaveProperty('text')
  })

  it('leaves Esc and Tab to the page', () => {
    expect(to(press('Escape', 'Escape'))).toBe('page')
    expect(to(press('Tab', 'Tab'))).toBe('page')
  })

  it('leaves a composition and a dead key to the text field', () => {
    expect(to(press('Dead', 'KeyE', { altKey: true }))).toBe('text')
    expect(to(press('e', 'KeyE', { isComposing: true }))).toBe('text')
    expect(to(press('Process', 'KeyN', { keyCode: 229 }))).toBe('text')
  })
})

describe('chords with Cmd', () => {
  it('edit in the page', () => {
    const command = (e: PressedKey): string | undefined => {
      const route = routeKey(e, [])
      return route.to === 'page' ? route.key.command : route.to
    }
    expect(command(cmd('a', 'KeyA'))).toBe('selectAll')
    expect(command(cmd('c', 'KeyC'))).toBe('copy')
    expect(command(cmd('v', 'KeyV'))).toBe('paste')
    expect(command(cmd('x', 'KeyX'))).toBe('cut')
    expect(command(cmd('z', 'KeyZ'))).toBe('undo')
    expect(command(cmd('Z', 'KeyZ', { shiftKey: true }))).toBe('redo')
    // By the key's place under letters that are not Latin, by its letter otherwise (AZERTY's A).
    expect(command(cmd('с', 'KeyC'))).toBe('copy')
    expect(command(cmd('a', 'KeyQ'))).toBe('selectAll')
  })

  it('stay Pomade’s when they are Pomade’s, its menu’s or an app’s', () => {
    expect(to(cmd('t', 'KeyT'))).toBe('pomade')
    expect(to(cmd('w', 'KeyW'))).toBe('pomade')
    expect(to(cmd('G', 'KeyG', { shiftKey: true }))).toBe('pomade')
    expect(to(cmd('q', 'KeyQ'))).toBe('pomade')
    expect(to(cmd('b', 'KeyB'))).toBe('pomade')
    expect(to(cmd('+', 'Equal', { shiftKey: true }))).toBe('pomade')
    expect(to(cmd('k', 'KeyK'), ['Cmd+K'])).toBe('pomade')
  })

  it('are the bar’s for the address and Reload, and the page’s otherwise', () => {
    expect(to(cmd('l', 'KeyL'))).toBe('address')
    expect(to(cmd('r', 'KeyR'))).toBe('reload')
    expect(to(cmd('k', 'KeyK'))).toBe('page')
    expect(to(cmd('Enter', 'Enter'))).toBe('page')
  })
})

describe('text no single key typed', () => {
  it('goes in whole characters, three units at most, a line break as Enter', () => {
    expect(textKeys('é').map((k) => k.text)).toEqual(['é'])
    expect(textKeys('こんにちは').map((k) => k.text)).toEqual(['こんに', 'ちは'])
    expect(textKeys('a😀😀').map((k) => k.text)).toEqual(['a😀', '😀'])
    expect(textKeys('a\r\nb').map((k) => [k.key, k.text])).toEqual([
      ['a', 'a'],
      ['Enter', '\r'],
      ['b', 'b']
    ])
    expect(textKeys('')).toEqual([])
  })
})

it('a menu’s command is the chord it stands for', () => {
  expect(commandKey('copy')).toEqual({ key: 'c', code: 'KeyC', keyCode: 67, modifiers: 4, command: 'copy' })
  expect(commandKey('selectAll')).toMatchObject({ code: 'KeyA', keyCode: 65, command: 'selectAll' })
})
