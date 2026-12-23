// Pomade — T-421: where a key goes while the user has an agent's page and the page has the keyboard.
// As over a focused page of the browser (`pageKeyAction`): Cmd+L is the address field, Pomade's window
// chords, its tab chords and the apps' shortcuts stay Pomade's, and the page gets the rest. One difference:
// this page cannot say that it left a key unused, so the application menu keeps its other chords (Cmd+B,
// Cmd+F, Cmd+Q, zoom, …) for itself.
//
// The editing chords go as the commands they stand for; the page then does them itself, with the Mac's own
// clipboard. That mapping follows Infinitary (MIT), src/renderer/src/cards/TaskBrowserView.tsx at commit
// 205dcebba.

import type { AgentPageInput } from '@shared/agent-pages'
import { pageKeyAction } from '@shared/browser'
import { modifiersOf } from './page-points'

type KeyInput = Extract<AgentPageInput, { kind: 'key' }>
export type PageKey = Omit<KeyInput, 'kind' | 'type'>
export type PageCommand = NonNullable<KeyInput['command']>

/** The fields of a `KeyboardEvent` this file reads. */
export interface PressedKey {
  key: string
  code: string
  keyCode: number
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  isComposing: boolean
}

/** The application menu's chords, beside those `pageKeyAction` names: with Cmd, the other modifiers and the
 *  key's character. Reload is the page's own. */
const MENU_CHORDS: ReadonlySet<string> = new Set([
  ',', 'f', 'shift w', 'b', 'shift b', 'alt i', '0', '=', 'shift =', 'shift +', '+', '-', 'q', 'h', 'alt h', 'm', 'ctrl f'
])
const RELOAD_CHORD = 'r'

const COMMANDS: Record<string, PageCommand> = { a: 'selectAll', c: 'copy', v: 'paste', x: 'cut', z: 'undo' }

export type KeyRoute =
  /** The page gets it. */
  | { to: 'page'; key: PageKey }
  /** Part of a composition or a dead key: the text field takes it, and the page gets the text it makes. */
  | { to: 'text' }
  | { to: 'address' }
  | { to: 'reload' }
  | { to: 'pomade' }

const PUNCTUATION: Record<string, string> = { Comma: ',', Equal: '=', Minus: '-' }

/** The key's character in a chord: a layout without Latin letters goes by the key's place. */
function chordKey(e: PressedKey): string {
  if (/^[!-~]$/.test(e.key)) return e.key.toLowerCase()
  return /^(?:Key|Digit)(.)$/.exec(e.code)?.[1].toLowerCase() ?? PUNCTUATION[e.code] ?? e.key.toLowerCase()
}

const chordOf = (e: PressedKey): string =>
  [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', chordKey(e)].filter(Boolean).join(' ')

function commandOf(e: PressedKey): PageCommand | undefined {
  if (!e.metaKey) return undefined
  const chord = chordOf(e)
  return chord === 'shift z' ? 'redo' : COMMANDS[chord]
}

/** The words a key types; none for a chord or a key without a character. */
function textOf(e: PressedKey): string | undefined {
  if (e.metaKey || e.ctrlKey) return undefined
  if (e.key === 'Enter') return '\r'
  return [...e.key].length === 1 ? e.key : undefined
}

export function routeKey(e: PressedKey, appChords: readonly string[]): KeyRoute {
  // 229: the input method has it.
  if (e.isComposing || e.key === 'Dead' || e.key === 'Process' || e.keyCode === 229) return { to: 'text' }
  if (e.metaKey) {
    const pomades = pageKeyAction(
      { type: 'keyDown', key: e.key, code: e.code, meta: e.metaKey, control: e.ctrlKey, alt: e.altKey, shift: e.shiftKey },
      appChords
    )
    if (pomades) return { to: pomades.kind === 'address' ? 'address' : 'pomade' }
    if (chordOf(e) === RELOAD_CHORD) return { to: 'reload' }
    if (MENU_CHORDS.has(chordOf(e))) return { to: 'pomade' }
  }
  return { to: 'page', key: pageKey(e) }
}

export function pageKey(e: PressedKey): PageKey {
  const text = textOf(e)
  const command = commandOf(e)
  return {
    key: e.key.slice(0, 32),
    code: e.code.slice(0, 32),
    keyCode: Math.min(255, Math.max(0, e.keyCode)),
    modifiers: modifiersOf(e),
    ...(text !== undefined ? { text } : {}),
    ...(command !== undefined ? { command } : {})
  }
}

/** The key of a command picked in a menu. */
export function commandKey(command: 'copy' | 'cut' | 'paste' | 'selectAll'): PageKey {
  const letter = { copy: 'c', cut: 'x', paste: 'v', selectAll: 'a' }[command]
  return { key: letter, code: `Key${letter.toUpperCase()}`, keyCode: letter.toUpperCase().charCodeAt(0), modifiers: 4, command }
}

/** The most a key carries, in UTF-16 units. The contract takes 4; Chromium drops the text of a key with more
 *  than 3. */
const TEXT_MAX = 3

/** Text that no single key typed (a composition, a dead key's letter, an emoji, dictation), as the keys
 *  that carry it: whole characters, a few at a time. */
export function textKeys(text: string): PageKey[] {
  const parts: string[] = []
  for (const char of text.replace(/\r\n|\n/g, '\r')) {
    const last = parts[parts.length - 1]
    const alone = char === '\r' || last === '\r'
    if (last !== undefined && !alone && last.length + char.length <= TEXT_MAX) parts[parts.length - 1] = last + char
    else parts.push(char)
  }
  return parts.map((part) =>
    part === '\r'
      ? { key: 'Enter', code: 'Enter', keyCode: 13, modifiers: 0, text: part }
      : { key: part, code: '', keyCode: 0, modifiers: 0, text: part }
  )
}
