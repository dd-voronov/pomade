// Pomade — T-420: the sign-ins the user did not keep that are still in the profile where sign-ins stay.
// A browser may go on using one, so it is cleared later, and a quit or a crash may come first. They wait in
//   <userData>/agent-pages/sign-outs.json
// which is there only while something is left to clear. `index.ts` looks for it at Pomade's start, so this
// file loads nothing of the engine or the rules.

import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { writeFileAtomicSync } from '../atomic-write'
import type { SignOut, SignOutStore } from './ported/core/browser/savedSignInGrants'

const fileOf = (userData: string): string => join(userData, 'agent-pages', 'sign-outs.json')

const areTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every((one) => typeof one === 'string' && one !== '')

function isSignOut(v: unknown): v is SignOut {
  const one = (v ?? {}) as Partial<SignOut>
  return areTexts([one.site]) && areTexts(one.ids) && areTexts(one.sites)
}

function read(file: string): SignOut[] {
  if (!existsSync(file)) return []
  try {
    const all: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(all) ? all.filter(isSignOut) : []
  } catch (err) {
    console.error('[agent-pages] could not read which sign-ins to clear', err)
    return []
  }
}

/** Whether an earlier run left something to clear. */
export const signOutsLeft = (userData: string): boolean => existsSync(fileOf(userData))

export function signOutsStore(userData: string): SignOutStore {
  const file = fileOf(userData)
  let all: readonly SignOut[] = read(file)
  return {
    list: () => all,
    write(next) {
      if (next.length === 0) rmSync(file, { force: true })
      else {
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
        writeFileAtomicSync(file, JSON.stringify(next))
      }
      all = next
    }
  }
}
