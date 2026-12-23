// Pomade — T-420: the `browsers.*` calls and `tabs.openBrowser` of the Host API (docs/HOST-API.md §4
// `browsers`). `host-api.ts` has checked the manifest's permission and who may call, and names the app
// from the connection or the frame. Here the params are checked by the kit's rules, the project and the
// folders against this Mac, and the service answers.
//
// What puts a page on the user's screen — `browsers.take`, `browsers.useSignIn`, `tabs.openBrowser` — is
// handed to the window: it knows whether the calling frame is shown, and shows the page beside it.

import { realpathSync } from 'node:fs'

import { app } from 'electron'
import {
  WORKSPACE_PROJECT_ID,
  checkBrowserKey,
  checkBrowsersHeard,
  checkBrowsersRequest,
  checkBrowsersRun,
  checkBrowsersTake,
  checkBrowsersTurn,
  checkBrowsersUseSignIn,
  checkOpenBrowserTab,
  type BrowserFolderScope,
  type MethodName
} from 'pomade-kit/protocol'

import type { AppCallResult } from '@shared/types'
import { ensureAppStateFolder } from '../app-state'
import { configStore } from '../config-store'
import { CallError } from '../host-api-fs'
import { saveFolder, uploadFolder } from './folders'
import { agentPages } from './index'
import { AgentPagesClosed } from './service'

export type BrowsersMethod = Extract<MethodName, `browsers.${string}`> | 'tabs.openBrowser'

export interface BrowsersCaller {
  appId: string
  /** Its manifest has `files.read`. */
  filesRead: boolean
  /** Whether its connection still stands. */
  alive: () => boolean
}

function checked<T extends { ok: true } | { ok: false; message: string }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new CallError('invalid-params', result.message)
  return result as Extract<T, { ok: true }>
}

async function project(id: string | undefined): Promise<string> {
  if (id === undefined || id === WORKSPACE_PROJECT_ID) return WORKSPACE_PROJECT_ID
  if ((await configStore.projectIds()).includes(id)) return id
  throw new CallError('not-found', `No project ${JSON.stringify(id)}`)
}

function folderScope({ appId, filesRead }: BrowsersCaller): BrowserFolderScope {
  const root = configStore.getRoot()
  if (root === null) throw new AgentPagesClosed()
  return {
    workspaceRoot: realpathSync(root),
    appId,
    appState: realpathSync(ensureAppStateFolder(app.getPath('userData'), appId)),
    filesRead
  }
}

const done = (value: unknown): AppCallResult => ({ ok: true, value })

async function answer(method: BrowsersMethod, params: unknown, caller: BrowsersCaller): Promise<AppCallResult> {
  const { appId } = caller
  switch (method) {
    case 'browsers.run': {
      const { value, invalid } = checked(checkBrowsersRun(params))
      const projectId = await project(value.projectId)
      const scope = folderScope(caller)
      const uploadFrom = value.uploadFrom === undefined ? undefined : await uploadFolder(value.uploadFrom, scope)
      const saveTo = await saveFolder(value.saveTo, scope)
      return done(
        await (await agentPages()).run({
          appId,
          value: { ...value, saveTo, ...(uploadFrom !== undefined ? { uploadFrom } : {}) },
          ...(invalid !== undefined ? { invalid } : {}),
          projectId,
          alive: caller.alive
        })
      )
    }
    case 'browsers.request': {
      const { value } = checked(checkBrowsersRequest(params))
      return done(await (await agentPages()).request(appId, value))
    }
    case 'browsers.turn': {
      const { value } = checked(checkBrowsersTurn(params))
      ;(await agentPages()).turn(appId, value.key, value.running)
      return done({})
    }
    case 'browsers.stop': {
      const { value } = checked(checkBrowserKey(params))
      ;(await agentPages()).stop(appId, value.key)
      return done({})
    }
    case 'browsers.close': {
      const { value } = checked(checkBrowserKey(params))
      ;(await agentPages()).close(appId, value.key)
      return done({})
    }
    case 'browsers.heard': {
      const { value } = checked(checkBrowsersHeard(params))
      ;(await agentPages()).heard(appId, value.ids)
      return done({})
    }
    case 'browsers.list':
      return done((await agentPages()).list(appId))
    case 'browsers.get': {
      const { value } = checked(checkBrowserKey(params))
      return done({ browser: (await agentPages()).get(appId, value.key) })
    }
    case 'browsers.take': {
      const { value } = checked(checkBrowsersTake(params))
      return { delegate: { method, params: value, appId } }
    }
    case 'browsers.useSignIn': {
      const { value } = checked(checkBrowsersUseSignIn(params))
      return { delegate: { method, params: value, appId } }
    }
    case 'tabs.openBrowser': {
      const { value } = checked(checkOpenBrowserTab(params))
      const page = (await agentPages()).page({ appId, key: value.key })
      if (!page) throw new CallError('not-found', `No browser with key ${JSON.stringify(value.key)}`)
      return { delegate: { method, params: value, appId, page: { title: page.title, projectId: page.projectId } } }
    }
  }
}

/** One call of an app. A refusal the agent must hear is an ordinary answer; the rest throws a `CallError`. */
export async function callBrowsers(method: BrowsersMethod, params: unknown, caller: BrowsersCaller): Promise<AppCallResult> {
  try {
    return await answer(method, params, caller)
  } catch (err) {
    if (err instanceof AgentPagesClosed) throw new CallError('not-ready', err.message)
    throw err
  }
}
