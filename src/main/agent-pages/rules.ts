// Pomade — T-420: the rules with the engine they run on and the lists the user keeps for them. Loaded by
// `index.ts` when an app's agent opens the first page, never at Pomade's start: loading the engine changes
// Pomade's own default user agent (not the browser tabs').
//
// The sign-ins and the private sites are the user's, not a workspace's: the pages that use a sign-in share
// one profile in Pomade's user data, so there is one list of each beside it:
//   <userData>/agent-pages/web-sign-ins/ · <userData>/agent-pages/private-sites.json
// and of the sign-ins the user did not keep that are still to clear from that profile (`sign-outs.ts`).

import { realpathSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'

import { app } from 'electron'
import { isBrowserUpload } from 'pomade-kit/protocol'

import { showDialog, testPickAnswer } from '../windows'
import { createTaskBrowserHost } from './host/taskBrowser'
import { startConnectionGuard, type ConnectionGuardOptions } from './ported/core/browser/connectionGuard'
import { PrivateSites } from './ported/core/browser/privateSites'
import { TaskBrowsers, type TaskBrowsersOptions } from './ported/core/browser/taskBrowsers'
import { WebSignIns } from './ported/core/browser/webSignIns'
import type { Rules, RulesHooks } from './service'
import { signOutsStore } from './sign-outs'
import { agentPagesFolder } from './store'

/** The user's own file picker, for a page they hold. */
async function chooseFiles({ multiple }: { multiple: boolean }): Promise<string[]> {
  if (process.env.NODE_ENV === 'test') {
    const picked = testPickAnswer({ defaultPath: app.getPath('home'), message: 'Choose a file for the page' })
    return picked === null ? [] : [picked]
  }
  const result = await showDialog({ properties: ['openFile', ...(multiple ? (['multiSelections'] as const) : [])] })
  return result.canceled ? [] : result.filePaths
}

/** Under test (docs/contracts/test-hooks.md): how many browsers may run, and websites that are a server on
 *  this Mac (`{"shop.example": 4431}`), which the guard meets at a public address as it would the real one. */
function testOptions(): Pick<TaskBrowsersOptions, 'max' | 'guard'> {
  const raw = process.env.NODE_ENV === 'test' ? process.env.POMADE_TEST_AGENT_PAGES : undefined
  if (!raw) return {}
  const { max, sites = {} } = JSON.parse(raw) as { max?: number; sites?: Record<string, number> }
  const names = Object.keys(sites)
  const addressOf = (i: number): string => `93.184.216.${i + 1}`
  const standIn: Pick<ConnectionGuardOptions, 'lookup' | 'connect'> = {
    lookup: async (host) => (names.includes(host) ? [addressOf(names.indexOf(host))] : []),
    connect: (address, port) => {
      const name = names.find((_, i) => addressOf(i) === address)
      return connect(name === undefined ? port : sites[name], '127.0.0.1')
    }
  }
  return {
    ...(max !== undefined ? { max } : {}),
    ...(names.length > 0 ? { guard: (options) => startConnectionGuard({ ...options, ...standIn }) } : {})
  }
}

export function startRules(hooks: RulesHooks, workspaceRoot: () => string | null): Rules {
  const folder = agentPagesFolder(app.getPath('userData'))
  const privateSites = new PrivateSites(join(folder, 'private-sites.json'))
  const browsers = new TaskBrowsers({
    ...hooks,
    host: createTaskBrowserHost(chooseFiles),
    signIns: new WebSignIns(join(folder, 'web-sign-ins')),
    signOuts: signOutsStore(app.getPath('userData')),
    privateSites: () => privateSites.list(),
    mayUpload: (file, uploadFrom) => {
      const root = workspaceRoot()
      return root !== null && isBrowserUpload(file, uploadFrom, { workspaceRoot: realpathSync(root) })
    },
    ...testOptions()
  })
  privateSites.onChange((sites) => browsers.privateSitesChanged(sites))
  void browsers.signOutUnkept()
  return { browsers, privateSites }
}
