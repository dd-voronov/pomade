// Pomade — E-054: a browser tab — the browser bar over the page. The tab is whatever the page shows
// now: its address and title follow the page into the tab's state (saved with the project, loaded
// again after a restart), its icon into the page-icons store; the tab's id never changes. The page
// itself is `PageView`, hidden and never unmounted like every pane, so switching tabs and projects
// never reloads it.

import { useCallback, useEffect, useRef, useState } from 'react'

import { BLANK_PAGE, hostOf, pageTitle, parseAddress, type LoadFailure } from '@shared/browser'
import type { BrowserTab, Id } from '@shared/types'
import type { PaneProps } from '../../panes/registry'
import { useToast } from '../../hooks/useToast'
import { useTabsStore } from '../../stores/tabs-store'
import { useWorkspaceStore } from '../../stores/workspace-store'
import { BrowserBar, type BrowserBarHandle } from './BrowserBar'
import { openBrowserTab } from './open-browser'
import { usePageIconsStore } from './page-icons-store'
import { PageView, type PageEvents, type PageHandle, type PageHistory } from './PageView'
import styles from './BrowserPane.module.css'

/** The browser tab `tabId` as the store holds it now, wherever its project is. */
function currentTab(tabId: Id): BrowserTab | undefined {
  for (const tabs of Object.values(useTabsStore.getState().tabsByProject)) {
    const tab = tabs.find((t) => t.id === tabId)
    if (tab?.kind === 'browser') return tab
  }
  return undefined
}

/** Write what changed of the page's address and title into the tab. */
function patchTab(tabId: Id, patch: { url?: string; title?: string }): void {
  const tab = currentTab(tabId)
  if (!tab) return
  const changed: { url?: string; title?: string } = {}
  if (patch.url !== undefined && patch.url !== tab.url) changed.url = patch.url
  if (patch.title !== undefined && patch.title !== tab.title) changed.title = patch.title
  if (Object.keys(changed).length > 0) useTabsStore.getState().updateTab(tab.projectId, tabId, changed)
}

export function BrowserPane({ tab }: PaneProps): React.JSX.Element {
  const t = tab as BrowserTab
  const tabId = t.id
  const toast = useToast()
  const pageRef = useRef<PageHandle | null>(null)
  const barRef = useRef<BrowserBarHandle | null>(null)
  const [initialUrl] = useState(t.url)
  const [loading, setLoading] = useState(false)
  const [history, setHistory] = useState<PageHistory>({ canGoBack: false, canGoForward: false })
  const [failure, setFailure] = useState<(LoadFailure & { url: string }) | null>(null)
  // The address asked for from the field, shown until the page answers.
  const [pending, setPending] = useState<string | null>(null)

  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId)
  const activeTabId = useTabsStore((s) => s.activeTabByProject[t.projectId])
  const visible = activeProjectId === t.projectId && activeTabId === tabId

  // The page's icon, fetched by main in the browser's session. Chromium names it after the page has
  // loaded, and not again for a reload, so the last one stays until another is named or the site
  // changes; a page that cannot load hides it.
  const iconSeq = useRef(0)
  const lastIcon = useRef<string | null>(null)
  const setIcon = usePageIconsStore((s) => s.set)
  const keepIcon = useCallback(
    (icon: string | null) => {
      lastIcon.current = icon
      setIcon(tabId, icon)
    },
    [setIcon, tabId]
  )
  const fetchIcon = (url: string): void => {
    const seq = ++iconSeq.current
    void window.pomade.browser
      .favicon(url)
      .catch(() => null)
      .then((icon) => {
        if (seq === iconSeq.current) keepIcon(icon)
      })
  }
  const forgetIcon = useCallback(() => {
    iconSeq.current++
    keepIcon(null)
  }, [keepIcon])
  useEffect(() => forgetIcon, [forgetIcon])

  const events: PageEvents = {
    onAttached: () => setAttached(true),
    onAddress: (url) => {
      const next = url === BLANK_PAGE ? '' : url
      setPending(null)
      const before = currentTab(tabId)
      // Another site's title and icon are never shown for this one while its page loads.
      const newSite = !!before && hostOf(before.url) !== hostOf(next)
      if (newSite) forgetIcon()
      patchTab(tabId, { url: next, ...(newSite ? { title: pageTitle('', next) } : {}) })
    },
    onTitle: (title) => {
      const now = currentTab(tabId)
      if (now) patchTab(tabId, { title: pageTitle(title, now.url) })
    },
    onIcon: fetchIcon,
    onLoading: (on) => {
      setLoading(on)
      if (!on) setPending(null)
    },
    onHistory: setHistory,
    onFailure: (f) => {
      setFailure(f)
      setIcon(tabId, f ? null : lastIcon.current)
      if (!f) return
      setPending(null)
      patchTab(tabId, { title: pageTitle('', f.url) })
    },
    onOpen: (url, background) => {
      const now = currentTab(tabId)
      if (now) openBrowserTab(now.projectId, { url, afterTabId: tabId, background })
    },
    onAddressKey: () => barRef.current?.focusAddress()
  }

  const load = (url: string): void => {
    setPending(url)
    pageRef.current?.load(url)
    pageRef.current?.focus()
  }
  const submit = (text: string): void => {
    const input = parseAddress(text)
    if (!input) return
    if (input.kind === 'unsupported') {
      toast(`The browser opens web addresses (http and https), not ${input.scheme}: addresses.`, 'info')
      return
    }
    load(input.url)
  }

  // The visible tab takes the keyboard: its page, or the address field of a blank tab.
  useEffect(() => {
    if (!visible) return
    const raf = requestAnimationFrame(() => {
      if (currentTab(tabId)?.url) pageRef.current?.focus()
      else barRef.current?.focusAddress()
    })
    return () => cancelAnimationFrame(raf)
  }, [visible, tabId])

  // Cmd+L from anywhere in Pomade's window while the tab shows; a focused page's comes from main
  // (`onAddressKey`).
  useEffect(() => {
    if (!visible) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'KeyL' || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      e.preventDefault()
      e.stopPropagation()
      barRef.current?.focusAddress()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [visible])

  // Main hears when keyboard focus is on this tab — in the page or its bar — for the application
  // menu's Reload. Focus moving into the page fires no `focusin` in Pomade's document, only the
  // window's `blur`; `document.activeElement` names the page's element in every case.
  const paneRef = useRef<HTMLDivElement | null>(null)
  const [attached, setAttached] = useState(false)
  useEffect(() => {
    if (!visible || !attached) return
    let reported = false
    const report = (): void => {
      const focused = !!paneRef.current?.contains(document.activeElement)
      if (focused === reported) return
      reported = focused
      void window.pomade.browser.pageFocus(focused ? (pageRef.current?.guestId() ?? null) : null)
    }
    // After the event: the focus change it announces is complete then.
    const later = (): void => void setTimeout(report, 0)
    report()
    window.addEventListener('focusin', later)
    window.addEventListener('blur', later)
    return () => {
      window.removeEventListener('focusin', later)
      window.removeEventListener('blur', later)
      if (reported) void window.pomade.browser.pageFocus(null)
    }
  }, [visible, attached])

  const shownUrl = pending ?? t.url
  const blank = !shownUrl && !failure

  return (
    <div ref={paneRef} className={styles.pane} data-testid={`browser-pane-${tabId}`}>
      <BrowserBar
        ref={barRef}
        url={shownUrl}
        loading={loading && !!shownUrl}
        history={history}
        onBack={() => pageRef.current?.back()}
        onForward={() => pageRef.current?.forward()}
        onReload={() => pageRef.current?.reload()}
        onStop={() => pageRef.current?.stop()}
        onSubmit={submit}
        onLeaveAddress={() => pageRef.current?.focus()}
        onCopyAddress={() => {
          void window.pomade.app.clipboardWrite(t.url)
          toast('Copied address')
        }}
        onClose={() => useTabsStore.getState().requestClose(t.projectId, tabId)}
      />
      <div className={styles.body}>
        <PageView ref={pageRef} initialUrl={initialUrl} events={events} testId={`browser-page-${tabId}`} />
        {blank && (
          <div className={styles.message} data-testid="browser-blank">
            <span>Type an address or words to search.</span>
          </div>
        )}
        {failure && (
          <div className={styles.message} role="alert" data-testid="browser-failure">
            <strong>{failure.headline}</strong>
            <span>{failure.hint}</span>
            <button
              type="button"
              className={styles.retry}
              data-testid="browser-retry"
              onClick={() => {
                setPending(failure.url)
                pageRef.current?.reload()
              }}
            >
              Retry
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
