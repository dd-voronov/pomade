// Pomade — what the programs in a terminal hear about the theme. Main answers, not the view: it reads
// every byte of every terminal, seen or not, once and in order, so a hidden or never opened tab answers
// too, and a view that repaints recorded output answers nothing again. An answer is written before the
// view has seen the question, so it comes ahead of the view's answers to what the program asked with it:
// programs ask for the device attributes last and take that answer for "nothing more comes".
//
//   OSC 10 / 11 / 12 ; ?    the text, background and cursor colour; a program that set one hears its own
//   CSI ? 996 n             is the theme dark or light?  → CSI ? 997 ; 1 (dark) or 2 (light) n
//   CSI ? 2031 h / l        tell me when that changes / no longer → the same report, unasked
//   CSI ? 2031 $ p          is that mode on?
//
// An unasked report typed into a shell's prompt would be garbage there. Programs die without switching
// the mode off, so it belongs to the process group that was in front when it was switched on, and a
// report is written only while that group is in front again.

import type { ThemeBase } from '@shared/themes'

/** `#rrggbb` each, in the order of OSC 10, 11 and 12. */
export type TerminalColours = readonly [text: string, background: string, cursor: string]

export interface ThemeTerm {
  /** Type into the program. */
  write(data: string): void
  /** The process group in front; null = the shell's own, or not known. */
  frontGroup(): Promise<number | null>
  /** Whether any process of the group is left. */
  groupRuns(group: number): boolean
}

/** An OSC (its number, its text) up to its end, a CSI (its mark, numbers, final), or a full reset. An ESC
 *  ends an OSC, whatever follows it. */
const SEQUENCE = /\x1b(?:\](\d+)(?:;([^\x07\x1b\x9c\x18\x1a]*))?(?:[\x07\x9c]|(?=\x1b))|\[([?!]?)([\d;]*)(\$?[@-~])|c)/g
/** The start of one that matters here, cut off by the end of a chunk. */
const UNFINISHED = /^\x1b(?:\](?:1(?:0|2|1[0-2]?)?(?:;[^\x07\x1b\x9c\x18\x1a]*)?)?|\[[?!]?[\d;]*\$?)?$/
/** Longer than any of them. */
const UNFINISHED_MAX = 256

const REPORT_MODE = '2031'

/** A colour as programs write it (`#rgb` to `#rrrrggggbbbb`, `rgb:r/g/b` to `rgb:rrrr/gggg/bbbb`), as
 *  `rrrr/gggg/bbbb`; null = none. Rounded to 8 bits a channel, as the view draws it. */
function parseColour(spec: string): string | null {
  const low = spec.toLowerCase()
  const slashed = /^rgb:([\da-f]{1,4})\/([\da-f]{1,4})\/([\da-f]{1,4})$/.exec(low)
  const hashed = /^#((?:[\da-f]{3}){1,4})$/.exec(low)
  let bytes: number[]
  if (slashed) {
    const parts = slashed.slice(1)
    if (parts.some((p) => p.length !== parts[0]!.length)) return null
    bytes = parts.map((p) => Math.round((parseInt(p, 16) / (16 ** p.length - 1)) * 255))
  } else if (hashed) {
    const digits = hashed[1]!
    const width = digits.length / 3
    bytes = [0, 1, 2].map((i) => parseInt(digits.slice(i * width, (i + 1) * width).padEnd(2, '0').slice(0, 2), 16))
  } else return null
  return bytes.map((b) => b.toString(16).padStart(2, '0').repeat(2)).join('/')
}

/** One terminal's side of the talk. */
export class TerminalThemeTalk {
  private rest = ''
  /** Colours a program set, over the theme's. */
  private set: (string | null)[] = [null, null, null]
  /** The group that asked to be told; undefined = nobody did. */
  private asked: Promise<number | null> | undefined
  /** The question under way which group is in front: a program that switches the mode in a loop asks once. */
  private lookup: Promise<number | null> | undefined

  constructor(
    private readonly term: ThemeTerm,
    private readonly theme: () => { base: ThemeBase; colours: TerminalColours }
  ) {}

  /** What a program printed, chunk by chunk. */
  push(chunk: string): void {
    const data = this.rest + chunk
    this.rest = ''
    const last = data.lastIndexOf('\x1b')
    if (last < 0) return
    for (const m of data.matchAll(SEQUENCE)) this.handle(m)
    const tail = data.slice(last)
    if (tail.length <= UNFINISHED_MAX && UNFINISHED.test(tail)) this.rest = tail
  }

  private handle([whole, osc, text, mark, params, final]: RegExpMatchArray): void {
    if (whole === '\x1bc' || (mark === '!' && final === 'p')) this.asked = undefined
    else if (osc !== undefined) this.colour(Number(osc), text ?? '')
    else if (mark === '?') {
      const modes = params!.split(';')
      if (final === 'n' && params === '996') this.report()
      else if (final === '$p' && params === REPORT_MODE) this.term.write(`\x1b[?${REPORT_MODE};${this.asked ? 1 : 2}$y`)
      else if (final === 'h' && modes.includes(REPORT_MODE)) this.subscribe()
      else if (final === 'l' && modes.includes(REPORT_MODE)) this.asked = undefined
    }
  }

  private colour(osc: number, text: string): void {
    if (osc >= 110 && osc <= 112) this.set[osc - 110] = null
    if (osc < 10 || osc > 12) return
    // `OSC 10 ; a ; b` sets or asks for 10 and 11: each further text is the next one's.
    text.split(';').forEach((spec, i) => {
      const at = osc - 10 + i
      if (at > 2) return
      if (spec === '?') {
        const colour = this.set[at] ?? parseColour(this.theme().colours[at]!)
        this.term.write(`\x1b]${10 + at};rgb:${colour}\x1b\\`)
      } else this.set[at] = parseColour(spec) ?? this.set[at]!
    })
  }

  private report(): void {
    this.term.write(`\x1b[?997;${this.theme().base === 'dark' ? 1 : 2}n`)
  }

  private subscribe(): void {
    if (!this.lookup) {
      const lookup = this.term.frontGroup()
      this.lookup = lookup
      void lookup.then((group) => {
        this.lookup = undefined
        if (group === null) this.forget(lookup)
      })
    }
    this.asked = this.lookup
  }

  private forget(asked: Promise<number | null>): void {
    if (this.asked === asked) this.asked = undefined
  }

  /** The shell is at its prompt: a program that ended without switching the mode off no longer listens. */
  async atPrompt(): Promise<void> {
    const asked = this.asked
    const group = await asked
    if (asked && typeof group === 'number' && !this.term.groupRuns(group)) this.forget(asked)
  }

  /** The theme in use is another one: the view shows its colours, also in place of those a program set. */
  async themeChanged(baseChanged: boolean): Promise<void> {
    this.set = [null, null, null]
    const asked = this.asked
    if (!baseChanged || !asked) return
    const [group, front] = await Promise.all([asked, this.term.frontGroup()])
    if (this.asked !== asked || group === null) return
    if (!this.term.groupRuns(group)) this.forget(asked)
    else if (front === group) this.report()
  }

  /** The terminal's process ended. */
  end(): void {
    this.asked = undefined
    this.rest = ''
  }
}
