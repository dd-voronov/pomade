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
  ContextMenuEvent,
  DidFailLoadEvent,
  DidNavigateEvent,
  DidNavigateInPageEvent,
  DidStartNavigationEvent,
  FoundInPageEvent,
  PageFaviconUpdatedEvent,
  PageTitleUpdatedEvent,
  WebviewTag
} from 'electron'
import type { HostMessage, PageMessage } from 'pomade-kit/page-comments'

import {
  BLANK_PAGE,
  BROWSER_PARTITION,
  fileFailure,
  isLoadableUrl,
  loadFailure,
  nextZoom,
  pageSourceAddress,
  sourcePage,
  type LoadFailure,
  type ZoomStep
} from '@shared/browser'
import { parseFileAddress, parseLocalPageUrl, shownAddress, type PageChange } from '@shared/local-pages'
import { quotedWords, type PageSpotRead } from '@shared/page-quote'
import { watchFrameVisible } from '../apps/frame-visible'
import { pageVisibleChanged } from '../apps/page-keyboard'
import { menuImage, menuLink, type PageSpot } from './page-menu'
import styles from './BrowserPane.module.css'

/** What the page can do next in its history. */
export interface PageHistory {
  canGoBack: boolean
  canGoForward: boolean
}

/** What find on page has found: how many matches, and which one is current (1-based). */
export interface PageMatches {
  count: number
  current: number
}

export interface PageEvents {
  /** The page is attached: its guest id is known. */
  onAttached: () => void
  /** The page shows this address now: it has loaded anew, or only its address changed (`within` the page). */
  onAddress: (url: string, within: boolean) => void
  /** The page at this address has loaded, after `onAddress`; not when it cannot be shown. */
  onShown: (url: string) => void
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
  /** A file the local page was made from changed. */
  onChanged: (change: PageChange) => void
  /** The application menu's Reload was chosen with the page in focus. */
  onReload: () => void
  /** Cmd+L was pressed in the page. */
  onAddressKey: () => void
  /** The page was right-clicked, and has no menu of its own there. */
  onMenu: (spot: PageSpot) => void
  /** Find on page has counted its matches; again when the page changes under it. */
  onFound: (matches: PageMatches) => void
  /** The comment script in the page says something. */
  onComments: (message: PageMessage) => void
  /** The page's developer tools opened or closed. */
  onDevTools: (open: boolean) => void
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
  /** Load the page again for Pomade's own reasons. It never cancels the way to another address: it waits,
   *  and is dropped when the page leaves its file. */
  refresh: () => void
  stop: () => void
  /** The address one step Back (-1) or Forward (1); null when there is none. */
  historyAddress: (step: -1 | 1) => Promise<string | null>
  /** Give the page keyboard focus. */
  focus: () => void
  /** Find `text` on the page, or go to the next or previous match of the text found last (`step`). */
  find: (text: string, opts: { matchCase: boolean; step?: 1 | -1 }) => void
  /** End finding; the current match stays selected. */
  stopFind: () => void
  /** The text selected on the page; '' for none. */
  selection: () => Promise<string>
  /** The page's zoom factor. */
  zoom: () => number
  zoomBy: (step: ZoomStep) => void
  toggleDevTools: () => void
  /** Open the developer tools on what is at this spot of the page (`PageSpot.reported`). */
  inspect: (at: { x: number; y: number }) => void
  /** Cut, copy or paste where the page's selection is. */
  edit: (action: 'cut' | 'copy' | 'paste') => void
  /** Download the file at `url` as the page would. */
  download: (url: string) => void
  /** Tell the comment script in the page something; nothing happens where it does not run. */
  comments: (message: HostMessage) => void
  /** Take a picture of the area drawn last on the page: its id, or null when it could not be taken. */
  shootArea: () => Promise<string | null>
  /** Nothing is selected on the page any more. */
  unselect: () => void
  /** Where the page is in Pomade's window. */
  bounds: () => DOMRect | null
  /** The page's guest id in main; null until it is attached. */
  guestId: () => number | null
}

/** The address to load `url` from: a local html file's is issued by main, any other is its own. */
async function loadAddress(url: string): Promise<string> {
  const file = parseFileAddress(url)
  return file ? (await window.pomade.browser.localPage(file.path)) + file.suffix : url
}

/** Back, Forward or a load asked for counts as under way this long before the page says that it started:
 *  a step that leads nowhere never says so. */
const ASKED_MS = 1000

/** How long the menu waits for what it can quote: a page that is busy still gets its menu. */
const SPOT_WAIT_MS = 300

/** What the page's last right-click points at, for a page quote; null when the page does not say. */
function spotRead(guestId: number | null): Promise<PageSpotRead | null> {
  if (guestId === null) return Promise.resolve(null)
  return Promise.race([
    window.pomade.browser.spot(guestId).catch(() => null),
    new Promise<null>((done) => setTimeout(() => done(null), SPOT_WAIT_MS))
  ])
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
    /** The page was given focus before its first page was ready. */
    const focusEarlyRef = useRef(false)
    /** A reload asked for before the first page is ready; done once it is. */
    const reloadQueuedRef = useRef(false)
    // The first address only: later navigations go through the handle, never through `src`.
    // A local file's waits for main (null: no element yet), so the page does not start on a blank one
    // that Back would return to.
    const [src, setSrc] = useState(() =>
      parseFileAddress(initialUrl) ? null : isLoadableUrl(initialUrl) ? initialUrl : BLANK_PAGE
    )
    const mounted = src !== null
    const eventsRef = useRef(events)
    useLayoutEffect(() => {
      eventsRef.current = events
    })

    /** A refresh that waits: the address it is for. */
    const refreshRef = useRef<string | null>(null)
    /** A way to another address was asked for and has not started yet. */
    const askedRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const started = (): void => {
      if (askedRef.current) clearTimeout(askedRef.current)
      askedRef.current = null
    }
    const asked = (): void => {
      started()
      loadSeq.current++
      askedRef.current = setTimeout(() => {
        askedRef.current = null
        refreshNow.current()
      }, ASKED_MS)
    }
    useEffect(() => started, [])
    /** Do the refresh that waits, unless the page is on its way: called again when it has arrived. */
    const refresh = (): void => {
      const id = guestIdRef.current
      const at = refreshRef.current
      if (at === null || id === null || askedRef.current) return
      if (failedRef.current !== null) {
        refreshRef.current = null
        load(failedRef.current)
        return
      }
      void window.pomade.browser
        .refresh(id)
        .catch(() => true) // the page is gone
        .then((done) => {
          if (done && refreshRef.current === at) refreshRef.current = null
        })
    }
    const refreshNow = useRef(refresh)
    refreshNow.current = refresh
    const startedNow = useRef(started)
    startedNow.current = started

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
      if (!isLoadableUrl(url)) return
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
      load: (url) => {
        asked()
        load(url)
      },
      moved: (address) => void moved(address).catch(() => load(address)),
      back: () => {
        if (!readyRef.current) return
        asked()
        elRef.current?.goBack()
      },
      forward: () => {
        if (!readyRef.current) return
        asked()
        elRef.current?.goForward()
      },
      reload: () => {
        const failed = failedRef.current
        if (failed) load(failed)
        else if (readyRef.current) elRef.current?.reload()
        else reloadQueuedRef.current = true
      },
      refresh: () => {
        if (!readyRef.current) {
          reloadQueuedRef.current = true
          return
        }
        refreshRef.current = failedRef.current ?? shownAddress(elRef.current?.getURL() ?? '')
        refresh()
      },
      stop: () => {
        if (readyRef.current) elRef.current?.stop()
      },
      historyAddress: async (step) => {
        const id = guestIdRef.current
        const url = id === null ? null : await window.pomade.browser.historyAddress(id, step)
        return url === null ? null : shownAddress(url)
      },
      focus: () => {
        focusEarlyRef.current = !readyRef.current
        elRef.current?.focus()
      },
      find: (text, { matchCase, step }) => {
        // `findNext` begins a new search; without it the last one goes on.
        if (readyRef.current) elRef.current?.findInPage(text, { matchCase, forward: step !== -1, findNext: step === undefined })
      },
      stopFind: () => {
        if (readyRef.current) elRef.current?.stopFindInPage('keepSelection')
      },
      selection: async () => {
        if (!readyRef.current) return ''
        const text: unknown = await elRef.current?.executeJavaScript('String(getSelection())').catch(() => '')
        return typeof text === 'string' ? text : ''
      },
      zoom: () => (readyRef.current ? (elRef.current?.getZoomFactor() ?? 1) : 1),
      zoomBy: (step) => {
        const el = elRef.current
        if (el && readyRef.current) el.setZoomFactor(nextZoom(el.getZoomFactor(), step))
      },
      toggleDevTools: () => {
        const el = elRef.current
        if (!el || !readyRef.current) return
        if (el.isDevToolsOpened()) el.closeDevTools()
        else el.openDevTools()
      },
      inspect: (at) => elRef.current?.inspectElement(at.x, at.y),
      edit: (action) => elRef.current?.[action](),
      download: (url) => void elRef.current?.downloadURL(url),
      comments: (message) => {
        const id = guestIdRef.current
        if (id !== null) void window.pomade.browser.comments(id, message).catch(() => undefined) // the page is gone
      },
      shootArea: async () => {
        const id = guestIdRef.current
        return id === null ? null : window.pomade.browser.shootArea(id).catch(() => null)
      },
      unselect: () => {
        // The tag's own `unselect` does nothing in a page without keyboard focus.
        if (readyRef.current) void elRef.current?.executeJavaScript('getSelection()?.empty()').catch(() => undefined)
      },
      bounds: () => elRef.current?.getBoundingClientRect() ?? null,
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
        // Attaching took the element's focus away, to nothing in the document.
        if (focusEarlyRef.current && document.activeElement === document.body) el.focus()
        focusEarlyRef.current = false
        const again = reloadQueuedRef.current
        reloadQueuedRef.current = false
        if (queued) void el.loadURL(queued).catch(() => undefined) // reported by `did-fail-load`
        else if (again) el.reload()
      }
      const started = (e: DidStartNavigationEvent): void => {
        if (!e.isMainFrame) return
        startedNow.current()
        if (e.isInPlace) return
        clearFailure()
      }
      /** Electron names a page whose source is shown by the page's own address. */
      const addressOf = (url: string): string => {
        const source = pageSourceAddress(url)
        return el.getURL() === source ? source : shownAddress(url)
      }
      /** The page is at `address`: a refresh that waited is still wanted when that is the same file. */
      const arrived = (address: string): void => {
        const waits = refreshRef.current
        if (waits === null) return
        if (parseFileAddress(waits)?.path !== parseFileAddress(shownAddress(address))?.path) refreshRef.current = null
        else refreshNow.current()
      }
      const navigated = (e: DidNavigateEvent): void => {
        on().onAddress(addressOf(e.url), false)
        history()
        // Main answers a local page it cannot serve with a status, and Chromium shows its text.
        const file = parseLocalPageUrl(e.url)
        // Electron leaves the status out of the tag's types.
        const status = (e as unknown as { httpResponseCode: number }).httpResponseCode
        const failure = file && fileFailure(status, file.path)
        if (failure) fail(failure, e.url)
        else on().onShown(addressOf(e.url))
        arrived(e.url)
      }
      const navigatedInPage = (e: DidNavigateInPageEvent): void => {
        if (!e.isMainFrame) return
        on().onAddress(shownAddress(e.url), true)
        refreshNow.current()
        history()
      }
      const failed = (e: DidFailLoadEvent): void => {
        if (!e.isMainFrame) return
        const url = addressOf(e.validatedURL)
        const failure = loadFailure(e.errorCode, url)
        if (!failure) return
        on().onAddress(url, false)
        fail(failure, url)
        history()
      }
      const gone = (): void => {
        const url = el.getURL()
        fail({ headline: 'This page stopped working', hint: 'Its process ended. Retry loads it again.' }, url)
      }
      /** The latest right-click: only its menu opens. */
      let menuSeq = 0
      const menu = ({ params }: ContextMenuEvent): void => {
        const { linkURL, srcURL, hasImageContents, isEditable, editFlags, selectionText } = params
        // The place is given in Pomade's window, in pixels its zoom does not change.
        const zoom = window.pomade.browser.windowZoom()
        const page = el.getURL()
        const spot: Omit<PageSpot, 'quote'> = {
          x: params.x / zoom,
          y: params.y / zoom,
          reported: { x: params.x, y: params.y },
          address: addressOf(page),
          selection: selectionText,
          field: isEditable ? { cut: editFlags.canCut, copy: editFlags.canCopy, paste: editFlags.canPaste } : null,
          link: menuLink(linkURL, page),
          image: hasImageContents ? menuImage(srcURL, page) : null
        }
        const seq = ++menuSeq
        // The view of a page's source answers no script, and a field that keeps its text from Copy (a
        // password) keeps it from a quote.
        const secret = spot.field?.copy === false
        void (sourcePage(page) !== null ? Promise.resolve(null) : spotRead(guestIdRef.current)).then((read) => {
          if (seq !== menuSeq) return
          on().onMenu({ ...spot, quote: secret ? null : quotedWords(selectionText, isEditable, read) })
        })
      }
      const found = ({ result }: FoundInPageEvent): void => {
        on().onFound({ count: result.matches, current: result.activeMatchOrdinal })
      }
      const listeners: [string, (e: never) => void][] = [
        ['did-attach', attached],
        ['dom-ready', ready],
        ['did-start-navigation', started],
        ['did-navigate', navigated],
        ['did-navigate-in-page', navigatedInPage],
        ['did-fail-load', failed],
        ['render-process-gone', gone],
        ['context-menu', menu],
        ['found-in-page', found],
        ['devtools-opened', () => on().onDevTools(true)],
        ['devtools-closed', () => on().onDevTools(false)],
        ['did-start-loading', () => on().onLoading(true)],
        ['did-stop-loading', () => {
          on().onLoading(false)
          refreshNow.current()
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

    // What main says of this page: the keys it took from it, its new-window requests, a change of its
    // files, the menu's Reload, the comment script's messages.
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
      const offChanged = window.pomade.browser.onPageChanged(({ webContentsId, change }) => {
        if (webContentsId === guestIdRef.current) eventsRef.current.onChanged(change)
      })
      const offReload = window.pomade.browser.onPageReload((id) => {
        if (id === guestIdRef.current) eventsRef.current.onReload()
      })
      const offComments = window.pomade.browser.onPageComments(({ webContentsId, messages }) => {
        if (webContentsId === guestIdRef.current) for (const message of messages) eventsRef.current.onComments(message)
      })
      return () => {
        offComments()
        offKey()
        offOpen()
        offChanged()
        offReload()
      }
    }, [])

    // Out of view the page has no keyboard; it gets the one it had when it is back.
    const hasPage = src !== null
    useEffect(() => {
      const el = elRef.current
      return hasPage && el ? watchFrameVisible(el, () => pageVisibleChanged(el)) : undefined
    }, [hasPage])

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
