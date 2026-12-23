// Pomade — T-420: the two folders an app names with each step of an agent (docs/HOST-API.md §4
// `browsers`): where pictures and downloads go, and the working copy uploads come from. Which one an app
// may name is the kit's rule (`checkBrowserFolder`); this file follows links first, so the rule sees where a
// folder really is, and hands the real path on.

import { promises as fs } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

import { checkBrowserFolder, type BrowserFolderScope } from 'pomade-kit/protocol'

import { CallError } from '../host-api-fs'

const isMissing = (err: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException)?.code ?? '')

/** The real path of `path`, of which the last parts may not exist yet. */
async function realOf(path: string): Promise<string> {
  const missing: string[] = []
  let at = normalize(path).replace(/(.)\/+$/, '$1')
  for (;;) {
    try {
      return join(await fs.realpath(at), ...missing)
    } catch (err) {
      const parent = dirname(at)
      if (!isMissing(err) || parent === at) throw err
      // A link whose target is gone: what would be made there is not where the path says.
      if (await fs.lstat(at).then((s) => s.isSymbolicLink(), () => false)) throw err
      missing.unshift(at.slice(parent === '/' ? 1 : parent.length + 1))
      at = parent
    }
  }
}

function allow(name: 'saveTo' | 'uploadFrom', real: string, scope: BrowserFolderScope): string {
  const problem = checkBrowserFolder(name, real, scope)
  if (problem) throw new CallError(problem.code, problem.message)
  return real
}

const notThere = (name: string, path: string): CallError => new CallError('not-found', `"${name}": no folder ${JSON.stringify(path)}`)

/** The real path of `saveTo`, made when missing. */
export async function saveFolder(path: string, scope: BrowserFolderScope): Promise<string> {
  try {
    const real = allow('saveTo', await realOf(path), scope)
    await fs.mkdir(real, { recursive: true })
    // Checked again as it is now: a link may have come in the meantime.
    return allow('saveTo', await fs.realpath(real), scope)
  } catch (err) {
    if (err instanceof CallError) throw err
    if (isMissing(err) || (err as NodeJS.ErrnoException).code === 'EEXIST') throw notThere('saveTo', path)
    throw new CallError('io-error', `"saveTo": ${(err as Error).message}`)
  }
}

/** The real path of `uploadFrom`, which has to be there. */
export async function uploadFolder(path: string, scope: BrowserFolderScope): Promise<string> {
  let real: string
  try {
    real = await fs.realpath(path)
  } catch (err) {
    // Where it would be decides first: a folder the app may not name is not said to be missing.
    allow('uploadFrom', await realOf(path).catch(() => normalize(path)), scope)
    if (isMissing(err)) throw notThere('uploadFrom', path)
    throw new CallError('io-error', `"uploadFrom": ${(err as Error).message}`)
  }
  allow('uploadFrom', real, scope)
  if (!(await fs.stat(real)).isDirectory()) throw notThere('uploadFrom', path)
  return real
}
