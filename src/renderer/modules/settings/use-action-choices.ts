// Pomade — Settings ▸ Quick actions: what an app offers to choose from for its action's detail. The app is
// asked while the action's line is unfolded: when it unfolds, when the app changes or its backend's state does,
// and again and again while it cannot say. The last answer is kept when the line is folded.

import { useEffect, useRef, useState } from 'react'

import type { HostedApp, QuickActionChoicesResult, QuickActionDoes } from '@shared/types'
import { cleanIpcError } from '../../lib/ipc-errors'
import { offeredAction } from '../side-panels/quick-action-view'

/** How long after a failed answer the app is asked again. */
const ASK_AGAIN_MS = 3000

/** The app's last answer; null before the first one, and for an action that asks for no detail. A label the
 *  app has changed since it was chosen is brought up to date (`onRelabel`). */
export function useActionChoices(
  does: QuickActionDoes,
  apps: readonly HostedApp[] | null,
  open: boolean,
  onRelabel: (does: QuickActionDoes) => void
): QuickActionChoicesResult | null {
  const [answer, setAnswer] = useState<QuickActionChoicesResult | null>(null)
  const app = does.kind === 'app-action' ? apps?.find((a) => a.id === does.appId) : undefined
  const action = does.kind === 'app-action' && app?.unavailable === null ? offeredAction(app, does.action) : undefined
  const appId = action?.detail ? app?.id : undefined
  const actionId = action?.id
  const state = `${app?.revision} ${app?.backend?.state} ${app?.backend?.connected}`

  useEffect(() => {
    if (!open || appId === undefined || actionId === undefined) return
    let gone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async (): Promise<void> => {
      const now = await window.pomade.apps
        .quickActionChoices(appId, actionId)
        .catch((err: unknown): QuickActionChoicesResult => ({ ok: false, message: cleanIpcError(err) }))
      if (gone) return
      setAnswer(now)
      if (!now.ok) timer = setTimeout(() => void ask(), ASK_AGAIN_MS)
    }
    void ask()
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [open, appId, actionId, state])

  const known = appId === undefined ? null : answer
  const chosen = does.kind === 'app-action' ? does.detail : undefined
  const label = known?.ok ? known.choices.find((c) => c.value === chosen?.value)?.label : undefined
  const relabel = useRef(onRelabel)
  relabel.current = onRelabel
  const latest = useRef(does)
  latest.current = does
  useEffect(() => {
    const now = latest.current
    if (label === undefined || now.kind !== 'app-action' || !now.detail || now.detail.label === label) return
    relabel.current({ ...now, detail: { ...now.detail, label } })
  }, [label])

  return known
}
