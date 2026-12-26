// Pomade e2e — Pomade outside ~/Documents. macOS privacy protection keeps a process launchd started from
// reading there (where this repo lives), so a spec with a login item runs Pomade from a copy in its temp
// folder: APFS clones of Electron.app, the built `out/` and node-pty, and package.json.

import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join, resolve } from 'node:path'

export interface PortableBuild {
  executablePath: string
  main: string
}

/** Make the copy in `<tmp>/build`. */
export async function portableBuild(tmp: string): Promise<PortableBuild> {
  const root = resolve(__dirname, '../..')
  const build = join(tmp, 'build')
  await fs.mkdir(join(build, 'node_modules'), { recursive: true })
  execFileSync('/bin/cp', ['-c', '-R', join(root, 'node_modules/electron/dist/Electron.app'), join(build, 'Electron.app')])
  execFileSync('/bin/cp', ['-c', '-R', join(root, 'out'), join(build, 'out')])
  execFileSync('/bin/cp', ['-c', '-R', join(root, 'node_modules/node-pty'), join(build, 'node_modules/node-pty')])
  await fs.copyFile(join(root, 'package.json'), join(build, 'package.json'))
  return { executablePath: join(build, 'Electron.app/Contents/MacOS/Electron'), main: join(build, 'out/main/index.js') }
}
