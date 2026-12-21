// Pomade — E-054: the one component that shows a page. Nothing else in Pomade touches the
// `<webview>` tag: a browser tab gives it a first address and listens to what the page does
// (`PageEvents`), and drives it through its handle (`PageHandle`), so the embedding can be replaced
// behind this file.
//
// Addresses here are the ones Pomade shows: a local html file is its `file://` address. The address it
// is loaded from (`local-page:`, shared/local-pages.ts) is asked of main for each load and turned back
// in everything the page reports, so nothing outside this file sees it.
//
// The page lives in its own sandboxed process with the browser's own session; main locks the tag as
// it attaches (`main/browser.ts`). The element is mounted once and only ever hidden
// (`display: none` on an ancestor), so switching tabs and projects never reloads the page.
//
// Keys: a focused page gets its keys itself, so main takes Pomade's chords before it
// (`EV.browserPageKey`) — Cmd+L asks for the address field, Pomade's window-level chords and the
// apps' shortcuts run as a synthetic keydown on the element, as if pressed in Pomade.

import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type {
  DidFailLoadEvent,
  DidNavigateEvent,
  DidNavigateInPageEvent,
  DidStartNavigationEvent,
  PageFaviconUpdatedEvent,
  PageTitleUpdatedEvent,
  WebviewTag
} from 'electron'

import {
  BLANK_PAGE,
  BROWSER_PARTITION,
  fileFailure,
  isBrowsableUrl,
  loadFailure,
  type LoadFailure
} from '@shared/browser'
import { parseFileAddress, parseLocalPageUrl, shownAddress } from '@shared/local-pages'
import styles from './BrowserPane.module.css'

/** What the page can do next in its history. */
export interface PageHistory {
  canGoBack: boolean
  canGoForward: boolean
}

export interface PageEvents {
  /** The page is attached: its guest id is known. */
  onAttached: () => void
  /** The page shows this address now (a navigation, a redirect, a change within the page). */
  onAddress: (url: string) => void
  onTitle: (title: string) => void
  /** The page names its icon's address (after it has loaded; a reload does not name it again). */
  onIcon: (url: string) => void
  onLoading: (loading: boolean) => void
  onHistory: (history: PageHistory) => void
  /** The page cannot load (at `url`), or it can again (null). */
  onFailure: (failure: (LoadFailure & { url: string }) | null) => void
  /** The page asked for a new window at `url`, behind its own tab when `background`, or its link leads
   *  to a file that is no page. */
  onOpen: (url: string, background: boolean) => void
  /** A file the local page was made from changed on disk. */
  onChanged: () => void
  /** Cmd+L was pressed in the page. */
  onAddressKey: () => void
}

export interface PageHandle {
  /** Load a web address or a local html file's `file://` address (anything else is ignored). */
  load: (url: string) => void
  /** The local file on the page is now at `address`: the page goes on under its new address, or loads
   *  from there when what it may read changes with it. */
  moved: (address: string) => void
  back: () => void
  forward: () => void
  reload: () => void
  stop: () => void
  /** The address one step Back (-1) or Forward (1); null when there is none. */
  historyAddress: (step: -1 | 1) => Promise<string | null>
  /** Give the page keyboard focus. */
  focus: () => void
  /** The page's guest id in main; null until it is attached. */
  guestId: () => number | null
}

/** The address to load `url` from: a local html file's is issued by main, any other is its own. */
async function loadAddress(url: string): Promise<string> {
  const file = parseFileAddress(url)
  return file ? (await window.pomade.browser.localPage(file.path)) + file.suffix : url
}

export const PageView = forwardRef<PageHandle, { initialUrl: string; events: PageEvents; testId?: string }>(
  function PageView({ initialUrl, events, testId }, handle): React.JSX.Element {
    const elRef = useRef<WebviewTag | null>(null)
    /** The guest is attached and its methods answer (the tag's first `dom-ready`). */
    const readyRef = useRef(false)
    const guestIdRef = useRef<number | null>(null)
    const failedRef = useRef<string | null>(null)
    /** An address asked for before a blank tab's first page is ready; loaded once it is. */
    const queuedRef = useRef<string | null>(null)
    /** A reload asked for before the first page is ready; done once it is. */
    const reloadQueuedRef = useRef(false)
    // The first address only: later navigations go through the handle, never through `src`.
    // A local file's waits for main (null: no element yet), so the page does not start on a blank one
    // that Back would return to.
    const [src, setSrc] = useState(() =>
      parseFileAddress(initialUrl) ? null : isBrowsableUrl(initialUrl) ? initialUrl : BLANK_PAGE
    )
    const mounted = src !== null
    const eventsRef = useRef(events)
    useLayoutEffect(() => {
      eventsRef.current = events
    })

    /** The latest load asked for: an earlier one still waiting for its address is dropped. */
    const loadSeq = useRef(0)
    const load = (url: string): void => {
      const seq = ++loadSeq.current
      if (!parseFileAddress(url)) {
        go(url)
        return
      }
      void loadAddress(url)
        .catch(() => BLANK_PAGE)
        .then((address) => {
          if (seq === loadSeq.current) go(address)
        })
    }
    const go = (url: string): void => {
      if (!isBrowsableUrl(url)) return
      const el = elRef.current
      if (!el) {
        setSrc(url)
        return
      }
      if (readyRef.current) void el.loadURL(url).catch(() => undefined) // reported by `did-fail-load`
      // A new `src` now would replace the blank page in the history, and Back could not return to it.
      else if (src === BLANK_PAGE) queuedRef.current = url
      else el.src = url
    }

    const loadRef = useRef(load)
    loadRef.current = load
    useEffect(() => {
      if (!mounted) loadRef.current(initialUrl)
      // eslint-disable-next-line react-hooks/exhaustive-deps -- the first address only, once
    }, [])

    const moved = async (address: string): Promise<void> => {
      const next = await loadAddress(address)
      const el = elRef.current
      const from = el && readyRef.current && failedRef.current === null ? parseLocalPageUrl(el.getURL()) : null
      const to = parseLocalPageUrl(next)
      if (!el || !from || !to || from.area !== to.area) {
        load(address)
        return
      }
      const u = new URL(next)
      await el.executeJavaScript(
        `history.replaceState(history.state, '', ${JSON.stringify(u.pathname + u.search + u.hash)})`
      )
    }

    useImperativeHandle(handle, () => ({
      load,
      moved: (address) => void moved(address).catch(() => load(address)),
      back: () => {
        if (readyRef.current) elRef.current?.goBack()
      },
      forward: () => {
        if (readyRef.current) elRef.current?.goForward()
      },
      reload: () => {
        const failed = failedRef.current
        if (failed) load(failed)
        else if (readyRef.current) elRef.current?.reload()
        else reloadQueuedRef.current = true
      },
      stop: () => {
        if (readyRef.current) elRef.current?.stop()
      },
      historyAddress: async (step) => {
        const id = guestIdRef.current
        const url = id === null ? null : await window.pomade.browser.historyAddress(id, step)
        return url === null ? null : shownAddress(url)
      },
      focus: () => elRef.current?.focus(),
      guestId: () => guestIdRef.current
    }))

    useEffect(() => {
      const el = elRef.current
      if (!el) return
      const on = (): PageEvents => eventsRef.current
      const history = (): void => {
        if (!readyRef.current) return
        on().onHistory({ canGoBack: el.canGoBack(), canGoForward: el.canGoForward() })
      }
      const fail = (failure: LoadFailure, address: string): void => {
        const url = shownAddress(address)
        failedRef.current = url
        on().onFailure({ ...failure, url })
      }
      const clearFailure = (): void => {
        if (failedRef.current === null) return
        failedRef.current = null
        on().onFailure(null)
      }

      const attached = (): void => {
        guestIdRef.current = el.getWebContentsId()
        on().onAttached()
      }
      const ready = (): void => {
        readyRef.current = true
        if (guestIdRef.current === null) attached()
        history()
        const queued = queuedRef.current
        queuedRef.current = null
        const again = reloadQueuedRef.current
        reloadQueuedRef.current = false
        if (queued) void el.loadURL(queued).catch(() => undefined) // reported by `did-fail-load`
        else if (again) el.reload()
      }
      const started = (e: DidStartNavigationEvent): void => {
        if (!e.isMainFrame || e.isInPlace) return
        clearFailure()
      }
      const navigated = (e: DidNavigateEvent): void => {
        on().onAddress(shownAddress(e.url))
        history()
        // Main answers a local page it cannot serve with a status, and Chromium shows its text.
        const file = parseLocalPageUrl(e.url)
        // Electron leaves the status out of the tag's types.
        const status = (e as unknown as { httpResponseCode: number }).httpResponseCode
        const failure = file && fileFailure(status, file.path)
        if (failure) fail(failure, e.url)
      }
      const navigatedInPage = (e: DidNavigateInPageEvent): void => {
        if (!e.isMainFrame) return
        on().onAddress(shownAddress(e.url))
        history()
      }
      const failed = (e: DidFailLoadEvent): void => {
        if (!e.isMainFrame) return
        const url = shownAddress(e.validatedURL)
        const failure = loadFailure(e.errorCode, url)
        if (!failure) return
        on().onAddress(url)
        fail(failure, url)
        history()
      }
      const gone = (): void => {
        const url = el.getURL()
        fail({ headline: 'This page stopped working', hint: 'Its process ended. Retry loads it again.' }, url)
      }
      const listeners: [string, (e: never) => void][] = [
        ['did-attach', attached],
        ['dom-ready', ready],
        ['did-start-navigation', started],
        ['did-navigate', navigated],
        ['did-navigate-in-page', navigatedInPage],
        ['did-fail-load', failed],
        ['render-process-gone', gone],
        ['did-start-loading', () => on().onLoading(true)],
        ['did-stop-loading', () => {
          on().onLoading(false)
          history()
        }],
        ['page-title-updated', (e: PageTitleUpdatedEvent) => on().onTitle(e.title)],
        ['page-favicon-updated', (e: PageFaviconUpdatedEvent) => {
          if (e.favicons[0]) on().onIcon(e.favicons[0])
        }]
      ]
      for (const [name, listener] of listeners) el.addEventListener(name, listener as EventListener)
      return () => {
        for (const [name, listener] of listeners) el.removeEventListener(name, listener as EventListener)
      }
    }, [mounted])

    // What main says of this page: the keys it took from it, its new-window requests, a change of its files.
    useEffect(() => {
      const offKey = window.pomade.browser.onPageKey((k) => {
        const el = elRef.current
        if (!el || k.webContentsId !== guestIdRef.current) return
        if (k.action === 'address') {
          eventsRef.current.onAddressKey()
          return
        }
        el.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: k.key,
            code: k.code,
            metaKey: k.meta,
            ctrlKey: k.ctrl,
            altKey: k.alt,
            shiftKey: k.shift,
            bubbles: true,
            cancelable: true,
            composed: true
          })
        )
      })
      const offOpen = window.pomade.browser.onOpen((r) => {
        if (r.webContentsId === guestIdRef.current) eventsRef.current.onOpen(shownAddress(r.url), r.background)
      })
      const offChanged = window.pomade.browser.onPageChanged((id) => {
        if (id === guestIdRef.current) eventsRef.current.onChanged()
      })
      return () => {
        offKey()
        offOpen()
        offChanged()
      }
    }, [])

    if (src === null) return <div className={styles.page} />
    return (
      <webview
        ref={elRef as unknown as React.Ref<HTMLWebViewElement>}
        className={styles.page}
        src={src}
        partition={BROWSER_PARTITION}
        data-testid={testId}
      />
    )
  }
)
