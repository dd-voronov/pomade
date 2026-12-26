// Pomade — E-067: the calls behind an app's quick actions (docs/HOST-API.md §1 "Quick actions"): the method of
// a `run` action, on a click, and the one that answers what there is to choose, for Settings. The methods are
// the manifest's; the window names only the action. How a call ended is answered in words for the user.

import type { IpcMain } from 'electron'
import {
  APP_CALL_TIMEOUT_MAX_MS,
  APP_CALL_TIMEOUT_MS,
  checkQuickActionChoices,
  checkQuickActionRun,
  quickActionRunParams,
  type AppQuickAction,
  type JsonValue
} from 'pomade-kit/protocol'

import type { AppManifest } from '@shared/app-manifest'
import { CH } from '@shared/ipc-api'
import type { QuickActionChoicesResult, QuickActionRunResult } from '@shared/types'
import { askAppApi, isServing, type NoAnswer } from './app-broker'
import { findApp } from './app-registry'
import { defineHandler } from './ipc'

type Failed = { ok: false; message: string; late?: true }

const failed = (message: string): Failed => ({ ok: false, message })

function findAction(appId: string, actionId: string): { app: AppManifest; action: AppQuickAction } | Failed {
  const app = findApp(appId)
  if (!app) return failed(`The app “${appId}” is not installed.`)
  if ('unavailable' in app) return failed(`The app “${appId}” is unavailable: ${app.unavailable}`)
  const action = app.quickActions.find((a) => a.id === actionId)
  return action ? { app, action } : failed(`${app.name} no longer offers this action.`)
}

/** Call `method` of `app`: the value it answers, or what went wrong. An error of the app's own is told as given. */
async function ask(app: AppManifest, method: string, params: JsonValue, timeoutMs: number): Promise<{ ok: true; value: unknown } | Failed> {
  if (!isServing(app.id)) return failed(`${app.name} is not running.`)
  const ended: { why?: NoAnswer } = {}
  const outcome = await askAppApi(app.id, method, params, timeoutMs, (why) => {
    ended.why = why
  })
  if (outcome.ok) return outcome
  if (ended.why === 'late') return { ...failed(`${app.name} has not answered yet.`), late: true }
  if (ended.why === 'gone') return failed(`${app.name} stopped before it answered.`)
  return failed(outcome.error.message.trim() || `${app.name} did not say what went wrong.`)
}

export async function runQuickAction(appId: string, actionId: string, projectId: string, detail?: string): Promise<QuickActionRunResult> {
  const found = findAction(appId, actionId)
  if ('ok' in found) return found
  const { app, action } = found
  if (action.action !== 'run') return failed(`${app.name} no longer runs this action by itself.`)
  const answer = await ask(app, action.method, quickActionRunParams(projectId, detail), APP_CALL_TIMEOUT_MAX_MS)
  if (!answer.ok) return answer.late ? { ...answer, message: `${answer.message} It may still be running.` } : answer
  const read = checkQuickActionRun(answer.value)
  return read.ok ? { ok: true, ...read.answer } : failed(`${app.name} answered wrongly: ${read.message}`)
}

export async function quickActionChoices(appId: string, actionId: string): Promise<QuickActionChoicesResult> {
  const found = findAction(appId, actionId)
  if ('ok' in found) return found
  const { app, action } = found
  if (!action.detail) return { ok: true, choices: [] }
  const answer = await ask(app, action.detail.choices, {}, APP_CALL_TIMEOUT_MS)
  if (!answer.ok) return failed(answer.message)
  const read = checkQuickActionChoices(answer.value)
  return read.ok ? read : failed(`${app.name} answered wrongly: ${read.message}`)
}

export function registerAppQuickActions(ipc: IpcMain): void {
  defineHandler(ipc, CH.apps.runQuickAction, (_e, appId, actionId, projectId, detail) => runQuickAction(appId, actionId, projectId, detail))
  defineHandler(ipc, CH.apps.quickActionChoices, (_e, appId, actionId) => quickActionChoices(appId, actionId))
}
