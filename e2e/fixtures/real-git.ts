// Tests — the git that tests, the app under test and their helpers run. On macOS `/usr/bin/git` is
// Apple's launcher: it looks up the active developer folder, then runs the git in there, and that
// lookup costs more than a small git command itself. The unit and e2e configs put the folder of that
// same git just before `/usr/bin` on PATH, so thousands of git calls skip the lookup. Another git
// earlier on PATH stays the one that runs.

import { execFileSync } from 'node:child_process'
import { dirname } from 'node:path'

/** `path` with the developer folder's git just before `/usr/bin`; unchanged without one. */
export function withRealGit(path: string): string {
  const dirs = path.split(':')
  const at = dirs.indexOf('/usr/bin')
  if (process.platform !== 'darwin' || at < 0) return path
  try {
    const dir = dirname(execFileSync('/usr/bin/xcrun', ['-f', 'git'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim())
    return dirs.slice(0, at).includes(dir) ? path : [...dirs.slice(0, at), dir, ...dirs.slice(at)].join(':')
  } catch {
    return path // no developer tools: git is not there either, or comes from elsewhere on PATH
  }
}
