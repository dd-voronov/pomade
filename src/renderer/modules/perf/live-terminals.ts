// Pomade — the terminal views alive in this window, for the performance log (T-334): each xterm
// is tracked from creation (`createTerminal`) to its `dispose()`. The sampler reads how many there
// are and the buffer lines they hold, once a minute.

import type { Terminal } from '@xterm/xterm'

const live = new Set<Terminal>()

export function trackTerminal(xterm: Terminal): void {
  live.add(xterm)
}

export function untrackTerminal(xterm: Terminal): void {
  live.delete(xterm)
}

/** The live views and the lines their normal buffers hold (scrollback plus the screen). */
export function terminalLines(): { views: number; lines: number } {
  let lines = 0
  for (const t of live) lines += t.buffer.normal.length
  return { views: live.size, lines }
}
