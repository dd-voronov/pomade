import { beforeEach, describe, expect, it } from 'vitest'

import { mainAnswered } from '@shared/terminal-theme'
import { TerminalThemeTalk, type TerminalColours } from './terminal-theme'

const LIGHT: TerminalColours = ['#1f2933', '#ffffff', '#4fb8d8']
const DARK: TerminalColours = ['#eeeeee', '#101418', '#4fb8d8']
const TOLD_DARK = '\x1b[?997;1n'
const TOLD_LIGHT = '\x1b[?997;2n'

/** A terminal with a program (group 7) in front of its shell. */
let dark: boolean
let front: number | null
let running: Set<number>
let lookups: number
let written: string[]
let talk: TerminalThemeTalk

beforeEach(() => {
  dark = false
  front = 7
  running = new Set([7])
  lookups = 0
  written = []
  talk = new TerminalThemeTalk(
    {
      write: (data) => void written.push(data),
      frontGroup: async () => {
        lookups++
        return front
      },
      groupRuns: (group) => running.has(group)
    },
    () => ({ base: dark ? 'dark' : 'light', colours: dark ? DARK : LIGHT })
  )
})

const heard = (): string[] => written.splice(0)
/** Answers of the group lookups are in. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

async function subscribed(): Promise<void> {
  talk.push('\x1b[?2031h')
  await settle()
}

async function turn(): Promise<string[]> {
  dark = !dark
  await talk.themeChanged(true)
  return heard()
}

describe('questions', () => {
  it.each([
    ['text, ended by BEL', '\x1b]10;?\x07', ['\x1b]10;rgb:1f1f/2929/3333\x1b\\']],
    ['background, ended by ST', '\x1b]11;?\x1b\\', ['\x1b]11;rgb:ffff/ffff/ffff\x1b\\']],
    ['cursor', '\x1b]12;?\x07', ['\x1b]12;rgb:4f4f/b8b8/d8d8\x1b\\']],
    ['two in one', '\x1b]10;?;?\x07', ['\x1b]10;rgb:1f1f/2929/3333\x1b\\', '\x1b]11;rgb:ffff/ffff/ffff\x1b\\']],
    ['past the cursor', '\x1b]12;?;?\x07', ['\x1b]12;rgb:4f4f/b8b8/d8d8\x1b\\']],
    ['light or dark', '\x1b[?996n', [TOLD_LIGHT]],
    ['the mode, off', '\x1b[?2031$p', ['\x1b[?2031;2$y']],
    ['the mode, on', '\x1b[?2031h\x1b[?2031$p', ['\x1b[?2031;1$y']]
  ])('%s', (_name, asked, answers) => {
    talk.push(`before${asked}after`)
    expect(heard()).toEqual(answers)
  })

  it.each(['\x1b]11;?\x1b\\', '\x1b]10;?\x07', '\x1b[?996n', '\x1b[?2031$p'])('are answered once however %j is cut up', (asked) => {
    for (let at = 1; at < asked.length; at++) {
      talk.push(`x${asked.slice(0, at)}`)
      talk.push(`${asked.slice(at)}y`)
      expect(heard(), `cut at ${at}`).toHaveLength(1)
    }
    for (const char of asked) talk.push(char)
    expect(heard()).toHaveLength(1)
  })

  it.each([
    'plain text',
    '\x1b]4;1;?\x07',
    '\x1b]110\x07',
    '\x1b]7879;pomade:prompt;/Users/me\x07',
    '\x1b]2;11;?\x07',
    '\x1b[6n\x1b[?6n\x1b[c\x1b[0;10;11m\x1b[?1004h',
    '\x1b]11;?'
  ])('nothing answers %j', (printed) => {
    talk.push(printed)
    expect(heard()).toEqual([])
  })

  it('follow the theme in use', async () => {
    await turn()
    talk.push('\x1b]11;?\x07\x1b[?996n')
    expect(heard()).toEqual(['\x1b]11;rgb:1010/1414/1818\x1b\\', TOLD_DARK])
  })
})

describe('a colour a program set', () => {
  it.each([
    ['#abc', 'a0a0/b0b0/c0c0'],
    ['#A1B2C3', 'a1a1/b2b2/c3c3'],
    ['#a1fb2fc3f', 'a1a1/b2b2/c3c3'],
    ['rgb:f/0/8', 'ffff/0000/8888'],
    ['rgb:1e1e/2e2e/3e3e', '1e1e/2e2e/3e3e'],
    ['tomato', 'ffff/ffff/ffff'],
    ['rgb:ff/0/8', 'ffff/ffff/ffff']
  ])('%s is what it hears', (spec, colour) => {
    talk.push(`\x1b]11;${spec}\x07\x1b]11;?\x07`)
    expect(heard()).toEqual([`\x1b]11;rgb:${colour}\x1b\\`])
  })

  it('goes with its reset, and with a change of the theme', async () => {
    talk.push('\x1b]11;#000000\x07\x1b]111\x07\x1b]11;?\x07')
    expect(heard()).toEqual(['\x1b]11;rgb:ffff/ffff/ffff\x1b\\'])
    talk.push('\x1b]11;#000000\x07')
    await talk.themeChanged(false)
    talk.push('\x1b]11;?\x07')
    expect(heard()).toEqual(['\x1b]11;rgb:ffff/ffff/ffff\x1b\\'])
  })
})

describe('the report', () => {
  it('comes with each change between light and dark, to who asked', async () => {
    expect(await turn()).toEqual([])
    dark = false
    talk.push('\x1b[?1004;2031h')
    await settle()
    expect(heard()).toEqual([])
    expect(await turn()).toEqual([TOLD_DARK])
    expect(await turn()).toEqual([TOLD_LIGHT])
    await talk.themeChanged(false)
    expect(heard()).toEqual([])
  })

  it.each([
    ['the mode switched off', '\x1b[?2031l'],
    ['switched off with others', '\x1b[?1004;2031l'],
    ['a full reset', '\x1bc'],
    ['a soft reset', '\x1b[!p']
  ])('ends with %s', async (_name, ending) => {
    await subscribed()
    talk.push(ending)
    expect(await turn()).toEqual([])
  })

  it('ends with the terminal', async () => {
    await subscribed()
    talk.end()
    expect(await turn()).toEqual([])
  })

  it('never goes to the shell of a program that died', async () => {
    await subscribed()
    running.clear()
    front = null
    expect(await turn()).toEqual([])
    // The next program did not ask.
    front = 8
    running.add(8)
    expect(await turn()).toEqual([])
  })

  it('is over at the prompt after the program died, also when its number is used again', async () => {
    await subscribed()
    running.clear()
    await talk.atPrompt()
    running.add(7)
    expect(await turn()).toEqual([])
  })

  it('waits for a program in the background, which hears the next change once in front', async () => {
    await subscribed()
    front = null
    await talk.atPrompt()
    expect(await turn()).toEqual([])
    front = 7
    expect(await turn()).toEqual([TOLD_LIGHT])
  })

  it('goes to nobody when the program was gone before its group was known', async () => {
    front = null
    await subscribed()
    front = 7
    expect(await turn()).toEqual([])
  })

  it('looks the group up once for a mode switched in a loop', async () => {
    talk.push('\x1b[?2031h\x1b[?2031l'.repeat(50) + '\x1b[?2031h')
    await settle()
    expect(lookups).toBe(1)
    expect(await turn()).toEqual([TOLD_DARK])
  })
})

it("the view keeps back only its own answers to what main answered", () => {
  for (const own of ['\x1b]10;rgb:1f1f/2929/3333\x1b\\', '\x1b]12;rgb:4f4f/b8b8/d8d8\x1b\\', '\x1b[?2031;0$y']) expect(mainAnswered(own)).toBe(true)
  for (const other of ['\x1b]4;1;rgb:1f1f/2929/3333\x1b\\', '\x1b[?2004;1$y', '\x1b[?1;2c', '\x1b[I', 'a']) expect(mainAnswered(other)).toBe(false)
})
