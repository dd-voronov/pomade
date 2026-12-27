// Pomade — the terminal views alive in this window: each xterm is tracked from creation
// (`createTerminal`) to its `dispose()`, shown or not. The performance log (T-334) reads how many there
// are and the buffer lines they hold, once a minute; a change of the theme recolours each one.

import type { Terminal } from '@xterm/xterm'

const live = new Set<Terminal>()

export function trackTerminal(xterm: Terminal): void {
  live.add(xterm)
}

export function untrackTerminal(xterm: Terminal): void {
  live.delete(xterm)
}

export function eachTerminal(fn: (xterm: Terminal) => void): void {
  for (const t of live) fn(t)
}

/** The live views and the lines their normal buffers hold (scrollback plus the screen). */
export function terminalLines(): { views: number; lines: number } {
  let lines = 0
  for (const t of live) lines += t.buffer.normal.length
  return { views: live.size, lines }
}
