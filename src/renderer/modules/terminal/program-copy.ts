// Pomade — the program's copy: what a terminal program that owns the mouse copied from a selection
// it made itself.
//
// A program that turns mouse reporting on (`ESC [?1000h` and up — Claude Code's fullscreen view
// does) gets every press, drag and release, so a drag over its output never makes a terminal
// selection: the program paints its own highlight and copies the text itself, sending it to the
// terminal as an OSC 52 clipboard write. xterm has no selection then, so the pane's Copy would have
// nothing to act on. The pane keeps the text of that OSC 52 write as the program's copy — but only
// when it answers a mouse gesture in the pane, so a program that writes the clipboard on its own
// (a `/copy` command) never shows up as a selection. The program's copy lasts until the next press
// in the pane or the next key typed into it.

import type { Terminal } from '@xterm/xterm'

/** How long after the release that ends a gesture the program's OSC 52 write still answers it.
 *  The program writes the clipboard through the OS first (Claude Code runs `pbcopy`), then sends
 *  the OSC 52 sequence. */
export const PROGRAM_COPY_WINDOW_MS = 2000

/** The text an OSC 52 clipboard write carries (`Pc;Pd`, Pd the base64 of UTF-8 text), or null for
 *  a query (`?`), an emptying write, or a payload that is not base64 of valid UTF-8. */
export function parseOsc52(data: string): string | null {
  const sep = data.indexOf(';')
  if (sep < 0) return null
  const payload = data.slice(sep + 1)
  if (payload === '' || payload === '?') return null
  try {
    const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text === '' ? null : text
  } catch {
    return null
  }
}

const programCopies = new WeakMap<Terminal, string>()

/** What the pane's Copy acts on: the terminal's own selection, else the program's copy. */
export function copyableText(xterm: Terminal | null): string {
  if (!xterm) return ''
  return xterm.getSelection() || (programCopies.get(xterm) ?? '')
}

/** Keep the program's copy of this terminal. A left-button press in the pane forgets it; the
 *  release that ends the press opens the window in which an OSC 52 write becomes the program's copy,
 *  if the program has mouse reporting on. A key typed into the terminal forgets it. */
export function attachProgramCopy(xterm: Terminal, container: HTMLElement): () => void {
  let pressed = false
  let answerUntil = 0
  const forget = (): void => {
    programCopies.delete(xterm)
    answerUntil = 0
  }
  const onMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0) return
    forget()
    pressed = true
  }
  // On the window: a drag routinely ends outside the pane.
  const onMouseUp = (e: MouseEvent): void => {
    if (e.button !== 0 || !pressed) return
    pressed = false
    if (xterm.modes.mouseTrackingMode !== 'none') answerUntil = Date.now() + PROGRAM_COPY_WINDOW_MS
  }
  const osc = xterm.parser.registerOscHandler(52, (data) => {
    if (Date.now() > answerUntil) return true
    const text = parseOsc52(data)
    if (text !== null) programCopies.set(xterm, text)
    answerUntil = 0
    return true
  })
  const keys = xterm.onKey(forget)
  container.addEventListener('mousedown', onMouseDown)
  window.addEventListener('mouseup', onMouseUp)

  return () => {
    container.removeEventListener('mousedown', onMouseDown)
    window.removeEventListener('mouseup', onMouseUp)
    keys.dispose()
    osc.dispose()
    programCopies.delete(xterm)
  }
}
