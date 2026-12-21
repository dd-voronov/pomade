// Pomade — E-054: the one component that shows a page. Nothing else in Pomade touches the
// `<webview>` tag: a browser tab gives it a first address and listens to what the page does
// (`PageEvents`), and drives it through its handle (`PageHandle`), so the embedding can be replaced
// behind this file.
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

import { BLANK_PAGE, BROWSER_PARTITION, isBrowsableUrl, loadFailure, type LoadFailure } from '@shared/browser'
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
  /** The page asked for a new window at `url`, behind its own tab when `background`. */
  onOpen: (url: string, background: boolean) => void
  /** Cmd+L was pressed in the page. */
  onAddressKey: () => void
}

export interface PageHandle {
  /** Load an address (web addresses only; anything else is ignored). */
  load: (url: string) => void
  back: () => void
  forward: () => void
  reload: () => void
  stop: () => void
  /** Give the page keyboard focus. */
  focus: () => void
  /** The page's guest id in main; null until it is attached. */
  guestId: () => number | null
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
    // The first address only: later navigations go through the handle, never through `src`.
    const [src] = useState(() => (isBrowsableUrl(initialUrl) ? initialUrl : BLANK_PAGE))
    const eventsRef = useRef(events)
    useLayoutEffect(() => {
      eventsRef.current = events
    })

    const load = (url: string): void => {
      const el = elRef.current
      if (!el || !isBrowsableUrl(url)) return
      if (readyRef.current) void el.loadURL(url).catch(() => undefined) // reported by `did-fail-load`
      // A new `src` now would replace the blank page in the history, and Back could not return to it.
      else if (src === BLANK_PAGE) queuedRef.current = url
      else el.src = url
    }

    useImperativeHandle(handle, () => ({
      load,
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
      },
      stop: () => {
        if (readyRef.current) elRef.current?.stop()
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
      const fail = (failure: LoadFailure, url: string): void => {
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
        if (queued) void el.loadURL(queued).catch(() => undefined) // reported by `did-fail-load`
      }
      const started = (e: DidStartNavigationEvent): void => {
        if (!e.isMainFrame || e.isInPlace) return
        clearFailure()
      }
      const navigated = (e: DidNavigateEvent): void => {
        on().onAddress(e.url)
        history()
      }
      const navigatedInPage = (e: DidNavigateInPageEvent): void => {
        if (!e.isMainFrame) return
        on().onAddress(e.url)
        history()
      }
      const failed = (e: DidFailLoadEvent): void => {
        if (!e.isMainFrame) return
        const failure = loadFailure(e.errorCode, e.validatedURL)
        if (!failure) return
        on().onAddress(e.validatedURL)
        fail(failure, e.validatedURL)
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
    }, [])

    // What main took from the focused page: this page's keys and its new-window requests.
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
        if (r.webContentsId === guestIdRef.current) eventsRef.current.onOpen(r.url, r.background)
      })
      return () => {
        offKey()
        offOpen()
      }
    }, [])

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
