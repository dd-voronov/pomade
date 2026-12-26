// Pomade — T-317: a name for this Mac, the same at every launch and different from every other Mac's, for
// data in the workspace that each Mac writes apart (local history's packs). It comes from the hardware, not
// from a file: user data copied to a new Mac must not make two Macs one. Only a hash of the hardware's id
// leaves this module, because the workspace travels.

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { promisify } from 'node:util'

const execFileP = promisify(execFile)

async function hardwareId(): Promise<string> {
  try {
    const { stdout } = await execFileP('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { timeout: 5000 })
    const found = /"IOPlatformUUID" = "([^"]+)"/.exec(stdout)
    if (found) return found[1]
  } catch {
    // The host name is the next best.
  }
  return hostname()
}

let known: Promise<string> | null = null

/** 12 hex digits. `POMADE_TEST_MACHINE_ID` stands in for another Mac. */
export function machineId(): Promise<string> {
  const test = process.env['POMADE_TEST_MACHINE_ID']
  if (test) return Promise.resolve(test)
  known ??= hardwareId().then((id) => createHash('sha256').update(`pomade ${id}`).digest('hex').slice(0, 12))
  return known
}
