// Pomade — T-402: the `popups.*` calls of a screen frame (docs/HOST-API.md §4 `popups`). Main checked
// the params by the kit's rules and that a file is there; here a terminal's tab is checked, and the
// kit's model of the frame's popups changes (`popups-store.ts`). Every call answers the popups as the
// app sees them.

import {
  arrangePopups,
  closePopups,
  forgetPopups,
  openPopups,
  type ErrorPayload,
  type PopupMain
} from 'pomade-kit/protocol'

import type { AppCallOutcome, AppDelegatedCall, Tab } from '@shared/types'
import { popupsModelOf, popupsStateOf, usePopupsStore } from '../../stores/popups-store'
import { useTabsStore } from '../../stores/tabs-store'

type PopupsCall = Extract<AppDelegatedCall, { method: `popups.${string}` }>

function refused(error: ErrorPayload): AppCallOutcome {
  return { ok: false, error }
}

function findTab(tabId: string): Tab | undefined {
  for (const tabs of Object.values(useTabsStore.getState().tabsByProject)) {
    const t = tabs.find((x) => x.id === tabId)
    if (t) return t
  }
  return undefined
}

/** A terminal popup needs a terminal or agent tab that is open. */
function checkTerminal(item: PopupMain | undefined): ErrorPayload | null {
  if (item?.kind !== 'terminal') return null
  const tab = findTab(item.tabId)
  if (!tab) return { code: 'not-found', message: `No tab ${JSON.stringify(item.tabId)}` }
  if (tab.kind !== 'terminal' && tab.kind !== 'agent') {
    return { code: 'invalid-params', message: `Tab ${JSON.stringify(item.tabId)} is no terminal` }
  }
  return null
}

export function servePopups(screenId: string, call: PopupsCall): AppCallOutcome {
  const store = usePopupsStore.getState()
  const model = popupsModelOf(screenId)
  switch (call.method) {
    case 'popups.get':
      break
    case 'popups.open': {
      const bad = checkTerminal(call.params.main) ?? checkTerminal(call.params.beside)
      if (bad) return refused(bad)
      const next = openPopups(model, call.params)
      if (!next.ok) return refused(next.error)
      store.set(screenId, next.model)
      break
    }
    case 'popups.close':
      store.set(screenId, closePopups(model, call.params))
      break
    case 'popups.arrange': {
      const next = arrangePopups(model, call.params)
      if (!next.ok) return refused(next.error)
      store.set(screenId, next.model)
      break
    }
    case 'popups.forget':
      store.set(screenId, forgetPopups(model, call.params))
      break
  }
  return { ok: true, value: popupsStateOf(screenId) }
}
