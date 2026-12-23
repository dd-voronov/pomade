// Pomade e2e — when things happened, written down by the page itself. A test that proves "not before
// its limit" compares two of these: on a busy Mac the test may read them late, but it cannot change them,
// and a poll that comes late cannot hide something that came too early.

import type { Page } from '@playwright/test'

export interface Moment {
  /** `enter` — an Enter key, before any handler; `tab` — a new tab in the store; `bind` — a tab's
   *  `bindState` changed to `value`; `text` — the noted text came on the page. */
  what: 'enter' | 'tab' | 'bind' | 'text'
  tabId?: string
  value?: string
  at: number
}

/** Start noting moments in `page`, `text` among them when given; the answer reads what was noted since. */
export async function noteMoments(page: Page, text?: string): Promise<() => Promise<Moment[]>> {
  await page.evaluate((text) => {
    window.__stopMoments?.()
    const noted: NonNullable<Window['__moments']> = (window.__moments = [])
    const onKey = (e: KeyboardEvent): void => void (e.key === 'Enter' && noted.push({ what: 'enter', at: Date.now() }))
    window.addEventListener('keydown', onKey, true)

    const store = window.__pomadeStores.useTabsStore
    const bindOf = new Map<string, string | undefined>()
    const readTabs = (first: boolean): void => {
      const at = Date.now()
      for (const tab of Object.values(store.getState().tabsByProject).flat()) {
        if (!first && !bindOf.has(tab.id)) noted.push({ what: 'tab', tabId: tab.id, at })
        if (!first && bindOf.get(tab.id) !== tab.bindState) noted.push({ what: 'bind', tabId: tab.id, value: tab.bindState, at })
        bindOf.set(tab.id, tab.bindState)
      }
    }
    readTabs(true)
    const unsubscribe = store.subscribe(() => readTabs(false))

    const shows = (): boolean => text !== undefined && (document.body.textContent ?? '').includes(text)
    let shown = shows()
    const observer = new MutationObserver(() => {
      const now = shows()
      if (now && !shown) noted.push({ what: 'text', at: Date.now() })
      shown = now
    })
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })

    window.__stopMoments = () => {
      window.removeEventListener('keydown', onKey, true)
      unsubscribe()
      observer.disconnect()
    }
  }, text)
  return () => page.evaluate(() => window.__moments ?? [])
}
