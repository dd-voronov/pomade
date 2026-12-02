// Pomade — PTY fds a node-pty spawn leaves open on macOS (T-343).
//
// node-pty 1.1.0's macOS spawn (`pty_posix_spawn` in its pty.cc) leaves two fds open in the caller
// on every call, for the caller's life:
//   - a spare PTY master: it first opens one with `posix_openpt` to keep the real master off fds
//     0–2, and its clean-up loop skips it. Each spare holds a pty pair from the system-wide pool
//     (`kern.tty.ptmx_max`, 511 by default), shared with every other terminal app on the Mac;
//   - its copy of the new term's terminal side (the slave, `/dev/ttysN`), opened to set the
//     terminal's modes and size and closed only in the child.
// Nothing references either — node-pty forgot them the moment the spawn returned — so closing them
// is invisible: the term's own master, its process and its output are untouched.
//
// A leftover is an fd that opened during the (synchronous) spawn call and is a device of the
// PTY-master driver (the major of the term's own master) or of the PTY-slave driver (the major of
// the term's own terminal side), other than the term's master. Nothing else in the main process
// opens PTY devices, and a node-pty that cleans up after itself leaves no such fd, so the release
// is then a no-op.

import { closeSync, fstatSync, readdirSync, statSync } from 'node:fs'

/** The device major of a macOS `dev_t` (its top 8 bits). */
function majorOf(rdev: number): number {
  return (rdev >>> 24) & 0xff
}

/** The character devices open in this process right now, fd → rdev (macOS lists fds under
 *  `/dev/fd`). The listing also shows the directory fd it read through — closed again by the time
 *  it returns — so only fds that still stat afterwards count. */
export function openDevices(): Map<number, number> {
  const devices = new Map<number, number>()
  let fds: number[]
  try {
    fds = readdirSync('/dev/fd').map(Number).filter(Number.isInteger)
  } catch {
    return devices
  }
  for (const fd of fds) {
    try {
      const st = fstatSync(fd)
      if (st.isCharacterDevice()) devices.set(fd, st.rdev)
    } catch {
      /* closed since the listing */
    }
  }
  return devices
}

/** The fds in `after` that a spawn left open: not open on the same device in `before`, not
 *  `master`, and a device of the master's driver or of `ttyMajor` (the terminal side's driver; null
 *  when it could not be read). */
export function spawnLeftovers(
  before: ReadonlyMap<number, number>,
  after: ReadonlyMap<number, number>,
  master: number,
  ttyMajor: number | null
): number[] {
  const masterRdev = after.get(master)
  if (masterRdev === undefined) return []
  const majors = new Set([majorOf(masterRdev)])
  if (ttyMajor !== null) majors.add(ttyMajor)
  const leftovers: number[] = []
  for (const [fd, rdev] of after) {
    if (fd === master || before.get(fd) === rdev) continue
    if (majors.has(majorOf(rdev))) leftovers.push(fd)
  }
  return leftovers
}

/** Close the PTY fds a spawn left open: `before` is `openDevices()` taken right before the spawn,
 *  `master` the term's own master fd, `ttyPath` its terminal side (`/dev/ttysN`). Returns the fds
 *  it closed. */
export function releaseSpawnLeftovers(
  before: ReadonlyMap<number, number>,
  master: number,
  ttyPath: string | undefined
): number[] {
  let ttyMajor: number | null = null
  try {
    if (ttyPath) ttyMajor = majorOf(statSync(ttyPath).rdev)
  } catch {
    /* no terminal side to name: only spare masters are closed */
  }
  const leftovers = spawnLeftovers(before, openDevices(), master, ttyMajor)
  for (const fd of leftovers) {
    try {
      closeSync(fd)
    } catch {
      /* already closed */
    }
  }
  return leftovers
}
