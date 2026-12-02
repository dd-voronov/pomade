// Pomade — the Mac's PTY pool, read and judged (T-342): pure, so vitest pins it
// (pty-pressure-core.unit.test.ts). pty-pressure.ts does the reads and posts the notice.
//
// macOS has one fixed pool of pseudo-terminals for the whole Mac (`kern.tty.ptmx_max`). Each
// allocated PTY has a `/dev/ttys<N>` node, so counting those nodes counts the PTYs in use. When
// the pool runs out, nothing on the Mac can open a terminal; a leaking process gets there silently.

/** More PTYs in use than this posts the warning. */
export const PTY_WARN_ABOVE = 350
/** The warning re-arms only once fewer than this are in use, so a count hovering around
 *  PTY_WARN_ABOVE warns once. */
export const PTY_REARM_BELOW = 300
/** The pool size when `kern.tty.ptmx_max` cannot be read: macOS's default. */
export const PTY_POOL_DEFAULT = 511
/** How many PTY holders the warning names. */
export const PTY_HOLDERS_NAMED = 2

/** A sample of the Mac's PTYs: how many are in use, out of how many. */
export interface MacPtySample {
  used: number
  pool: number
}

/** A process holding PTYs: its name, pid and how many it holds. */
export interface PtyHolder {
  name: string
  pid: number
  count: number
}

const TTY_NODE = /^ttys\d+$/

/** The PTYs in use: the `/dev/ttys<N>` nodes among `/dev`'s entry names. */
export function countPtyNodes(devNames: readonly string[]): number {
  let n = 0
  for (const name of devNames) if (TTY_NODE.test(name)) n += 1
  return n
}

/** The pool size from `sysctl -n kern.tty.ptmx_max`'s output; PTY_POOL_DEFAULT when it is not a
 *  positive integer. */
export function parsePoolSize(stdout: string): number {
  const text = stdout.trim()
  if (!/^\d+$/.test(text)) return PTY_POOL_DEFAULT
  const n = Number(text)
  return n > 0 ? n : PTY_POOL_DEFAULT
}

/** The processes holding `/dev/ptmx` (one open descriptor per PTY master), most first, from
 *  `lsof -F pcf /dev/ptmx`'s field output: a `p<pid>` line opens a process, `c<name>` names it, each
 *  `f<fd>` is one descriptor. Ties keep lsof's order. */
export function parsePtmxHolders(stdout: string): PtyHolder[] {
  const out: PtyHolder[] = []
  let cur: PtyHolder | null = null
  for (const line of stdout.split('\n')) {
    const field = line[0]
    const value = line.slice(1)
    if (field === 'p') {
      const pid = Number(value)
      cur = Number.isInteger(pid) && pid > 0 ? { name: '', pid, count: 0 } : null
      if (cur) out.push(cur)
    } else if (field === 'c' && cur) {
      cur.name = value
    } else if (field === 'f' && cur) {
      cur.count += 1
    }
  }
  return out
    .filter((h) => h.count > 0)
    .map((h) => (h.name ? h : { ...h, name: `pid ${h.pid}` }))
    .sort((a, b) => b.count - a.count)
}

/** The warning's state after a sample of `used` PTYs: `warn` when it is armed and the count is
 *  above PTY_WARN_ABOVE (the warning disarms); re-armed once the count is below PTY_REARM_BELOW. */
export function nextPtyAlarm(armed: boolean, used: number): { armed: boolean; warn: boolean } {
  if (armed && used > PTY_WARN_ABOVE) return { armed: false, warn: true }
  if (!armed && used < PTY_REARM_BELOW) return { armed: true, warn: false }
  return { armed, warn: false }
}

/** The warning's title and body: the count, the top holders when known, and what to do. */
export function ptyNoticeText(sample: MacPtySample, holders: readonly PtyHolder[]): { title: string; body: string } {
  const top = holders.slice(0, PTY_HOLDERS_NAMED).map((h) => `${h.name} (pid ${h.pid}) holds ${h.count}`)
  const held = top.length ? ` ${top.join(', ')}.` : ''
  return {
    title: 'The Mac is running low on terminals',
    body:
      `${sample.used} of ${sample.pool} terminals (PTYs) are in use.${held} ` +
      'A process may be leaking them; ask an agent to check “lsof /dev/ptmx”.'
  }
}
